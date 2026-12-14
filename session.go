package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"time"
)

type session struct {
	Mode        string `json:"mode"`
	Token       string `json:"token"`
	offline     demo
	live        *live
	nextRefresh time.Time
	nextScan    time.Time
	nextRead    time.Time
}

// The HTTP layer serializes session operations, including client replacement.
func (s *session) close() {
	if s.live != nil {
		s.live.client.Close()
	}
	*s = session{Mode: "connect", Token: rand.Text()}
}

func reply(w http.ResponseWriter, result any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

func (s *session) serve(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	change := path == "/api/inspect" || path == "/api/connect" || path == "/api/disconnect" || path == "/api/demo" || path == "/api/refresh"
	if change && r.Method != http.MethodPost || !change && r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method not allowed", 405)
		return
	}
	if path == "/api/session" {
		reply(w, s)
		return
	}
	if (change || s.Mode != "demo") && r.Header.Get("X-TopicTrail") != s.Token {
		http.Error(w, "Session changed. Reload the page.", 409)
		return
	}
	if change && (r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("Content-Type") != "application/json" || r.URL.RawQuery != "") {
		http.Error(w, "Local JSON requests only", 403)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	switch path {
	case "/api/disconnect":
		s.close()
		reply(w, s)
	case "/api/demo", "/api/connect":
		if s.Mode != "connect" {
			http.Error(w, "Disconnect first.", 409)
			return
		}
		if path == "/api/demo" {
			s.Mode = "demo"
			s.offline = newDemo()
		} else {
			var config connection
			dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10))
			dec.DisallowUnknownFields()
			if dec.Decode(&config) != nil || dec.Decode(new(any)) != io.EOF {
				http.Error(w, "Check connection fields and certificate size.", 400)
				return
			}
			client, err := connect(ctx, config)
			if err != nil {
				http.Error(w, err.Error(), 400)
				return
			}
			s.live = client
			s.Mode = "live"
		}
		s.Token = rand.Text()
		reply(w, s)
	case "/api/inspect":
		var query struct {
			Revision string `json:"revision"`
			Checked  int    `json:"checked"`
			Group    string `json:"group"`
		}
		if s.live == nil || json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&query) != nil {
			http.Error(w, "Invalid inspection.", 400)
			return
		}
		if query.Revision != s.live.index.Revision || query.Checked != s.live.index.Checked {
			http.Error(w, "Catalog changed. Loading cached results.", 412)
			return
		}
		if query.Group != "" && s.live.byName[query.Group] == nil {
			http.NotFound(w, r)
			return
		}
		// Serialize repeated scan clicks and bound rapid group selections.
		next := s.nextRead
		if query.Group == "" && s.nextScan.After(next) {
			next = s.nextScan
		}
		if !waitUntil(ctx, next) {
			return
		}
		if query.Group == "" {
			s.nextScan = time.Now().Add(time.Second)
		}
		s.nextRead = time.Now().Add(200 * time.Millisecond)
		reply(w, s.live.inspect(ctx, query.Group))
	case "/api/catalog", "/api/refresh":
		if s.Mode == "demo" {
			reply(w, s.offline.catalog)
			return
		}
		if s.live == nil {
			http.Error(w, "Connect first.", 409)
			return
		}
		if change {
			if time.Now().Before(s.nextRefresh) {
				http.Error(w, "Wait a moment before refreshing.", 429)
				return
			}
			s.nextRefresh = time.Now().Add(time.Second)
			var focus struct {
				Group string `json:"group"`
			}
			if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&focus) != nil {
				http.Error(w, "Invalid refresh.", 400)
				return
			}
			if err := s.live.refresh(ctx, focus.Group); err != nil {
				http.Error(w, err.Error(), 503)
				return
			}
		}
		reply(w, s.live.index)
	case "/api/partitions":
		q := r.URL.Query()
		key := pair{q.Get("topic"), q.Get("group")}
		if s.live == nil {
			rows, ok := s.offline.rows[key]
			if !ok {
				http.NotFound(w, r)
				return
			}
			reply(w, snapshot{MeasuredAt: time.Now().UTC(), Rows: rows})
			return
		}
		if !s.live.links[key] {
			http.NotFound(w, r)
			return
		}
		// Cap bursty selection changes, without dropping a user's final choice.
		if !waitUntil(ctx, s.nextRead) {
			return
		}
		s.nextRead = time.Now().Add(200 * time.Millisecond)
		snap, err := s.live.snapshot(ctx, key)
		if err != nil {
			http.Error(w, err.Error(), 503)
			return
		}
		reply(w, snap)
	default:
		http.NotFound(w, r)
	}
}

func waitUntil(ctx context.Context, t time.Time) bool {
	if d := time.Until(t); d > 0 {
		select {
		case <-time.After(d):
		case <-ctx.Done():
			return false
		}
	}
	return ctx.Err() == nil
}
