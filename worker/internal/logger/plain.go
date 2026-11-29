package logger

import (
	"context"
	"log/slog"
	"reflect"
)

// plainValues sits in front of the OTLP bridge. otelslog converts a value of
// a named type over a basic kind, such as transit.TravelMode, to the string
// "unhandled: (transit.TravelMode) walk", where the JSON handler on stderr
// writes plain "walk". Grafana then shows a different value from Railway's
// log viewer and a query on mode=walk finds nothing. This hands the bridge
// the underlying string, number or bool instead.
type plainValues struct {
	slog.Handler
}

func (h plainValues) Handle(ctx context.Context, r slog.Record) error {
	out := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		out.AddAttrs(plainAttr(a))
		return true
	})
	return h.Handler.Handle(ctx, out)
}

func (h plainValues) WithAttrs(attrs []slog.Attr) slog.Handler {
	plain := make([]slog.Attr, len(attrs))
	for i, a := range attrs {
		plain[i] = plainAttr(a)
	}
	return plainValues{Handler: h.Handler.WithAttrs(plain)}
}

func (h plainValues) WithGroup(name string) slog.Handler {
	return plainValues{Handler: h.Handler.WithGroup(name)}
}

func plainAttr(a slog.Attr) slog.Attr {
	v := a.Value.Resolve()
	switch v.Kind() {
	case slog.KindGroup:
		group := v.Group()
		plain := make([]slog.Attr, len(group))
		for i, g := range group {
			plain[i] = plainAttr(g)
		}
		return slog.Attr{Key: a.Key, Value: slog.GroupValue(plain...)}
	case slog.KindAny:
		return slog.Attr{Key: a.Key, Value: plainValue(v)}
	default:
		return slog.Attr{Key: a.Key, Value: v}
	}
}

func plainValue(v slog.Value) slog.Value {
	x := v.Any()
	// The bridge already reads an error by its message; a named type that is
	// one keeps that.
	if _, ok := x.(error); ok {
		return v
	}
	rv := reflect.ValueOf(x)
	switch rv.Kind() {
	case reflect.String:
		return slog.StringValue(rv.String())
	case reflect.Bool:
		return slog.BoolValue(rv.Bool())
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return slog.Int64Value(rv.Int())
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return slog.Uint64Value(rv.Uint())
	case reflect.Float32, reflect.Float64:
		return slog.Float64Value(rv.Float())
	default:
		return v
	}
}
