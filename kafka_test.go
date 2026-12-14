package main

import (
	"context"
	"errors"
	"math"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
)

func TestConnectionValidation(t *testing.T) {
	for _, c := range []connection{
		{Mode: "local", Brokers: "example.invalid:9092"},
		{Mode: "local", Brokers: "localhost:9092", Password: "secret"},
		{Mode: "tls", Brokers: "localhost:9092", CA: "invalid"},
		{Mode: "tls", Brokers: "localhost:9092", Username: "user"},
		{Mode: "plain", Brokers: "localhost:9092"},
		{Mode: "tls", Brokers: "localhost:9092,ftp://other:1"},
		{Mode: "tls", Brokers: "localhost:0"},
	} {
		if _, err := c.options(); err == nil {
			t.Fatal("invalid connection accepted")
		}
	}
	if _, err := localDial(context.Background(), "tcp", "example.invalid:9092"); err == nil || !strings.Contains(err.Error(), "loopback") {
		t.Fatal("unsafe advertised address")
	}
	if strings.Contains(explain("test", errors.New("sasl: secret")), "secret") {
		t.Fatal("broker message leaked")
	}
}

func TestPartialBoundaries(t *testing.T) {
	values := kadm.ListedOffsets{"orders": {1: {Offset: math.MaxInt64}, 2: {Err: kerr.TopicAuthorizationFailed}}}
	key := pair{topic: "orders"}
	if boundary(values, key, 0, nil).Issue != partial || boundary(values, key, 2, nil).Issue != denied || *boundary(values, key, 1, nil).Value != math.MaxInt64 {
		t.Fatal("missing or denied offset misclassified")
	}
}

// Only the disposable fixture supplies this address.
func TestDisposableBroker(t *testing.T) {
	host := os.Getenv("TT_ADDRESS")
	if host == "" {
		t.Skip("use make integration")
	}
	if !strings.HasPrefix(host, "127.0.0.1:") {
		t.Fatal("expected local test fixture")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	client, err := connect(ctx, connection{Mode: "local", Brokers: host})
	if err != nil {
		t.Fatal(err)
	}
	defer client.client.Close()
	if len(client.index.Topics) != 3 || len(client.index.Groups) != 3 || len(client.index.Warnings) > 0 {
		t.Fatalf("unexpected index: %+v", client.index)
	}
	for key, want := range map[pair]struct {
		s   status
		lag int64
	}{
		{"orders.test", "billing-test"}:   {assigned, 7},
		{"orders.test", "warehouse-test"}: {stored, 9},
		{"stock.test", "stock-reader"}:    {assigned, 2},
	} {
		if !client.links[key] {
			t.Errorf("missing link %v", key)
			continue
		}
		s, err := client.snapshot(ctx, key)
		if err != nil {
			t.Fatal(err)
		}
		if s.Status != want.s || s.Rows[0].Lag.Value == nil || *s.Rows[0].Lag.Value != want.lag {
			t.Errorf("%v: %+v", key, s)
		}
		if key.group == "billing-test" && (s.Rows[1].Lag.Issue != noCommit || s.Rows[1].Assignment.Member == "") {
			t.Error("missing commit masked")
		}
	}
}
