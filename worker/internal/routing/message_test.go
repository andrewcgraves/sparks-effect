package routing

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/andrewcgraves/sparks-effect-routing-worker/internal/transit"
)

func goldenBytes(t testing.TB) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "message.golden.json"))
	if err != nil {
		t.Fatalf("reading golden fixture: %v", err)
	}
	return b
}

func TestDecodeGoldenFixture(t *testing.T) {
	msg, err := Decode(goldenBytes(t))
	if err != nil {
		t.Fatalf("Decode(golden) = %v, want nil", err)
	}

	if msg.SchemaVersion != SchemaVersion {
		t.Errorf("SchemaVersion = %d, want %d", msg.SchemaVersion, SchemaVersion)
	}
	if want := "6f9619ff-8b86-d011-b42d-00c04fc964ff"; msg.RoutingJobID != want {
		t.Errorf("RoutingJobID = %q, want %q", msg.RoutingJobID, want)
	}
	if want := "0f3b7c2a-4d1e-4a5b-9c8d-2e6f1a0b3c4d"; msg.CompileJobID != want {
		t.Errorf("CompileJobID = %q, want %q", msg.CompileJobID, want)
	}
	if msg.Lat != 37.79 || msg.Lng != -122.397 {
		t.Errorf("origin = (%v, %v), want (37.79, -122.397)", msg.Lat, msg.Lng)
	}
	if msg.BudgetMins != 45 {
		t.Errorf("BudgetMins = %d, want 45", msg.BudgetMins)
	}
	if msg.Mode != transit.TravelModeWalk {
		t.Errorf("Mode = %q, want %q", msg.Mode, transit.TravelModeWalk)
	}
	if want := "3fa85f64-5717-4562-b3fc-2c963f66afa6"; msg.TraceID != want {
		t.Errorf("TraceID = %q, want %q", msg.TraceID, want)
	}
}

func TestDecodeAcceptsMessageWithoutTraceID(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal(goldenBytes(t), &m); err != nil {
		t.Fatalf("unmarshalling golden fixture: %v", err)
	}
	delete(m, "trace_id")
	body, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("re-marshalling: %v", err)
	}

	msg, err := Decode(body)
	if err != nil {
		t.Fatalf("Decode(no trace_id) = %v, want nil", err)
	}
	if msg.TraceID != "" {
		t.Errorf("TraceID = %q, want empty", msg.TraceID)
	}
}

func TestDecodeAcceptsTransitMode(t *testing.T) {
	var m map[string]any
	if err := json.Unmarshal(goldenBytes(t), &m); err != nil {
		t.Fatalf("unmarshalling golden fixture: %v", err)
	}
	m["mode"] = "transit"
	body, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("re-marshalling: %v", err)
	}

	msg, err := Decode(body)
	if err != nil {
		t.Fatalf("Decode(mode=transit) = %v, want nil", err)
	}
	if msg.Mode != transit.TravelModeTransit {
		t.Errorf("Mode = %q, want transit", msg.Mode)
	}
}

func TestDecodeGoldenFixtureGraphIsRoutable(t *testing.T) {
	msg, err := Decode(goldenBytes(t))
	if err != nil {
		t.Fatalf("Decode(golden) = %v, want nil", err)
	}

	data := transit.CompiledGraph{Graph: msg.Graph}

	nodes := data.Nodes()
	if len(nodes) != 2 {
		t.Fatalf("Nodes() returned %d nodes, want 2", len(nodes))
	}
	byslug := map[string]transit.Node{}
	for _, n := range nodes {
		byslug[n.Slug] = n
	}
	north, ok := byslug["north"]
	if !ok {
		t.Fatalf("Nodes() has no %q; got %v", "north", byslug)
	}
	if north.Lat != 37.7749 || north.Lng != -122.4194 {
		t.Errorf("north = (%v, %v), want (37.7749, -122.4194)", north.Lat, north.Lng)
	}
	if _, ok := byslug["south"]; !ok {
		t.Fatalf("Nodes() has no %q; got %v", "south", byslug)
	}

	south, ok := data.Search(map[string]int{"north": 0})["south"]
	if !ok {
		t.Fatal("Search from north did not reach south, want a path")
	}

	if south.TotalSecs != 2100 {
		t.Errorf("TotalSecs = %d, want 2100", south.TotalSecs)
	}
	if south.BoardWaitSecs != 300 {
		t.Errorf("BoardWaitSecs = %d, want 300", south.BoardWaitSecs)
	}
	if south.HopService != "svc-express" {
		t.Errorf("HopService = %q, want %q", south.HopService, "svc-express")
	}
	if south.PredecessorSlug != "north" {
		t.Errorf("PredecessorSlug = %q, want north", south.PredecessorSlug)
	}

	if south.HopRouteID != "rt-spine" {
		t.Errorf("HopRouteID = %q, want rt-spine", south.HopRouteID)
	}
	if south.HopFromChainageM != 27798.4 || south.HopToChainageM != 8123.9 {
		t.Errorf("hop chainages = (%v, %v), want (27798.4, 8123.9)",
			south.HopFromChainageM, south.HopToChainageM)
	}
}

func TestDecodeMessageWithoutEdgePlacementIsStillRoutable(t *testing.T) {
	older := bytes.NewBuffer(nil)
	var m map[string]any
	if err := json.Unmarshal(goldenBytes(t), &m); err != nil {
		t.Fatalf("unmarshalling golden fixture: %v", err)
	}
	graph := m["graph"].(map[string]any)
	svcs := graph["services"].([]any)
	edge := svcs[0].(map[string]any)["edges"].([]any)[0].(map[string]any)
	delete(edge, "route_id")
	delete(edge, "from_chainage_m")
	delete(edge, "to_chainage_m")
	if err := json.NewEncoder(older).Encode(m); err != nil {
		t.Fatalf("re-encoding: %v", err)
	}

	msg, err := Decode(older.Bytes())
	if err != nil {
		t.Fatalf("Decode(pre-SPA-264 message) = %v, want nil", err)
	}
	south, ok := transit.CompiledGraph{Graph: msg.Graph}.Search(map[string]int{"north": 0})["south"]
	if !ok {
		t.Fatal("Search from north did not reach south; an older message must still route")
	}
	if south.TotalSecs != 2100 {
		t.Errorf("TotalSecs = %d, want 2100 — placement is decoration, not weight", south.TotalSecs)
	}
	if south.HopRouteID != "" {
		t.Errorf("HopRouteID = %q, want empty on a message that carries none", south.HopRouteID)
	}
}

func TestDecodeRejectsUnusableMessages(t *testing.T) {
	tests := []struct {
		name  string
		mutis func(m map[string]any)
		want  error
	}{
		{
			name:  "future schema version",
			mutis: func(m map[string]any) { m["schema_version"] = SchemaVersion + 1 },
			want:  ErrUnsupportedSchema,
		},
		{
			name:  "missing schema version",
			mutis: func(m map[string]any) { delete(m, "schema_version") },
			want:  ErrUnsupportedSchema,
		},
		{
			name:  "no routing job id",
			mutis: func(m map[string]any) { m["routing_job_id"] = "" },
			want:  ErrMalformedMessage,
		},
		{
			name:  "no compile job id",
			mutis: func(m map[string]any) { m["compile_job_id"] = "" },
			want:  ErrMalformedMessage,
		},
		{
			name:  "no graph",
			mutis: func(m map[string]any) { m["graph"] = nil },
			want:  ErrMalformedMessage,
		},
		{
			name:  "unknown mode",
			mutis: func(m map[string]any) { m["mode"] = "teleport" },
			want:  ErrMalformedMessage,
		},
		{
			name:  "zero budget",
			mutis: func(m map[string]any) { m["budget_mins"] = 0 },
			want:  ErrMalformedMessage,
		},
		{
			name:  "negative budget",
			mutis: func(m map[string]any) { m["budget_mins"] = -5 },
			want:  ErrMalformedMessage,
		},
		{
			name:  "negative edge seconds",
			mutis: func(m map[string]any) { goldenEdge(m)["seconds"] = -1 },
			want:  ErrMalformedMessage,
		},
		{
			name:  "negative dwell",
			mutis: func(m map[string]any) { goldenEdge(m)["dwell_s"] = -1 },
			want:  ErrMalformedMessage,
		},
		{
			name:  "negative wait",
			mutis: func(m map[string]any) { goldenService(m)["wait_secs"] = -1 },
			want:  ErrMalformedMessage,
		},
		{
			name:  "edge seconds that overflow the search",
			mutis: func(m map[string]any) { goldenEdge(m)["seconds"] = math.MaxInt },
			want:  ErrMalformedMessage,
		},
		{
			name:  "wait that overflows the search",
			mutis: func(m map[string]any) { goldenService(m)["wait_secs"] = math.MaxInt },
			want:  ErrMalformedMessage,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var m map[string]any
			if err := json.Unmarshal(goldenBytes(t), &m); err != nil {
				t.Fatalf("unmarshalling golden fixture: %v", err)
			}
			tc.mutis(m)
			body, err := json.Marshal(m)
			if err != nil {
				t.Fatalf("re-marshalling: %v", err)
			}

			if _, err := Decode(body); !errors.Is(err, tc.want) {
				t.Errorf("Decode() error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestDecodeRejectsGarbage(t *testing.T) {
	if _, err := Decode([]byte("not json")); !errors.Is(err, ErrMalformedMessage) {
		t.Errorf("Decode(garbage) error = %v, want %v", err, ErrMalformedMessage)
	}
}

func goldenService(m map[string]any) map[string]any {
	return m["graph"].(map[string]any)["services"].([]any)[0].(map[string]any)
}

func goldenEdge(m map[string]any) map[string]any {
	return goldenService(m)["edges"].([]any)[0].(map[string]any)
}

// The golden message routed over a→b, b→c and c→b, so a negative bc+cb makes
// a cycle Dijkstra relaxes forever.
func graphMessage(t testing.TB, ab, bc, cb, dwell, wait int) []byte {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(goldenBytes(t), &m); err != nil {
		t.Fatalf("unmarshalling golden fixture: %v", err)
	}
	goldenService(m)["wait_secs"] = wait
	goldenService(m)["edges"] = []any{
		map[string]any{"from_slug": "a", "to_slug": "b", "seconds": ab, "dwell_s": dwell},
		map[string]any{"from_slug": "b", "to_slug": "c", "seconds": bc},
		map[string]any{"from_slug": "c", "to_slug": "b", "seconds": cb},
	}
	body, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("re-marshalling: %v", err)
	}
	return body
}

const searchDeadline = 5 * time.Second

// A search that never returns leaks its goroutine, but the test fails instead
// of hanging the suite.
func searchEveryOrigin(t *testing.T, g *transit.TransitGraph) (map[string]int, map[string]transit.Reached) {
	t.Helper()
	access := map[string]int{}
	for _, sg := range g.Services {
		for _, e := range sg.Edges {
			if _, ok := access[e.FromSlug]; !ok {
				access[e.FromSlug] = len(access) * 60
			}
		}
	}
	done := make(chan map[string]transit.Reached, 1)
	go func() { done <- transit.CompiledGraph{Graph: g}.Search(access) }()
	select {
	case reached := <-done:
		return access, reached
	case <-time.After(searchDeadline):
		t.Fatalf("Search from %v did not return within %s", access, searchDeadline)
		return nil, nil
	}
}

// Whatever Decode accepts, Search must finish on, and nothing is reached
// before its access leg ends. The second seed is a negative cycle; the last
// overflows the running total.
func FuzzDecode(f *testing.F) {
	f.Add(1800, 600, 600, 45, 300)
	f.Add(60, -120, 30, 0, 0)
	f.Add(0, 0, 0, 0, 0)
	f.Add(math.MaxInt, 0, 0, 0, 1)
	f.Fuzz(func(t *testing.T, ab, bc, cb, dwell, wait int) {
		msg, err := Decode(graphMessage(t, ab, bc, cb, dwell, wait))
		if err != nil {
			if !errors.Is(err, ErrMalformedMessage) {
				t.Fatalf("Decode() error = %v, want %v", err, ErrMalformedMessage)
			}
			return
		}
		access, reached := searchEveryOrigin(t, msg.Graph)
		for slug, r := range reached {
			if r.TotalSecs < access[r.SourceSlug] {
				t.Errorf("%q reached at %d s from %q, before its %d s access leg ends",
					slug, r.TotalSecs, r.SourceSlug, access[r.SourceSlug])
			}
		}
	})
}
