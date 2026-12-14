package main

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

func TestLag(t *testing.T) {
	for _, tc := range []struct {
		name                        string
		start, end, committed, want reading
	}{
		{"zero commit", known(0), known(74), known(0), known(74)},
		{"caught up", known(10), known(74), known(74), known(0)},
		{"first retained offset", known(10), known(74), known(10), known(64)},
		{"before log", known(10), known(74), known(9), reading{Issue: outside}},
		{"beyond log", known(10), known(74), known(75), reading{Issue: outside}},
		{"inverted log", known(75), known(74), known(74), reading{Issue: failed}},
		{"missing commit", known(0), known(74), reading{Issue: noCommit}, reading{Issue: noCommit}},
		{"partial response", reading{}, known(74), known(5), reading{Issue: partial}},
		{"denied end", known(0), reading{Issue: denied}, known(5), reading{Issue: denied}},
		{"read error", known(0), known(74), reading{Issue: failed}, reading{Issue: failed}},
		{"max int64", known(0), known(math.MaxInt64), known(0), known(math.MaxInt64)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := lag(tc.start, tc.end, tc.committed)
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestExactWireValues(t *testing.T) {
	data, err := json.Marshal([]reading{known(math.MaxInt64), known(0), {Issue: noCommit}})
	if err != nil || string(data) != `[{"value":"9223372036854775807"},{"value":"0"},{"issue":"missing"}]` {
		t.Fatalf("unexpected wire values %s (%v)", data, err)
	}
}

func TestRelationships(t *testing.T) {
	hidden := partition{Assignment: assignment{Issue: denied}, Committed: known(42)}
	historical := partition{Committed: known(0)}
	active := partition{Assignment: assignment{Member: "test"}, Committed: reading{Issue: noCommit}}
	for _, tc := range []struct {
		observations []partition
		want         status
	}{
		{nil, unknown},
		{[]partition{{Committed: reading{Issue: noCommit}}}, unknown},
		{[]partition{historical}, stored},
		{[]partition{historical, hidden}, unknown},
		{[]partition{hidden, active}, assigned},
	} {
		if got := relationship(tc.observations); got != tc.want {
			t.Errorf("relationship(%v) = %q, want %q", tc.observations, got, tc.want)
		}
	}
}

func TestCatalogMatchesPartitionsInBothDirections(t *testing.T) {
	data := newDemo()
	forward := map[pair]status{}
	backward := map[pair]status{}
	for _, topic := range data.catalog.Topics {
		for _, group := range topic.Groups {
			key := pair{topic.Name, group.Name}
			rows := data.rows[key]
			if len(rows) != topic.Partitions || relationship(rows) != group.Status {
				t.Fatalf("inconsistent group or partition count for %v", key)
			}
			for i, row := range rows {
				if row.ID != i || row.Committed.Value != nil && *row.Committed.Value < 0 {
					t.Fatalf("bad observation for %v partition %d", key, i)
				}
			}
			forward[key] = group.Status
		}
	}
	for _, group := range data.catalog.Groups {
		for _, topic := range group.Topics {
			backward[pair{topic.Name, group.Name}] = topic.Status
		}
	}
	if !reflect.DeepEqual(forward, backward) || len(forward) != len(data.rows) {
		t.Fatal("topic and group indexes disagree")
	}
}
