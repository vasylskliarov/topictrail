package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kerr"
	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/kmsg"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"github.com/twmb/franz-go/pkg/sasl/scram"
)

type connection struct {
	Brokers  string `json:"brokers"`
	Mode     string `json:"mode"`
	CA       string `json:"ca"`
	Username string `json:"username"`
	Password string `json:"password"`
}

func loopback(host string) bool {
	return strings.EqualFold(host, "localhost") || net.ParseIP(host).IsLoopback()
}

func localDial(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil || !loopback(host) {
		return nil, errors.New("local mode requires loopback advertised listeners")
	}
	if strings.EqualFold(host, "localhost") {
		address = net.JoinHostPort("127.0.0.1", port)
	}
	dialer := net.Dialer{Timeout: 3 * time.Second}
	return dialer.DialContext(ctx, network, address)
}

func (c connection) options() ([]kgo.Opt, error) {
	seeds := strings.Split(c.Brokers, ",")
	if len(seeds) > 10 {
		return nil, errors.New("Use up to ten bootstrap brokers.")
	}
	for i, seed := range seeds {
		seeds[i] = strings.TrimSpace(seed)
		host, port, err := net.SplitHostPort(seeds[i])
		n, parseErr := strconv.Atoi(port)
		if err != nil || parseErr != nil || n < 1 || n > 65535 || host == "" || strings.ContainsAny(host, " /@?#\r\n\t") {
			return nil, errors.New("Enter comma-separated brokers as host:port.")
		}
		if c.Mode == "local" && !loopback(host) {
			return nil, errors.New("Plaintext is limited to loopback. Use TLS for remote brokers.")
		}
	}
	opts := []kgo.Opt{
		kgo.SeedBrokers(seeds...), kgo.ClientID("topictrail-readonly"),
		kgo.DisableClientMetrics(), kgo.RequestRetries(1), kgo.RetryTimeout(4 * time.Second),
		kgo.RequestTimeoutOverhead(4 * time.Second), kgo.BrokerMaxReadBytes(64 << 20),
	}
	if c.Mode == "local" || c.Mode == "tls" {
		if c.Username != "" || c.Password != "" {
			return nil, errors.New("Credentials require SASL over TLS.")
		}
	} else if c.Username == "" || c.Password == "" {
		return nil, errors.New("SASL requires both a username and a password.")
	}
	if c.Mode == "local" {
		if c.CA != "" {
			return nil, errors.New("Choose TLS to use a CA certificate.")
		}
		return append(opts, kgo.Dialer(localDial)), nil
	}
	cfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if strings.TrimSpace(c.CA) != "" {
		cfg.RootCAs = x509.NewCertPool()
		if strings.Contains(c.CA, "PRIVATE KEY") || !cfg.RootCAs.AppendCertsFromPEM([]byte(c.CA)) {
			return nil, errors.New("TLS requires a valid CA certificate in PEM format.")
		}
	}
	opts = append(opts, kgo.DialTLSConfig(cfg), kgo.DialTimeout(3*time.Second))
	auth := scram.Auth{User: c.Username, Pass: c.Password}
	switch c.Mode {
	case "tls":
	case "plain":
		opts = append(opts, kgo.SASL(plain.Auth{User: c.Username, Pass: c.Password}.AsMechanism()))
	case "scram256":
		opts = append(opts, kgo.SASL(auth.AsSha256Mechanism()))
	case "scram512":
		opts = append(opts, kgo.SASL(auth.AsSha512Mechanism()))
	default:
		return nil, errors.New("Choose a supported connection mode.")
	}
	return opts, nil
}

func problem(err error) issue {
	if errors.Is(err, kerr.TopicAuthorizationFailed) || errors.Is(err, kerr.GroupAuthorizationFailed) || errors.Is(err, kerr.ClusterAuthorizationFailed) {
		return denied
	}
	if err == nil {
		return partial
	}
	return failed
}

// Never return broker-provided messages, hostnames or SASL details to HTTP.
func explain(operation string, err error) string {
	var cert *tls.CertificateVerificationError
	var record tls.RecordHeaderError
	switch {
	case errors.As(err, &cert), errors.As(err, &record), strings.Contains(strings.ToLower(err.Error()), "tls:"):
		return "TLS verification or handshake failed. Check the CA, broker name and port."
	case errors.Is(err, kerr.SaslAuthenticationFailed), errors.Is(err, kerr.UnsupportedSaslMechanism),
		strings.Contains(strings.ToLower(err.Error()), "sasl"):
		return "Authentication failed. Check the SASL mechanism and credentials."
	case problem(err) == denied:
		return "Access denied for " + operation + "."
	case errors.Is(err, context.DeadlineExceeded):
		return "Timed out reading " + operation + "."
	default:
		return "Broker unavailable while reading " + operation + ". Check bootstrap and advertised addresses."
	}
}

type live struct {
	client interface {
		kmsg.Requestor
		Close()
	}
	admin     catalogAdmin
	positions map[string]int
	byName    map[string]*group
	index     catalog
	topics    kadm.TopicDetails
	kinds     map[string]string
	links     map[pair]bool
}

func connect(ctx context.Context, c connection) (*live, error) {
	opts, err := c.options()
	if err != nil {
		return nil, err
	}
	client, err := kgo.NewClient(opts...)
	if err != nil {
		return nil, errors.New("Invalid Kafka client settings.")
	}
	l := &live{client: client, admin: kadm.NewClient(client)}
	if err = l.refresh(ctx, ""); err != nil {
		client.Close()
		return nil, err
	}
	return l, nil
}

type ownership struct {
	state   string
	members map[string]map[int32]string
	issue   issue
}

func (o *ownership) add(topic string, id int32, member string) {
	if o.members == nil {
		o.members = make(map[string]map[int32]string)
	}
	if o.members[topic] == nil {
		o.members[topic] = make(map[int32]string)
	}
	o.members[topic][id] = member
}

// Classic and KIP-848 groups expose different assignment structures.
// Only current assignments count. Subscriptions and target assignments do not.
func (l *live) describe(ctx context.Context, names []string, kinds map[string]string) map[string]ownership {
	out := make(map[string]ownership)
	var classic, modern []string
	for _, name := range names {
		if kinds[name] == "consumer" {
			modern = append(modern, name)
		} else {
			classic = append(classic, name)
		}
	}
	if len(classic) > 0 {
		all, err := l.admin.DescribeGroups(ctx, classic...)
		for _, name := range classic {
			g, ok := all[name]
			o := ownership{state: g.State}
			switch {
			case !ok:
				o.issue = problem(err)
			case g.Err != nil:
				o.issue = problem(g.Err)
			default:
				for _, m := range g.Members {
					a, ok := m.Assigned.AsConsumer()
					if !ok {
						o.issue = partial
						continue
					}
					for _, t := range a.Topics {
						for _, id := range t.Partitions {
							o.add(t.Topic, id, m.MemberID)
						}
					}
				}
			}
			out[name] = o
		}
	}
	if len(modern) > 0 && ctx.Err() == nil {
		all, err := l.admin.DescribeConsumerGroups(ctx, modern...)
		for _, name := range modern {
			g, ok := all[name]
			o := ownership{state: g.State}
			switch {
			case !ok:
				o.issue = problem(err)
			case g.Err != nil:
				o.issue = problem(g.Err)
			default:
				for _, m := range g.Members {
					for topic, ids := range m.Assignment {
						for id := range ids {
							o.add(topic, id, m.MemberID)
						}
					}
				}
			}
			out[name] = o
		}
	}
	for name, o := range out {
		if o.state != "Stable" && o.state != "Empty" && o.issue == "" {
			o.issue = partial
			out[name] = o
		}
	}
	return out
}

const (
	maxGroups = 250 // A deliberate scan's budget. Discovery always keeps the complete visible name list.
	batchSize = 25
)

type catalogAdmin interface {
	ListTopics(context.Context, ...string) (kadm.TopicDetails, error)
	ListGroups(context.Context, ...string) (kadm.ListedGroups, error)
	DescribeGroups(context.Context, ...string) (kadm.DescribedGroups, error)
	DescribeConsumerGroups(context.Context, ...string) (kadm.DescribedConsumerGroups, error)
	FetchManyOffsets(context.Context, ...string) kadm.FetchOffsetsResponses
	ListStartOffsets(context.Context, ...string) (kadm.ListedOffsets, error)
	ListEndOffsets(context.Context, ...string) (kadm.ListedOffsets, error)
}

func (l *live) warn(msg string) {
	if !slices.Contains(l.index.Warnings, msg) {
		l.index.Warnings = append(l.index.Warnings, msg)
	}
}

// ListGroups has no name selector. Search the returned names locally and pay
// for descriptions and offsets only when the viewer requests more evidence.
func (l *live) refresh(ctx context.Context, focus string) error {
	topics, err := l.admin.ListTopics(ctx)
	if err != nil {
		return errors.New(explain("topic metadata", err))
	}
	next := live{client: l.client, admin: l.admin, topics: topics, kinds: map[string]string{},
		links: map[pair]bool{}, positions: map[string]int{}, byName: map[string]*group{},
		index: catalog{Topics: []topic{}, Groups: []*group{}, Revision: rand.Text()}}
	for _, t := range topics.Sorted() {
		if t.Err != nil {
			next.warn(explain("topic metadata", t.Err))
			continue
		}
		next.positions[t.Topic] = len(next.index.Topics)
		next.index.Topics = append(next.index.Topics, topic{Name: t.Topic, Partitions: len(t.Partitions), Groups: []link{}})
	}
	groups, err := l.admin.ListGroups(ctx)
	if err != nil {
		reason := "Bootstrap metadata received. " + explain("group list", err)
		if len(groups) == 0 && problem(err) != denied {
			return errors.New(reason)
		}
		next.warn(reason)
	}
	for _, g := range groups.Sorted() {
		if g.GroupType != "consumer" && g.GroupType != "" && g.GroupType != "classic" {
			continue
		}
		if g.ProtocolType != "" && g.ProtocolType != "consumer" {
			continue
		}
		state := g.State
		if state == "" {
			state = "Unknown"
		}
		row := &group{Name: g.Group, State: state, Topics: []link{}}
		next.index.Groups = append(next.index.Groups, row)
		next.byName[g.Group], next.kinds[g.Group] = row, g.GroupType
	}
	next.index.IndexedAt = time.Now().UTC()
	// Small brokers fit in one batch. Larger ones open directly into name search.
	// A manual refresh rechecks just the current group on a large broker.
	if len(next.index.Groups) <= batchSize {
		next.inspect(ctx, "")
	} else if next.byName[focus] != nil {
		next.inspect(ctx, focus)
	}
	if err := ctx.Err(); err != nil {
		return errors.New("Bootstrap metadata received. " + explain("catalog", err))
	}
	if current, previous := next.byName[focus], l.byName[focus]; previous != nil && len(previous.Topics) > 0 && current != nil && current.Partial && len(current.Topics) == 0 {
		return errors.New("Bootstrap metadata received, but the selected group's links could not be verified. Check broker access and permissions.")
	}
	*l = next
	return nil
}

type inspection struct {
	Groups      []*group `json:"groups"`
	Checked     int      `json:"checked"`
	Warnings    []string `json:"warnings,omitempty"`
	Interrupted bool     `json:"interrupted,omitempty"`
}

// The session gate serializes calls. Keep completed batches for later requests,
// even if the caller cancels. Never count a cancelled batch as checked.
func (l *live) inspect(ctx context.Context, target string) inspection {
	result := inspection{Groups: []*group{}}
	var names []string
	if target != "" {
		if g := l.byName[target]; g != nil {
			if g.CheckedAt.IsZero() {
				names = []string{target}
			} else {
				result.Groups = append(result.Groups, g)
			}
		}
	} else {
		for _, g := range l.index.Groups {
			if g.CheckedAt.IsZero() {
				names = append(names, g.Name)
			}
			if len(names) == maxGroups {
				break
			}
		}
	}
	for batch := range slices.Chunk(names, batchSize) {
		if ctx.Err() != nil {
			result.Interrupted = true
			break
		}
		owners := l.describe(ctx, batch, l.kinds)
		if ctx.Err() != nil {
			result.Interrupted = true
			break
		}
		commits := l.admin.FetchManyOffsets(ctx, batch...)
		if ctx.Err() != nil {
			result.Interrupted = true
			break
		}
		now := time.Now().UTC()
		for _, name := range batch {
			o := owners[name]
			g := l.byName[name]
			g.CheckedAt = now
			if o.state != "" {
				g.State = o.state
			}
			incomplete := func(reason string) {
				g.Partial = true
				l.warn(reason)
			}
			if o.issue == denied {
				incomplete("Access denied for group assignments.")
			} else if o.issue != "" {
				incomplete("Some assignments are unavailable or changing.")
			}
			offsets, ok := commits[name]
			if !ok || offsets.Err != nil {
				incomplete("Some committed offsets could not be read.")
			}
			related := map[string]status{}
			for t, partitions := range offsets.Fetched {
				for _, offset := range partitions {
					if offset.Err != nil {
						incomplete("Some committed offsets could not be read.")
						continue
					}
					if offset.At >= 0 {
						related[t] = stored
						if o.issue != "" {
							related[t] = unknown
						}
					}
				}
			}
			for t := range o.members {
				related[t] = assigned
			}
			var visible []string
			for t := range related {
				if _, ok := l.positions[t]; ok {
					visible = append(visible, t)
				} else {
					incomplete("Some linked topics are hidden or missing.")
				}
			}
			slices.Sort(visible)
			for _, t := range visible {
				s := related[t]
				row := &l.index.Topics[l.positions[t]]
				row.Groups = append(row.Groups, link{name, s})
				g.Topics = append(g.Topics, link{t, s})
				l.links[pair{t, name}] = true
			}
			l.index.Checked++
			result.Groups = append(result.Groups, g)
		}
	}
	result.Checked, result.Warnings = l.index.Checked, l.index.Warnings
	return result
}

func boundary(offsets kadm.ListedOffsets, key pair, id int32, err error) reading {
	offset, ok := offsets.Lookup(key.topic, id)
	if !ok {
		return reading{Issue: problem(err)}
	}
	if offset.Err != nil || offset.Offset < 0 {
		return reading{Issue: problem(offset.Err)}
	}
	return known(offset.Offset)
}

// Ask explicitly for each partition. A missing response is partial, whereas
// Kafka's -1 with no error means there is no committed offset.
func (l *live) offsets(ctx context.Context, key pair, ids []int32) (map[int32]reading, error) {
	req := kmsg.NewPtrOffsetFetchRequest()
	g := kmsg.NewOffsetFetchRequestGroup()
	g.Group = key.group
	t := kmsg.NewOffsetFetchRequestGroupTopic()
	t.Topic = key.topic
	t.TopicID = l.topics[key.topic].ID
	t.Partitions = ids
	g.Topics = []kmsg.OffsetFetchRequestGroupTopic{t}
	req.Groups = []kmsg.OffsetFetchRequestGroup{g}
	resp, err := req.RequestWith(ctx, l.client)
	if err != nil {
		return nil, err
	}
	if err = kerr.ErrorForCode(resp.ErrorCode); err != nil {
		return nil, err
	}
	readings := make(map[int32]reading)
	for _, g := range resp.Groups {
		if g.Group != key.group {
			continue
		}
		if err = kerr.ErrorForCode(g.ErrorCode); err != nil {
			return nil, err
		}
		for _, topic := range g.Topics {
			if topic.Topic != key.topic && (t.TopicID == [16]byte{} || topic.TopicID != t.TopicID) {
				continue
			}
			for _, p := range topic.Partitions {
				r := known(p.Offset)
				if err = kerr.ErrorForCode(p.ErrorCode); err != nil {
					r = reading{Issue: problem(err)}
				} else if p.Offset == -1 {
					r = reading{Issue: noCommit}
				} else if p.Offset < 0 {
					r = reading{Issue: failed}
				}
				readings[p.Partition] = r
			}
		}
	}
	return readings, nil
}

func (l *live) snapshot(ctx context.Context, key pair) (snapshot, error) {
	var ids []int32
	for id := range l.topics[key.topic].Partitions {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	if len(ids) == 0 {
		return snapshot{}, fmt.Errorf("No visible partitions.")
	}
	o := l.describe(ctx, []string{key.group}, l.kinds)[key.group]
	commits, err := l.offsets(ctx, key, ids)
	if err != nil && problem(err) != denied {
		return snapshot{}, errors.New(explain("committed offsets", err))
	}
	starts, se := l.admin.ListStartOffsets(ctx, key.topic)
	ends, ee := l.admin.ListEndOffsets(ctx, key.topic)
	for _, e := range []error{ctx.Err(), se, ee} {
		if e != nil && (ctx.Err() != nil || (len(starts) == 0 || len(ends) == 0) && problem(e) != denied) {
			return snapshot{}, errors.New(explain("log boundaries", e))
		}
	}
	rows := make([]partition, 0, len(ids))
	for _, id := range ids {
		a := assignment{Member: o.members[key.topic][id]}
		if a.Member == "" {
			a.Issue = o.issue
		}
		c, ok := commits[id]
		if !ok {
			c = reading{Issue: problem(err)}
		}
		r := partition{ID: int(id), Assignment: a, Committed: c, Start: boundary(starts, key, id, se), End: boundary(ends, key, id, ee)}
		r.Lag = lag(r.Start, r.End, r.Committed)
		rows = append(rows, r)
	}
	return snapshot{MeasuredAt: time.Now().UTC(), Rows: rows, Status: relationship(rows)}, nil
}
