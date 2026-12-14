package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

const testHost = "127.0.0.1:12345"

func TestLocalOnly(t *testing.T) {
	h := handler(testHost, newDemo())
	for _, tc := range []struct {
		host, origin, site, method string
		want                       int
	}{
		{testHost, "", "none", "GET", 200},
		{testHost, "http://" + testHost, "same-origin", "GET", 200},
		{"example.invalid", "", "", "GET", 403},
		{"127.0.0.1:1111", "", "", "GET", 403},
		{testHost, "http://127.0.0.1:1111", "", "GET", 403},
		{testHost, "null", "", "GET", 403},
		{testHost, "", "cross-site", "GET", 403},
		{testHost, "", "", "POST", 405},
		{testHost, "", "", "OPTIONS", 405},
	} {
		r := httptest.NewRequest(tc.method, "http://"+tc.host+"/api/catalog", nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("Sec-Fetch-Site", tc.site)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want || w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("request %+v, status %d, headers %v", tc, w.Code, w.Header())
		}
	}
}

func TestHTTP(t *testing.T) {
	h := handler(testHost, newDemo())
	get := func(path string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "http://"+testHost+path, nil))
		if w.Code != want {
			t.Fatalf("%s returned %d, want %d", path, w.Code, want)
		}
		return w
	}
	for _, path := range []string{"/", "/styles.css", "/mark.svg", "/dist/model.js", "/dist/app.js"} {
		w := get(path, 200)
		if w.Body.Len() == 0 || !strings.Contains(w.Header().Get("Content-Security-Policy"), "default-src 'self'") {
			t.Errorf("missing embedded asset or CSP for %s", path)
		}
	}
	for _, path := range []string{"/dist/", "/main.go", "/api/partitions", "/api/partitions?topic=sandbox.events&group=billing-service"} {
		get(path, 404)
	}
	if strings.Contains(get("/api/catalog", 200).Body.String(), "committed") {
		t.Error("catalog should not load partition details")
	}
	var s snapshot
	w := get("/api/partitions?topic=orders.created&group=billing-service", 200)
	if err := json.Unmarshal(w.Body.Bytes(), &s); err != nil {
		t.Fatal(err)
	}
	if s.MeasuredAt.IsZero() || len(s.Rows) != 8 || *s.Rows[3].Lag.Value != 8420 || s.Rows[7].Lag.Issue != noCommit {
		t.Errorf("unexpected snapshot %+v", s)
	}
}

func TestSessionGuardAndDisconnect(t *testing.T) {
	app := handler(testHost, demo{})
	const origin = "http://" + testHost
	call := func(path, originHeader, token, contentType, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", origin+path, strings.NewReader(body))
		req.Header.Set("Content-Type", contentType)
		req.Header.Set("Origin", originHeader)
		req.Header.Set("X-TopicTrail", token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		return w
	}
	start := app.session.Token
	const content = "application/json"
	for _, bad := range []struct{ origin, token, typ string }{
		{"", start, content}, {"http://example.invalid", start, content}, {origin, "", content}, {origin, start, "text/plain"},
	} {
		if call("/api/demo", bad.origin, bad.token, bad.typ, "{}").Code < 400 {
			t.Fatal("accepted cross-origin or unverified request")
		}
	}
	for _, body := range []string{
		`{"brokers":"localhost:1","mode":"local","password":"sentinel"}`,
		`{"brokers":"localhost:1","mode":"tls","insecure":true,"password":"sentinel"}`,
		strings.Repeat("x", 129<<10),
	} {
		w := call("/api/connect", origin, start, content, body)
		if w.Code != 400 || strings.Contains(w.Body.String(), "sentinel") {
			t.Fatalf("unsafe validation response %d", w.Code)
		}
	}
	if call("/api/connect?password=sentinel", origin, start, content, "{}").Code != 403 {
		t.Fatal("query settings accepted")
	}
	if call("/api/demo", origin, start, content, "{}").Code != 200 || app.session.Mode != "demo" {
		t.Fatal("demo unavailable")
	}
	if call("/api/disconnect", origin, start, content, "{}").Code != 409 {
		t.Fatal("old session controlled new session")
	}
	if call("/api/disconnect", origin, app.session.Token, content, "{}").Code != 200 {
		t.Fatal("disconnect failed")
	}
	if app.session.Mode != "connect" || app.session.offline.rows != nil || app.session.live != nil || app.session.Token == start {
		t.Fatal("disconnect retained data")
	}
}
