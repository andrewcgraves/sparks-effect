package valhalla

import (
	"errors"
	"math"
	"slices"
	"strings"
	"testing"
)

func encodePolyline6(points []LatLng) string {
	var b strings.Builder
	var prevLat, prevLng int64
	for _, p := range points {
		lat := int64(math.Round(p.Lat * polylinePrecision))
		lng := int64(math.Round(p.Lng * polylinePrecision))
		encodeSignedValue(&b, lat-prevLat)
		encodeSignedValue(&b, lng-prevLng)
		prevLat, prevLng = lat, lng
	}
	return b.String()
}

func encodeSignedValue(b *strings.Builder, v int64) {
	u := uint64(v) << 1
	if v < 0 {
		u = ^u
	}
	for u >= 0x20 {
		b.WriteByte(byte(0x20|(u&0x1f)) + 63)
		u >>= 5
	}
	b.WriteByte(byte(u) + 63)
}

func TestDecodePolyline6RoundTripsAKnownLine(t *testing.T) {
	want := []LatLng{{Lat: 37.7749, Lng: -122.4194}, {Lat: 37.79, Lng: -122.397}, {Lat: 37.79, Lng: -122.397}}
	got, err := decodePolyline6(encodePolyline6(want))
	if err != nil {
		t.Fatalf("decodePolyline6 = %v", err)
	}
	if !slices.Equal(got, want) {
		t.Errorf("decodePolyline6 = %v, want %v", got, want)
	}
}

func FuzzDecodePolyline6(f *testing.F) {
	for _, seed := range []string{
		"",
		"_y_|fA~numhF",
		encodePolyline6([]LatLng{{Lat: 37.7749, Lng: -122.4194}, {Lat: 37.79, Lng: -122.397}}),
		encodePolyline6([]LatLng{{Lat: -90, Lng: -180}, {Lat: 90, Lng: 180}, {Lat: 0, Lng: 0}}),
		"_y_|fA",
		"\x00\xff",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, encoded string) {
		points, err := decodePolyline6(encoded)
		if err != nil {
			if !errors.Is(err, errMalformedPolyline) {
				t.Fatalf("decodePolyline6(%q) error = %v, want errMalformedPolyline", encoded, err)
			}
			return
		}
		again, err := decodePolyline6(encodePolyline6(points))
		if err != nil {
			t.Fatalf("re-encoding %v does not decode: %v", points, err)
		}
		if !slices.Equal(again, points) {
			t.Errorf("decodePolyline6(%q) = %v, re-encoded it decodes to %v", encoded, points, again)
		}
	})
}
