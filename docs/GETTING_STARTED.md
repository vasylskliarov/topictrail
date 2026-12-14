# First run

TopicTrail is a local, read-only Kafka explorer by [Vasyl Skliarov](https://github.com/vasylskliarov). This build is for evaluation on disposable test data. It has no installer, external web assets, account, or browser extension.

[Download v0.1.0](https://github.com/vasylskliarov/topictrail/releases/tag/v0.1.0) and [verify the ZIP for your platform](INSTALL.md).

## Start with synthetic data

1. Extract the verified ZIP to a folder where you have permission to run programs. In that folder, run `.\topictrail.exe --demo` in Windows PowerShell or `./topictrail --demo` on macOS or Linux. If you prefer a [source build](../README.md#build-from-source), run `./bin/topictrail --demo` from the project root after building.
2. Keep the terminal open. TopicTrail prints a loopback address on `127.0.0.1` and tries to open your browser. To open the URL yourself, add `--no-browser` to the command.
3. Press `/`, type `orders.created` and press Enter. Pick **billing-service**. On partition 3, 126,840 minus 118,420 gives **8,420 offsets** of lag. On partition 7 a member holds the partition, but no commit is available.
4. Select **warehouse-sync** for stored offsets or **audit-export** for incomplete visibility. The link next to **Partition lag** switches to the group view. Select the topic link to return. Column headings sort the table. Missing values stay last.
5. Use **Disconnect** to clear the active session or press Ctrl+C to stop the executable. Closing the browser tab alone leaves the local process and session running.

[Watch the 13-second demo](topictrail.webm)

## Try a disposable Kafka broker

For maintainers on macOS or Linux with JDK 21, Python 3.9+, curl and tar, the following command starts a single temporary Kafka 4.2.2 broker. The first run downloads and checks the pinned Apache archive. All listeners bind to loopback. Use only on an isolated development machine. The fixture permits anonymous local administration for test setup.

```sh
make fixture
```

Wait for **Disposable broker ready** and copy the printed `127.0.0.1:PORT` address. In a second terminal, start the extracted executable with `--no-browser` and omit `--demo`. If you [built from source](../README.md#build-from-source), run this command from the project root instead.

```sh
./bin/topictrail --no-browser
```

1. Open the HTTP URL from the second terminal. Paste the **broker** address from the first terminal into **Bootstrap brokers**. Keep **Local test broker · no TLS** and select **Connect**.
2. Search for `orders.test` and select **billing-test**. Compare the table with the Kafka CLI output in the first terminal. Partition 0 has commit 2, end 9 and lag 7. Partition 1 shows **No commit**. Under **warehouse-test**, partition 0 has a real commit of zero. Check `empty.test` for a topic without a known group.
3. **Refresh** rebuilds the visible catalog and measures the selected pair. For a stale-data check, stop the fixture by pressing Enter in its terminal while a table is visible, then refresh. Check the warning and original time. Disconnect and stop TopicTrail.

The fixture creates data, group memberships, commits and test ACLs on the temporary broker only. None of that code is in the executable. Run `make integration` for automated tests, including the authenticated listeners. Never put production addresses or credentials in the test harness.

![Live Kafka example with one missing commit](live.png)

## Connection choices

Choose the mode corresponding to the test listener. Plaintext accepts only loopback addresses, including advertised brokers. Use comma-separated bootstrap addresses in host:port form, with brackets around IPv6 addresses. Local plaintext maps localhost to 127.0.0.1.

| Mode | What to enter |
| --- | --- |
| TLS | A certificate-matching broker hostname and port. System roots are used by default. |
| SASL/PLAIN over TLS | TLS settings, username and password. |
| SASL/SCRAM-SHA-256 or SHA-512 over TLS | TLS settings, username and password for that mechanism. |

For a test CA, expand **Custom CA certificate** and paste its public PEM bundle. This replaces system roots for the session. Never paste private keys. Hostname verification remains on. Kerberos, OAuth and mutual TLS are unsupported.

The server accepts only the printed loopback host and checks origins. Session changes use same-origin JSON POST requests with a session token. Credentials stay in process memory while connected. TopicTrail writes no credentials to browser storage, URLs or logs. The process owns one connection shared across its tabs. Use a trusted local machine and **Disconnect** when finished.

## Read the snapshot

| Display | Interpretation |
| --- | --- |
| Assigned now | A current assignment to a visible member exists. This alone cannot prove processing. |
| Stored offset only | A stored position is visible and no current assignment was found in the available, stable or empty group description. |
| Unknown | Membership or observations are incomplete. Some commits may still be visible. |
| Active assignment | Kafka member ID. Hover or focus a truncated ID to expand it. Unassigned and Unknown are distinct. |
| Committed offset | The saved position for this group and partition, including a possible zero. |
| Log end | The boundary at the end of the partition log. Hover over lag for the retained range. |
| Lag | Log end minus committed offset when the commit is within the retained range. A distance in offsets cannot establish message count, rate or trend. |
| No commit | Kafka explicitly reported a missing commit. |
| Partial data / Access denied / Read error | An expected reading was absent, forbidden, or failed. Unknowns never contribute a zero. |
| Out of range | The position precedes the retained start or exceeds the end. |
| Stale | A refresh failed. The previous reading and its timestamp remain visible for the same selection. |

Only the selected pair requests detailed log boundaries. Internal topics, Kafka Connect, share and streams group protocols are excluded. The Unknown filter includes missing assignments or unavailable lag.

## Find a group in a large catalog

1. Search **Topics** or **Consumer groups** with any part of a name. Search ignores case. Names are listed A–Z. The counter shows the number on this page and how many match. Page through 40 names at a time. Press Escape or use the × button to clear the query. **Reset** clears both search and group state.
2. To find a specific group, open **Consumer groups**, type its name and press Enter. This checks just that group if it has not been checked yet. **All states** filters Kafka's reported group state. An empty group can still have stored offsets.
3. To investigate a topic, read **visible / checked** above its details. For more than 25 groups, discovery fetches names first. **Check next 250** inspects up to 250 unchecked groups in name order across the catalog. It adds links in both directions. **Cancel scan** keeps completed batches. Repeating the action resumes at unchecked names.
4. **All relationships** filters the known links for the selected topic by evidence. It leaves the open partition table in place until you choose a different group. Use the linked name next to **Partition lag** to switch views without losing the pair. **All** resets the partition filter. Unknown lag stays last in either sort direction.

Kafka's ListGroups operation lists accessible groups without a name filter. Typing and changing filters run locally. **Checked** counts completed inspection attempts, including those with limited access. **Partial** means unchecked groups or missing evidence remain. A dash indicates an unknown count and `+` marks a lower bound. Even a complete scan covers only what the broker exposed. A topic with no confirmed links can still have readers.

TopicTrail caches checks in the running process until **Refresh** or **Disconnect**. The catalog time records discovery. The selected group and partition snapshot have their own UTC times. The requests are separate and may reflect different moments. **Refresh** replaces the catalog and checks the selected group, or all visible groups if there are at most 25. A failed refresh keeps the previous snapshot marked stale. No automatic polling or history is provided.

## Kafka on OpenShift

**Documentation only.** The client has been tested on a disposable Kafka broker. It has not been tested against OpenShift, Strimzi or Red Hat AMQ Streams.

For a Kafka test environment with an approved external Route listener, use the **Kafka bootstrap DNS name and port** supplied by the administrator. An example format is `kafka-bootstrap.example.invalid:443`. Enter it without an HTTPS prefix. With TLS passthrough the router uses the SNI hostname. Keep DNS names that match the certificates. The OpenShift console address and access token do not authenticate a Kafka client.

- The computer running TopicTrail must resolve and reach each required advertised broker endpoint. Bootstrap supplies broker metadata. A single port-forward to bootstrap cannot carry new connections to all the broker endpoints. If metadata succeeds and group discovery fails, check the advertised routes, network access and Kafka permissions with the administrator.
- Use server-verified TLS or the listener's approved SASL/PLAIN, SCRAM-SHA-256 or SCRAM-SHA-512 mechanism over TLS. These modes were verified locally with a test CA. For an approved private or corporate CA, paste the public PEM trust bundle in **Custom CA certificate**. Keep certificate and hostname checks enabled. Client certificates (mTLS), OAuth and Kerberos are unsupported.
- Use approved Kafka credentials with the scoped Describe permissions for topic metadata, groups and offsets listed below. The viewer does not need to read records or join a group.
- For an internal-only listener, use an environment already authorized inside that network or ask the Kafka administrator for an approved listener.

See [Red Hat's OpenShift client access guide, especially §15.6](https://docs.redhat.com/en/documentation/red_hat_streams_for_apache_kafka/3.0/html/deploying_and_managing_streams_for_apache_kafka_on_openshift/deploy-client-access-str) for Route behavior and [Apache Kafka Admin configuration](https://kafka.apache.org/44/configuration/admin-configs/) for bootstrap discovery.

## Permissions and troubleshooting

Consult the [Apache Kafka operation and permission table](https://kafka.apache.org/42/security/authorization-and-acls/). Check the effective permissions on the specific test resources.

| Read operation | Kafka permission |
| --- | --- |
| Metadata, ListOffsets | Describe on the topic |
| ListGroups | Describe on the visible groups. Cluster-level Describe can expose the full list and is unnecessary for the restricted example. |
| FindCoordinator, DescribeGroups, ConsumerGroupDescribe | Describe on the group |
| OffsetFetch | Describe on both the group and topic |

- **No resources or partial catalog** — Check topic and group names, group protocol, ACLs and broker version. An empty list does not rule out readers.
- **Broker unavailable** — Check the host, DNS, port and every address in the test broker’s advertised listeners. A reachable bootstrap address alone is insufficient.
- **TLS or authentication error** — Check certificate expiry, SAN, CA bundle, listener type, SASL mechanism and credentials. Keep certificate checks enabled.
- **Local server unavailable** — Check the terminal for a bind error. Use the exact URL from the current run. A restart chooses a different port.
- **Wrong architecture or policy block** — Check the archive target. Ask IT to review the version, source and SHA-256. Do not disable endpoint protection. These builds lack a publisher signature or notarization.

See the [release checklist](RELEASE.md) for remaining verification.
