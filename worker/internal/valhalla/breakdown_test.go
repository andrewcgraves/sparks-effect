package valhalla

import (
	"encoding/json"
	"errors"
	"math"
	"testing"
	"time"
)

// SPA-335's measured trip: 1374 s to the platform, a 1002 s transit maneuver
// that is a 462 s wait and a 540 s ride, then 414 s of egress.
const spa335RouteJSON = `{"trip":{
	"locations":[{"date_time":"2026-09-02T08:00"}],
	"legs":[{"maneuvers":[
		{"travel_mode":"pedestrian","time":1374},
		{"travel_mode":"transit","time":1002,"transit_info":{"operator_name":"Muni","transit_stops":[
			{"departure_date_time":"2026-09-02T08:31-07:00"},
			{"arrival_date_time":"2026-09-02T08:40-07:00"}]}},
		{"travel_mode":"pedestrian","time":414}]}],
	"summary":{"time":2790,"length":3.1}}}`

var fuzzDepartAt = time.Date(2026, 9, 2, 8, 0, 0, 0, time.UTC)

func FuzzAccessBreakdown(f *testing.F) {
	for _, seed := range []string{
		spa335RouteJSON,
		`{"trip":{"locations":[{"date_time":"2026-09-02T08:00"}],"legs":[{"maneuvers":[
			{"travel_mode":"transit","time":540,"transit_info":{"transit_stops":[
				{"departure_date_time":"2026-09-02T08:00"},{"arrival_date_time":"2026-09-02T08:09"}]}}]}],
			"summary":{"time":540}}}`,
		`{"trip":{"legs":[{"maneuvers":[{"travel_mode":"pedestrian","time":600}]}],"summary":{"time":600}}}`,
		`{"trip":{"legs":[{"maneuvers":[{"travel_mode":"transit","time":600,"transit_info":{"transit_stops":[]}}]}],"summary":{"time":600}}}`,
		`{"trip":{"legs":[{"maneuvers":[{"travel_mode":"transit","time":-1}]}],"summary":{"time":-1}}}`,
	} {
		f.Add([]byte(seed))
	}
	f.Fuzz(func(t *testing.T, raw []byte) {
		var body routeBody
		if json.Unmarshal(raw, &body) != nil {
			return
		}
		total := int(math.Round(body.Trip.Summary.Time))
		// Route passes a negative summary.time through as the total, and a
		// walk-only split is that total. Bounding it belongs in Route.
		if total < 0 {
			return
		}
		split, err := body.breakdown(fuzzDepartAt, total)
		if err != nil {
			if !errors.Is(err, ErrUnreconciled) {
				t.Fatalf("breakdown error = %v, want ErrUnreconciled", err)
			}
			if split != nil {
				t.Fatalf("breakdown = %+v beside error %v, want nil", *split, err)
			}
			return
		}
		if split == nil {
			t.Fatal("breakdown = nil, nil; want a split or an error")
		}
		if split.Total() != total {
			t.Errorf("split %+v sums to %d s, want the %d s total", *split, split.Total(), total)
		}
		if split.WalkSecs < 0 || split.WaitSecs < 0 || split.RideSecs < 0 {
			t.Errorf("split %+v has a negative component for a %d s total", *split, total)
		}
	})
}
