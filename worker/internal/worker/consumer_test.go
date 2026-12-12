package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/isochrone"
	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/logger"
	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/metrics"
	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/store"
	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/valhalla"
)

func TestUserinfo(t *testing.T) {
	tests := []struct {
		name string
		url  string
		want string
	}{
		{"simple", "amqp://user:pass@host:5672/", "user:pass"},
		{"password contains @", "amqp://user:p@ss@host:5672/", "user:p@ss"},
		{"no credentials", "amqp://host:5672/", ""},
		{"no scheme", "not-a-url", ""},
		{"no vhost path", "amqp://user:pass@host:5672", "user:pass"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := userinfo(tt.url); got != tt.want {
				t.Errorf("userinfo(%q) = %q, want %q", tt.url, got, tt.want)
			}
		})
	}
}

func TestRedactDialErr(t *testing.T) {
	rawURL := `amqp://user:p%ssword@rabbitmq.svc.cluster.local:5672/`
	underlying := errors.New(`parse "` + rawURL + `": invalid URL escape "%ss"`)

	err := redactDialErr(rawURL, underlying)

	if strings.Contains(err.Error(), "p%ssword") {
		t.Fatalf("redactDialErr leaked the credential: %v", err)
	}
	if !strings.Contains(err.Error(), "***") {
		t.Fatalf("redactDialErr did not redact anything: %v", err)
	}
}

func TestRedactDialErrNoCredentials(t *testing.T) {
	underlying := errors.New("connection refused")
	err := redactDialErr("amqp://host:5672/", underlying)

	if err.Error() != underlying.Error() {
		t.Fatalf("expected error unchanged when URL has no credentials, got %q", err.Error())
	}
}

type nullStore struct{}

func (nullStore) MarkRunning(context.Context, string) error                    { return nil }
func (nullStore) MarkSucceeded(context.Context, string, store.Succeeded) error { return nil }
func (nullStore) MarkFailed(context.Context, string, string) error             { return nil }

func TestConsumerHandle_settlementLoggingAdoptsTheMessagesTrace(t *testing.T) {
	const wantTrace = "3fa85f64-5717-4562-b3fc-2c963f66afa6"

	body, err := os.ReadFile(filepath.Join("..", "routing", "testdata", "message.golden.json"))
	if err != nil {
		t.Fatalf("reading golden fixture: %v", err)
	}

	var buf bytes.Buffer
	log := logger.New(&buf, false)
	handler := NewHandler(nullStore{}, &valhalla.StubClient{IsochroneErr: valhalla.ErrUpstream},
		valhalla.DefaultLimits(), isochrone.EgressCache{}, log, nil)

	NewConsumer("amqp://unused", "q", "q.dead", 3, handler, log, nil).
		handle(context.Background(), amqp.Delivery{Body: body})

	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) < 2 {
		t.Fatalf("expected the handler and the consumer both to log, got: %q", buf.String())
	}
	for i, line := range lines {
		var parsed map[string]any
		if err := json.Unmarshal([]byte(line), &parsed); err != nil {
			t.Fatalf("log line is not valid JSON: %v\nline: %s", err, line)
		}
		if parsed["trace_id"] != wantTrace {
			t.Errorf("log line %d has trace_id %v, want %q\nline: %s", i, parsed["trace_id"], wantTrace, line)
		}
	}
}

// fakeBroker is RabbitMQ at prefetch 1: a live queue, a dead-letter queue and
// at most one unsettled delivery. A delivery the consumer leaves unsettled,
// whether it panicked or its ack was lost, goes back to the head of the queue
// marked redelivered, as it does when the broker sees the channel close.
type fakeBroker struct {
	live, dead  []amqp.Delivery
	unsettled   *amqp.Delivery
	failPublish map[string]int
	failAck     map[int]bool
	acks        int
}

func (b *fakeBroker) publish(queue string, msg amqp.Publishing) error {
	if b.failPublish[queue] > 0 {
		b.failPublish[queue]--
		return errors.New("injected publish failure")
	}
	d := amqp.Delivery{Headers: msg.Headers, Body: msg.Body}
	switch queue {
	case "q":
		b.live = append(b.live, d)
	case "q.dead":
		b.dead = append(b.dead, d)
	default:
		return errors.New("no such queue: " + queue)
	}
	return nil
}

func (b *fakeBroker) Ack(uint64, bool) error {
	b.acks++
	if b.failAck[b.acks] {
		return errors.New("injected ack failure")
	}
	b.unsettled = nil
	return nil
}

func (b *fakeBroker) Nack(_ uint64, _ bool, requeue bool) error {
	if requeue {
		b.requeue()
	}
	b.unsettled = nil
	return nil
}

func (b *fakeBroker) Reject(tag uint64, requeue bool) error { return b.Nack(tag, false, requeue) }

func (b *fakeBroker) requeue() {
	if b.unsettled == nil {
		return
	}
	d := *b.unsettled
	d.Redelivered = true
	b.live = append([]amqp.Delivery{d}, b.live...)
	b.unsettled = nil
}

func (b *fakeBroker) drain(t *testing.T, c *Consumer) {
	t.Helper()
	const limit = 50
	for n := 0; len(b.live) > 0; n++ {
		if n == limit {
			t.Fatalf("still delivering after %d deliveries; the message loops", limit)
		}
		d := b.live[0]
		b.live = b.live[1:]
		d.Acknowledger = b
		b.unsettled = &d
		func() {
			defer func() { _ = recover() }()
			c.handle(context.Background(), d)
		}()
		b.requeue()
	}
}

type route int

const (
	routeOK route = iota
	routeTransient
	routePermanent
	routePanic
)

// scriptedStore plays routes[i] on the handler's i-th run, repeating the last.
// It panics from MarkRunning because the chain's own routing calls run on
// other goroutines, where a panic would take the test binary down with it.
type scriptedStore struct {
	nullStore
	routes []route
	runs   int
}

func (s *scriptedStore) current() route { return s.routes[min(s.runs, len(s.routes))-1] }

func (s *scriptedStore) MarkRunning(context.Context, string) error {
	s.runs++
	if s.current() == routePanic {
		panic("handler crashed")
	}
	return nil
}

func TestConsumerHandle_settlesEveryDeliveryOnceUnderInjectedFaults(t *testing.T) {
	const maxRetries = 2

	body, err := os.ReadFile(filepath.Join("..", "routing", "testdata", "message.golden.json"))
	if err != nil {
		t.Fatalf("reading golden fixture: %v", err)
	}

	tests := []struct {
		name        string
		routes      []route
		failPublish map[string]int
		failAck     map[int]bool
		wantRuns    int
		wantDead    int
	}{
		{name: "success is acked", routes: []route{routeOK}, wantRuns: 1},
		{name: "permanent failure is acked, not retried", routes: []route{routePermanent}, wantRuns: 1},
		{name: "transient failure retries, then dead-letters", routes: []route{routeTransient},
			wantRuns: maxRetries + 1, wantDead: 1},
		{name: "a crash is retried", routes: []route{routePanic, routeOK}, wantRuns: 2},
		{name: "a crash on every delivery spends the budget, then dead-letters", routes: []route{routePanic},
			wantRuns: maxRetries + 1, wantDead: 1},
		{name: "a lost retry publish keeps the message and still spends an attempt",
			routes: []route{routeTransient}, failPublish: map[string]int{"q": 1},
			wantRuns: maxRetries + 1, wantDead: 1},
		{name: "a lost dead-letter publish keeps the message",
			routes: []route{routeTransient}, failPublish: map[string]int{"q.dead": 1},
			wantRuns: maxRetries + 1, wantDead: 1},
		// The retry copy is already queued when the ack is lost, so the original
		// comes back too: two copies, each spending its own budget.
		{name: "a lost ack after a retry leaves a bounded duplicate",
			routes: []route{routeTransient}, failAck: map[int]bool{1: true},
			wantRuns: 1 + 2*maxRetries, wantDead: 2},
		{name: "a lost ack after dead-lettering leaves a duplicate in the dead-letter queue",
			routes: []route{routeTransient}, failAck: map[int]bool{maxRetries + 1: true},
			wantRuns: maxRetries + 1, wantDead: 2},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := &scriptedStore{routes: tt.routes}
			client := &valhalla.StubClient{
				MatrixResp: &valhalla.MatrixResponse{SourcesToTargets: [][]valhalla.MatrixCell{{{}, {}}}},
				IsochroneFn: func(r valhalla.IsochroneRequest) (*valhalla.IsochroneResponse, error) {
					switch s.current() {
					case routeTransient:
						return nil, valhalla.ErrUpstream
					case routePermanent:
						return nil, valhalla.ErrBadRequest
					}
					return valhalla.NewSyntheticClient().Isochrone(context.Background(), r)
				},
			}
			m := &metrics.Set{}
			handler := NewHandler(s, client, valhalla.DefaultLimits(), isochrone.EgressCache{}, logger.Discard(), m)
			c := NewConsumer("amqp://unused", "q", "q.dead", maxRetries, handler, logger.Discard(), m)
			b := &fakeBroker{live: []amqp.Delivery{{Body: body}}, failPublish: tt.failPublish, failAck: tt.failAck}
			c.publish = b.publish

			b.drain(t, c)

			if s.runs != tt.wantRuns {
				t.Errorf("handler ran %d times, want %d", s.runs, tt.wantRuns)
			}
			if len(b.dead) != tt.wantDead {
				t.Errorf("dead-letter queue holds %d, want %d", len(b.dead), tt.wantDead)
			}
			if got := m.DeadLetterCount(); got != uint64(len(b.dead)) {
				t.Errorf("dead-letter counter = %d, want %d, the messages that reached the queue", got, len(b.dead))
			}
			for _, d := range b.dead {
				if !bytes.Equal(d.Body, body) {
					t.Errorf("dead-lettered body changed:\n%s", d.Body)
				}
			}
		})
	}
}

func TestTraceIDFromDelivery(t *testing.T) {
	tests := []struct {
		name    string
		headers amqp.Table
		want    string
	}{
		{"present", amqp.Table{traceIDHeader: "trace-abc-123"}, "trace-abc-123"},
		{"absent", amqp.Table{}, ""},
		{"nil headers", nil, ""},
		{"non-string value", amqp.Table{traceIDHeader: int32(7)}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			d := amqp.Delivery{Headers: tt.headers}
			if got := traceIDFromDelivery(d); got != tt.want {
				t.Errorf("traceIDFromDelivery(%+v) = %q, want %q", tt.headers, got, tt.want)
			}
		})
	}
}

type recordingTracker struct{ events []string }

func (r *recordingTracker) JobStarted()  { r.events = append(r.events, "started") }
func (r *recordingTracker) JobFinished() { r.events = append(r.events, "finished") }

func TestConsumerHandle_bracketsTheJobForTheLivenessProbe(t *testing.T) {
	body, err := os.ReadFile(filepath.Join("..", "routing", "testdata", "message.golden.json"))
	if err != nil {
		t.Fatalf("reading golden fixture: %v", err)
	}

	tracker := &recordingTracker{}
	client := &valhalla.StubClient{
		IsochroneFn: func(valhalla.IsochroneRequest) (*valhalla.IsochroneResponse, error) {
			tracker.events = append(tracker.events, "routing")
			return nil, valhalla.ErrBadRequest
		},
	}
	handler := NewHandler(nullStore{}, client, valhalla.DefaultLimits(), isochrone.EgressCache{}, logger.Discard(), nil)

	consumer := NewConsumer("amqp://unused", "q", "q.dead", 3, handler, logger.Discard(), nil)
	consumer.TrackJobs(tracker)
	consumer.handle(context.Background(), amqp.Delivery{Body: body})

	if len(tracker.events) < 3 || tracker.events[0] != "started" || tracker.events[len(tracker.events)-1] != "finished" {
		t.Errorf("events = %v, want started … routing … finished", tracker.events)
	}
}

func TestConsumerIsNotConnectedBeforeRun(t *testing.T) {
	c := NewConsumer("amqp://unused", "q", "q.dead", 3, nil, logger.Discard(), nil)
	if c.Connected() {
		t.Error("a consumer that has never dialled reports Connected")
	}
}
