package worker

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/logger"
	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/metrics"
)

const traceIDHeader = "x-trace-id"

const retryHeader = "x-routing-attempts"

const deadLetterReason = "x-routing-dead-letter-reason"

type JobTracker interface {
	JobStarted()
	JobFinished()
}

type Consumer struct {
	url        string
	queue      string
	deadLetter string
	maxRetries int
	handler    *Handler
	log        *logger.Logger
	metrics    *metrics.Set
	jobs       JobTracker
	publish    func(queue string, msg amqp.Publishing) error
	mu         sync.Mutex
	conn       *amqp.Connection
	ch         *amqp.Channel
}

func NewConsumer(url, queue, deadLetter string, maxRetries int, handler *Handler, log *logger.Logger, metricSet *metrics.Set) *Consumer {
	c := &Consumer{
		url:        url,
		queue:      queue,
		deadLetter: deadLetter,
		maxRetries: maxRetries,
		handler:    handler,
		log:        log,
		metrics:    metricSet,
	}
	c.publish = c.publishOnChannel
	return c
}

// TrackJobs must be called before Run.
func (c *Consumer) TrackJobs(jobs JobTracker) {
	c.jobs = jobs
}

func (c *Consumer) Connected() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.conn != nil && !c.conn.IsClosed() && c.ch != nil && !c.ch.IsClosed()
}

func (c *Consumer) Run(ctx context.Context) error {
	deliveries, err := c.connect()
	if err != nil {
		return err
	}
	defer c.Close()

	closed := c.ch.NotifyClose(make(chan *amqp.Error, 1))
	c.log.Info(ctx, "routing: consuming",
		"queue", c.queue, "dead_letter_queue", c.deadLetter, "max_retries", c.maxRetries)

	for {
		select {
		case <-ctx.Done():
			c.log.Info(ctx, "routing: shutting down")
			return nil

		case amqpErr := <-closed:
			if amqpErr != nil {
				return fmt.Errorf("routing: broker connection closed: %w", amqpErr)
			}
			return nil

		case d, ok := <-deliveries:
			if !ok {
				return errors.New("routing: delivery channel closed")
			}
			c.handle(ctx, d)
		}
	}
}

func (c *Consumer) handle(ctx context.Context, d amqp.Delivery) {
	if c.jobs != nil {
		// Settling (ack, requeue, dead-letter) is part of the job: a publish
		// that hangs leaves the message unacked just as a hung handler does.
		c.jobs.JobStarted()
		defer c.jobs.JobFinished()
	}
	ctx = logger.WithTraceID(ctx, traceIDFromDelivery(d))

	// A redelivery means the previous delivery was never settled: the worker
	// crashed, hung until restarted, or lost its channel. Running it again
	// in place would not move the attempt count, which only the republished
	// header carries, so a message that kills the worker would loop forever.
	// It is charged as a failed attempt and requeued or dead-lettered unrun.
	res := interrupted
	if !d.Redelivered {
		res = c.handler.Handle(ctx, d.Body)
		ctx = logger.WithTraceID(ctx, res.TraceID)
	}

	switch next, attempts := settle(res.Outcome, attemptCount(d.Headers), c.maxRetries); next {
	case settleAck:
		c.ack(ctx, d, res)

	case settleRetry:
		c.log.Warn(ctx, "routing: job attempt failed; requeueing",
			"job_id", res.JobID, "attempt", attempts, "max_retries", c.maxRetries, "err", errString(res.Err))
		headers := cloneHeaders(d.Headers)
		headers[retryHeader] = int32(attempts)
		c.forward(ctx, d, c.queue, headers)

	case settleDeadLetter:
		c.log.Warn(ctx, "routing: job exhausted retries; dead-lettering",
			"job_id", res.JobID, "max_retries", c.maxRetries, "err", errString(res.Err))
		// An interrupted delivery has no job ID and is not failed here: the
		// job may have succeeded before the crash, and failing is
		// unconditional. The API fails a job left running past
		// RoutingJobStaleAfter.
		if res.JobID != "" {
			c.handler.Fail(ctx, res.JobID, fmt.Errorf("exhausted %d retries: %w", c.maxRetries, res.Err))
		}
		headers := cloneHeaders(d.Headers)
		headers[deadLetterReason] = errString(res.Err)
		if c.forward(ctx, d, c.deadLetter, headers) {
			c.metrics.DeadLetter()
		}
	}
}

var interrupted = Result{
	Outcome: OutcomeTransient,
	Err:     errors.New("routing: redelivered; the previous delivery crashed, hung or lost its channel"),
}

type settlement int

const (
	settleAck settlement = iota
	settleRetry
	settleDeadLetter
)

// settle is the whole retry policy. attempts counts the failed attempts the
// message carries; the returned count includes this one.
func settle(outcome Outcome, attempts, maxRetries int) (settlement, int) {
	if outcome != OutcomeTransient {
		return settleAck, attempts
	}
	attempts++
	if attempts > maxRetries {
		return settleDeadLetter, attempts
	}
	return settleRetry, attempts
}

func traceIDFromDelivery(d amqp.Delivery) string {
	v, ok := d.Headers[traceIDHeader]
	if !ok {
		return ""
	}
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return s
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// forward moves the delivery to queue: publish the copy, then ack the
// original. It reports whether the copy was published.
func (c *Consumer) forward(ctx context.Context, d amqp.Delivery, queue string, headers amqp.Table) bool {
	if err := c.publish(queue, republishing(d, headers)); err != nil {
		// Nothing was published, so the original must stay: the broker
		// redelivers it and the redelivery is charged as an attempt.
		c.log.Error(ctx, "routing: publishing failed; returning the message to the queue",
			"queue", queue, "err", err.Error())
		if nackErr := d.Nack(false, true); nackErr != nil {
			c.log.Error(ctx, "routing: nack failed", "err", nackErr.Error())
		}
		return false
	}
	// A lost ack leaves two copies: the one just published and the original,
	// which comes back redelivered and is charged an attempt. Each spends its
	// own budget, so the duplicate is bounded.
	if err := d.Ack(false); err != nil {
		c.log.Error(ctx, "routing: ack after publishing failed", "queue", queue, "err", err.Error())
	}
	return true
}

func (c *Consumer) ack(ctx context.Context, d amqp.Delivery, res Result) {
	if err := d.Ack(false); err != nil {
		c.log.Error(ctx, "routing: ack failed", "job_id", res.JobID, "err", err.Error())
	}
}

func (c *Consumer) publishOnChannel(queue string, msg amqp.Publishing) error {
	c.mu.Lock()
	ch := c.ch
	c.mu.Unlock()
	if ch == nil {
		return errors.New("routing: no channel")
	}
	return ch.PublishWithContext(context.Background(), "", queue, false, false, msg)
}

func republishing(d amqp.Delivery, headers amqp.Table) amqp.Publishing {
	return amqp.Publishing{
		ContentType:  d.ContentType,
		DeliveryMode: amqp.Persistent,
		MessageId:    d.MessageId,
		Headers:      headers,
		Body:         d.Body,
	}
}

func (c *Consumer) connect() (<-chan amqp.Delivery, error) {
	conn, err := amqp.Dial(c.url)
	if err != nil {
		return nil, fmt.Errorf("routing: dial broker: %w", redactDialErr(c.url, err))
	}
	ch, err := conn.Channel()
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("routing: open channel: %w", err)
	}

	if _, err := ch.QueueDeclare(c.queue, true, false, false, false, nil); err != nil {
		return nil, c.closeOnErr(conn, ch, fmt.Errorf("routing: declare queue %q: %w", c.queue, err))
	}
	if _, err := ch.QueueDeclare(c.deadLetter, true, false, false, false, nil); err != nil {
		return nil, c.closeOnErr(conn, ch, fmt.Errorf("routing: declare dead-letter queue %q: %w", c.deadLetter, err))
	}

	if err := ch.Qos(1, 0, false); err != nil {
		return nil, c.closeOnErr(conn, ch, fmt.Errorf("routing: set prefetch: %w", err))
	}

	deliveries, err := ch.Consume(c.queue, "", false, false, false, false, nil)
	if err != nil {
		return nil, c.closeOnErr(conn, ch, fmt.Errorf("routing: consume from %q: %w", c.queue, err))
	}

	c.mu.Lock()
	c.conn, c.ch = conn, ch
	c.mu.Unlock()
	return deliveries, nil
}

func redactDialErr(rawURL string, err error) error {
	cred := userinfo(rawURL)
	if cred == "" {
		return err
	}
	return errors.New(strings.ReplaceAll(err.Error(), cred, "***"))
}

func userinfo(rawURL string) string {
	schemeEnd := strings.Index(rawURL, "://")
	if schemeEnd == -1 {
		return ""
	}
	authority := rawURL[schemeEnd+3:]
	if slash := strings.IndexByte(authority, '/'); slash != -1 {
		authority = authority[:slash]
	}
	at := strings.LastIndexByte(authority, '@')
	if at == -1 {
		return ""
	}
	return authority[:at]
}

func (c *Consumer) closeOnErr(conn *amqp.Connection, ch *amqp.Channel, err error) error {
	_ = ch.Close()
	_ = conn.Close()
	return err
}

func (c *Consumer) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ch != nil {
		_ = c.ch.Close()
		c.ch = nil
	}
	if c.conn != nil {
		_ = c.conn.Close()
		c.conn = nil
	}
}

func attemptCount(headers amqp.Table) int {
	v, ok := headers[retryHeader]
	if !ok {
		return 0
	}
	switch n := v.(type) {
	case int:
		return n
	case int8:
		return int(n)
	case int16:
		return int(n)
	case int32:
		return int(n)
	case int64:
		return int(n)
	case float64:
		return int(n)
	case string:
		if parsed, err := strconv.Atoi(n); err == nil {
			return parsed
		}
	}
	return 0
}

func cloneHeaders(h amqp.Table) amqp.Table {
	out := amqp.Table{}
	for k, v := range h {
		out[k] = v
	}
	return out
}
