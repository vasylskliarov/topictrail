package main

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kmsg"
)

const scaleTopic = "orders.00000.created"
const scaleLast = "payments-19999-reconciliation-international-warehouse-delivery-notifications-archive"
const scaleHidden = "payments-00002"

type fakeAdmin struct {
	list, metadata, descriptions, offsets, maxBatch, inspected int
	stop                                                       func()
	failure                                                    error
	slow                                                       bool
}

func (f *fakeAdmin) ListTopics(context.Context, ...string) (kadm.TopicDetails, error) {
	f.metadata++
	result := kadm.TopicDetails{}
	for i := 0; i < 5000; i++ {
		t := fmt.Sprintf("orders.%05d.created", i)
		if i == 4999 {
			t += "." + strings.Repeat("abcdefgh", 14)
		}
		result[t] = kadm.TopicDetail{Topic: t, Partitions: kadm.PartitionDetails{0: {}, 1: {}, 2: {}}}
	}
	return result, nil
}

func (f *fakeAdmin) ListGroups(context.Context, ...string) (kadm.ListedGroups, error) {
	f.list++
	if f.failure != nil {
		return nil, f.failure
	}
	result := kadm.ListedGroups{}
	for i := 0; i < 20000; i++ {
		g := fmt.Sprintf("payments-%05d", i)
		if i == 19999 {
			g = scaleLast
		}
		state := "Stable"
		if i%2 == 0 {
			state = "Empty"
		}
		result[g] = kadm.ListedGroup{Group: g, GroupType: "consumer", ProtocolType: "consumer", State: state}
	}
	return result, nil
}

func (f *fakeAdmin) DescribeGroups(context.Context, ...string) (kadm.DescribedGroups, error) {
	panic("unexpected classic group")
}

func (f *fakeAdmin) DescribeConsumerGroups(ctx context.Context, names ...string) (kadm.DescribedConsumerGroups, error) {
	f.descriptions++
	f.maxBatch = max(f.maxBatch, len(names))
	result := kadm.DescribedConsumerGroups{}
	if f.slow && names[0] == "payments-00275" && len(names) > 1 {
		select {
		case <-time.After(5 * time.Second):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	for _, name := range names {
		g := kadm.DescribedConsumerGroup{Group: name, State: "Empty"}
		if name == scaleHidden {
			g.Err = kerr.GroupAuthorizationFailed
			g.State = ""
		} else if name == scaleLast || name[len(name)-1]%2 == 1 {
			g.State = "Stable"
			g.Members = []kadm.ConsumerGroupMember{{MemberID: "reader-01", Assignment: kadm.TopicsSet{scaleTopic: {0: {}, 1: {}, 2: {}}}}}
		}
		result[name] = g
	}
	return result, nil
}

func (f *fakeAdmin) FetchManyOffsets(_ context.Context, names ...string) kadm.FetchOffsetsResponses {
	f.offsets++
	f.inspected += len(names)
	f.maxBatch = max(f.maxBatch, len(names))
	result := kadm.FetchOffsetsResponses{}
	for _, name := range names {
		result[name] = kadm.FetchOffsetsResponse{Group: name, Fetched: kadm.OffsetResponses{scaleTopic: {0: {Offset: kadm.Offset{At: 2}}}}}
	}
	if f.stop != nil {
		f.stop()
	}
	return result
}

func (*fakeAdmin) ListStartOffsets(context.Context, ...string) (kadm.ListedOffsets, error) {
	return kadm.ListedOffsets{scaleTopic: {0: {Offset: 0}, 1: {Offset: 0}, 2: {Offset: 0}}}, nil
}
func (*fakeAdmin) ListEndOffsets(context.Context, ...string) (kadm.ListedOffsets, error) {
	return kadm.ListedOffsets{scaleTopic: {0: {Offset: 9}, 1: {Offset: 4}, 2: {Offset: 8}}}, nil
}
func (*fakeAdmin) Close() {}
func (*fakeAdmin) Request(_ context.Context, req kmsg.Request) (kmsg.Response, error) {
	g := req.(*kmsg.OffsetFetchRequest).Groups[0]
	partitions := []kmsg.OffsetFetchResponseGroupTopicPartition{{Partition: 0, Offset: 2}, {Partition: 1, Offset: -1}, {Partition: 2, Offset: 8}}
	return &kmsg.OffsetFetchResponse{Groups: []kmsg.OffsetFetchResponseGroup{{
		Group: g.Group, Topics: []kmsg.OffsetFetchResponseGroupTopic{{Topic: scaleTopic, Partitions: partitions}},
	}}}, nil
}

func TestLargeCatalog(t *testing.T) {
	f := new(fakeAdmin)
	l := &live{client: f, admin: f}
	ctx := context.Background()
	if err := l.refresh(ctx, ""); err != nil {
		t.Fatal(err)
	}
	if len(l.index.Topics) != 5000 || len(l.index.Groups) != 20000 || f.list != 1 || f.metadata != 1 || f.descriptions != 0 || f.offsets != 0 || l.index.Checked != 0 {
		t.Fatalf("discovery unexpectedly truncated or eager: %+v", f)
	}
	l.inspect(ctx, scaleLast)
	l.inspect(ctx, scaleLast)
	if f.descriptions != 1 || f.offsets != 1 || f.inspected != 1 || !l.links[pair{scaleTopic, scaleLast}] {
		t.Fatal("targeted or repeated lookup scanned unrelated groups")
	}
	delta := l.inspect(ctx, "")
	if delta.Checked != 251 || len(delta.Groups) != 250 || f.maxBatch > 25 || f.inspected != 251 || f.offsets != 11 || f.descriptions != 11 {
		t.Fatalf("scan exceeded call budget: %+v", f)
	}
	hidden := l.byName[scaleHidden]
	if !hidden.Partial || hidden.Topics[0].Status != unknown || len(delta.Warnings) == 0 || !l.byName["payments-00250"].CheckedAt.IsZero() {
		t.Fatal("partial access confused with absence")
	}
	interrupted, cancel := context.WithCancel(ctx)
	defer cancel()
	f.stop = func() {
		if f.inspected == 301 {
			cancel()
		}
	}
	part := l.inspect(interrupted, "")
	if !part.Interrupted || part.Checked != 276 || len(part.Groups) != 25 || f.offsets != 13 || !l.byName["payments-00275"].CheckedAt.IsZero() {
		t.Fatal("cancelled batch published or subsequent requests made")
	}
	next := l.inspect(ctx, "")
	if next.Groups[0].Name != "payments-00275" || next.Checked != 526 {
		t.Fatal("resume skipped work")
	}
	old := l.index.Revision
	f.failure = errors.New("unreachable test endpoint: do not show this")
	if err := l.refresh(ctx, scaleLast); err == nil || strings.Contains(err.Error(), "do not show") || !strings.Contains(err.Error(), "Bootstrap") || l.index.Revision != old || l.index.Checked != 526 {
		t.Fatal("failed refresh lost the prior generation or exposed the raw error")
	}
	f.failure = nil
	if err := l.refresh(ctx, scaleLast); err != nil || l.index.Checked != 1 || l.index.Revision == old || !l.links[pair{scaleTopic, scaleLast}] {
		t.Fatal("refresh failed to invalidate cache or retain selected group")
	}
}

func TestScaleBrowser(t *testing.T) {
	if os.Getenv("TT_SCALE") != "1" {
		t.Skip("use make scale")
	}
	for _, width := range []int{1280, 390} {
		t.Run(fmt.Sprint(width), func(t *testing.T) {
			f := &fakeAdmin{slow: true}
			s := httptest.NewUnstartedServer(nil)
			a := handler(s.Listener.Addr().String(), demo{})
			l := &live{admin: f, client: f}
			start := time.Now()
			if err := l.refresh(t.Context(), ""); err != nil {
				t.Fatal(err)
			}
			t.Logf("Synthetic catalog construction: %s", time.Since(start))
			l.index.Synthetic = true
			a.session.Mode, a.session.live = "live", l
			s.Config.Handler = a
			s.Start()
			defer s.Close()
			ctx, cancel := context.WithTimeout(t.Context(), 75*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, "node", "tests/scale.mjs", s.URL, fmt.Sprint(width), scaleLast)
			cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
			if err := cmd.Run(); err != nil {
				t.Fatal(err)
			}
			s.Close()
			if f.metadata != 1 || f.list != 1 || f.maxBatch > 25 || f.inspected > 276 {
				t.Fatalf("unexpected scan: %+v", f)
			}
		})
	}
}
