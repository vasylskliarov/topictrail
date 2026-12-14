package main

import (
	"sort"
	"time"
)

type issue string

const (
	noCommit issue = "missing"
	denied   issue = "denied"
	partial  issue = "partial"
	failed   issue = "error"
	outside  issue = "out-of-range"
)

// Use decimal strings on the wire. A JavaScript number cannot represent every
// Kafka offset, and a real zero must survive omission of missing values.
type reading struct {
	Value *int64 `json:"value,string,omitempty"`
	Issue issue  `json:"issue,omitempty"`
}

func known(n int64) reading { return reading{Value: &n} }

type assignment struct {
	Member string `json:"member,omitempty"`
	Issue  issue  `json:"issue,omitempty"`
}

type partition struct {
	ID         int        `json:"id"`
	Assignment assignment `json:"assignment"`
	Committed  reading    `json:"committed"`
	Start      reading    `json:"start"`
	End        reading    `json:"end"`
	Lag        reading    `json:"lag"`
}

func lag(start, end, committed reading) reading {
	for _, r := range []reading{committed, start, end} {
		if r.Issue != "" {
			return reading{Issue: r.Issue}
		}
		if r.Value == nil {
			return reading{Issue: partial}
		}
	}
	if *start.Value < 0 || *end.Value < *start.Value {
		return reading{Issue: failed}
	}
	if *committed.Value < *start.Value || *committed.Value > *end.Value {
		return reading{Issue: outside}
	}
	return known(*end.Value - *committed.Value)
}

type status string

const (
	assigned status = "assigned"
	stored   status = "stored"
	unknown  status = "unknown"
)

func relationship(rows []partition) status {
	visible, hasCommit := true, false
	for _, p := range rows {
		if p.Assignment.Issue != "" {
			visible = false
		} else if p.Assignment.Member != "" {
			return assigned
		}
		if p.Committed.Value != nil && p.Committed.Issue == "" {
			hasCommit = true
		}
	}
	if visible && hasCommit {
		return stored
	}
	return unknown
}

type link struct {
	Name   string `json:"name"`
	Status status `json:"status"`
}

type topic struct {
	Name       string `json:"name"`
	Partitions int    `json:"partitions"`
	Groups     []link `json:"groups"`
}

type group struct {
	CheckedAt time.Time `json:"checkedAt,omitzero"`
	Partial   bool      `json:"partial,omitempty"`
	Name      string    `json:"name"`
	State     string    `json:"state"`
	Topics    []link    `json:"topics"`
}

type catalog struct {
	Synthetic bool      `json:"synthetic,omitempty"`
	Revision  string    `json:"revision,omitempty"`
	Checked   int       `json:"checked"`
	IndexedAt time.Time `json:"indexedAt,omitzero"`
	Warnings  []string  `json:"warnings,omitempty"`
	Topics    []topic   `json:"topics"`
	Groups    []*group  `json:"groups"`
}

type pair struct{ topic, group string }

type demo struct {
	catalog catalog
	rows    map[pair][]partition
}

func newDemo() demo {
	d := demo{rows: make(map[pair][]partition)}
	groups := make(map[string]*group)
	// Each topic shares log boundaries across all its readers. Each reader
	// supplies separate observations of membership and committed offsets.
	type reader struct {
		name, state string
		observe     func(int, int64) (assignment, reading)
	}
	add := func(name string, ends []int64, readers ...reader) {
		t := topic{Name: name, Partitions: len(ends), Groups: []link{}}
		for _, r := range readers {
			rows := make([]partition, len(ends))
			for i, end := range ends {
				a, offset := r.observe(i, end)
				start := known(0)
				if end > 100000 {
					start = known(end - 100000)
				}
				rows[i] = partition{ID: i, Assignment: a, Committed: offset, Start: start, End: known(end)}
				rows[i].Lag = lag(start, rows[i].End, offset)
			}
			d.rows[pair{name, r.name}] = rows
			s := relationship(rows)
			t.Groups = append(t.Groups, link{Name: r.name, Status: s})
			g := groups[r.name]
			if g == nil {
				g = &group{Name: r.name, State: r.state}
				groups[r.name] = g
				d.catalog.Groups = append(d.catalog.Groups, g)
			}
			g.Topics = append(g.Topics, link{Name: name, Status: s})
		}
		d.catalog.Topics = append(d.catalog.Topics, t)
	}

	active := func(name, prefix string, gaps ...int64) reader {
		return reader{name, "Stable", func(i int, end int64) (assignment, reading) {
			member := prefix + []string{"-01", "-02", "-03"}[i%3]
			// A member can hold a partition before its first commit.
			offset := reading{Issue: noCommit}
			if i < len(gaps) {
				offset = known(end - gaps[i])
			}
			return assignment{Member: member}, offset
		}}
	}
	archive := reader{"warehouse-sync", "Empty", func(i int, end int64) (assignment, reading) {
		if i == 1 {
			return assignment{}, known(0)
		}
		return assignment{}, known(end - int64(22000+i*700))
	}}
	restricted := reader{"audit-export", "Unknown", func(i int, end int64) (assignment, reading) {
		// A visible commit can link a group even when membership is hidden.
		offset := []reading{known(end - 95), {Issue: denied}, {Issue: partial}, {Issue: failed}}[i%4]
		return assignment{Issue: denied}, offset
	}}
	billing := active("billing-service", "billing", 340, 0, 2160, 8420, 138, 4620, 0)
	search := active("search-indexer", "indexer", 0, 74, 53, 9, 0, 74)
	alerts := active("notifications", "notify", 140, 960, 0, 140)
	shipping := active("fulfillment", "shipper", 80, 0, 60, 420)
	add("cart.updated", []int64{52010, 52938, 56428, 57209}, search, alerts)
	add("inventory.changes", []int64{32800, 30845, 34634, 30495, 34210, 33677}, search, archive)
	add("orders.cancelled", []int64{16940, 16844, 16229, 17338}, billing, shipping)
	add("orders.created", []int64{124820, 125604, 124320, 126840, 125034, 126110, 125788, 123965}, billing, archive, restricted)
	add("orders.fulfilled", []int64{89110, 89894, 87136, 88670}, shipping, alerts)
	add("payments.events", []int64{84001, 87343, 85111, 85032, 85825, 84732}, billing, restricted)
	add("products.updates", []int64{52391, 52125, 51283}, search)
	add("sandbox.events", []int64{0, 0, 0})
	add("shipments.tracking", []int64{34560, 33439, 35940, 34380}, shipping, alerts)
	add("users.activity", []int64{48620, 49751, 48390, 48692, 49026, 47520}, archive, restricted)
	add("users.registered", []int64{18223, 17462, 18896}, alerts)

	sort.Slice(d.catalog.Groups, func(i, j int) bool {
		return d.catalog.Groups[i].Name < d.catalog.Groups[j].Name
	})
	return d
}
