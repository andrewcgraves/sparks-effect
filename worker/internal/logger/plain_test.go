package logger

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"testing"

	"go.opentelemetry.io/otel/attribute"
	sdklog "go.opentelemetry.io/otel/sdk/log"
)

type travelMode string

type budget int

type statusErr string

func (e statusErr) Error() string { return "status " + string(e) }

type captured struct {
	mu      sync.Mutex
	records []sdklog.Record
}

func (c *captured) Export(_ context.Context, records []sdklog.Record) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, r := range records {
		c.records = append(c.records, r.Clone())
	}
	return nil
}

func (c *captured) Shutdown(context.Context) error   { return nil }
func (c *captured) ForceFlush(context.Context) error { return nil }

func exported(t *testing.T, log func(*slog.Logger)) map[string]attribute.Value {
	t.Helper()
	exp := &captured{}
	provider := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewSimpleProcessor(exp)))
	log(slog.New(bridge(provider)))
	if err := provider.Shutdown(context.Background()); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
	if len(exp.records) != 1 {
		t.Fatalf("exported %d records, want 1", len(exp.records))
	}
	attrs := map[string]attribute.Value{}
	exp.records[0].WalkAttributes(func(kv attribute.KeyValue) bool {
		attrs[string(kv.Key)] = kv.Value
		return true
	})
	return attrs
}

func TestBridge_namedStringIsExportedAsItsValue(t *testing.T) {
	attrs := exported(t, func(l *slog.Logger) {
		l.Info("routing: job received", "mode", travelMode("walk"))
	})
	got := attrs["mode"]
	if got.Type() != attribute.STRING || got.AsString() != "walk" {
		t.Errorf("mode = %v (%v), want the string walk", got, got.Type())
	}
}

func TestBridge_namedNumberIsExportedAsANumber(t *testing.T) {
	attrs := exported(t, func(l *slog.Logger) {
		l.Info("chain: starting", "budget_mins", budget(45))
	})
	got := attrs["budget_mins"]
	if got.Type() != attribute.INT64 || got.AsInt64() != 45 {
		t.Errorf("budget_mins = %v (%v), want 45", got, got.Type())
	}
}

func TestBridge_namedValuesInsideWithAttrsAndGroups(t *testing.T) {
	attrs := exported(t, func(l *slog.Logger) {
		l.With("mode", travelMode("bike")).Info("x", slog.Group("job", "mode", travelMode("drive")))
	})
	if got := attrs["mode"]; got.AsString() != "bike" {
		t.Errorf("With mode = %v, want bike", got)
	}
	group := attrs["job"].AsMap()
	if len(group) != 1 || group[0].Value.AsString() != "drive" {
		t.Errorf("job group = %v, want mode=drive", group)
	}
}

func TestBridge_namedErrorStillReadsAsItsMessage(t *testing.T) {
	attrs := exported(t, func(l *slog.Logger) {
		l.Info("x", "err", error(statusErr("bad")), "other", errors.New("plain"))
	})
	for key, v := range attrs {
		if v.Type() == attribute.STRING && len(v.AsString()) > 9 && v.AsString()[:9] == "unhandled" {
			t.Errorf("%s = %q, an error went through the unhandled path", key, v.AsString())
		}
	}
}
