# TopicTrail 0.1.0

Prepared for review by [Vasyl Skliarov](https://github.com/vasylskliarov) · [Development contact](mailto:skliarov.dev@gmail.com) · [Apache-2.0](../LICENSE)

Version 0.1.0 is under review. No binaries have been published for this version. Use the [first-run guide](GETTING_STARTED.md) with the local files. The design requires no installer or administrator privileges where the organization permits execution. Platform acceptance is still open.

## Evidence by version

[GitHub Actions run 49243366630](https://github.com/vasylskliarov/topictrail/actions/runs/49243366630) passed all six jobs for the release candidate in [PR #1](https://github.com/vasylskliarov/topictrail/pull/1) at `557b5f5`. The native jobs launched the packaged demo on Windows Server 2025 x64, macOS 15 ARM64 and Intel, and Ubuntu 24.04 ARM64 and x64. The Windows runner used its normal account.

The new 0.1.0 ZIPs have different bytes and checksums. Local verification covered all archive names and hashes and the extracted Apple silicon demo in Chrome. Repeat hosted CI on the final revision before distributing it. The Kafka, scale and desktop observations below describe the earlier candidate. No production workloads or OpenShift deployments were tested.

## Local platform checks during candidate preparation

| Archive target | Executed checks | Pending |
| --- | --- | --- |
| Windows x64 | ZIP, build metadata, embedded `asInvoker` manifest and digest inspected | Actual Windows 11 Standard User launch, browser and shutdown |
| macOS Apple silicon | Extracted file on a macOS 27.3 development Mac, native Chrome demo and disposable Kafka tests, denied loopback bind | Clean Mac with a standard account and normal download controls |
| macOS Intel | Extracted Intel file under Rosetta on the same Mac, Chrome demo and shutdown | Clean Intel Mac |
| Linux ARM64 | Extracted file in an isolated Linux container running as UID 65534 | Clean native desktop and browser |
| Linux x64 | Same container check with x64 translation on an ARM64 host | Native x64 desktop and browser |

Chrome checks launch from an empty working directory with an empty PATH and `--no-browser`, open the printed address, inspect the embedded UI, send an interrupt and verify a clean exit and an empty directory. Automatic opening was also observed in the system Chrome browser on the development Mac during RC preparation. Linux containers check the HTTP assets, catalog, partition response and interrupt handling on a read-only filesystem with no external network. No clean desktop OS has passed acceptance yet.

## Kafka and read-only evidence

The isolated broker was Apache Kafka 4.2.2 with a single KRaft node. A separate Java fixture created synthetic topics, memberships, commits and ACLs. The viewer's browser table matched the official `kafka-consumer-groups.sh --describe --all-groups` output, including member IDs. The same CLI command and its `--members --verbose` variant returned identical rows before and after the viewer ran.

| Topic | Group | Partition | Assignment | Commit | Log end | Lag |
| --- | --- | ---: | --- | ---: | ---: | ---: |
| orders.test | billing-test | 0 | Classic member | 2 | 9 | 7 |
| orders.test | billing-test | 1 | Classic member | No commit | 4 | Unknown |
| orders.test | warehouse-test | 0 | Unassigned | 0 | 9 | 9 |
| orders.test | warehouse-test | 1 | Unassigned | 4 | 4 | 0 |
| stock.test | stock-reader | 0 | Consumer protocol member | 2 | 4 | 2 |

The client-specific broker request log contained API versions, metadata, group listing, coordinator discovery, classic and consumer descriptions, offset fetch and list offsets. No payload fetch, join, offset commit or mutation appeared. The viewer has no code for provisioning the broker.

- Successful modes included loopback plaintext, verified TLS, SASL/PLAIN over TLS and both SCRAM-SHA-256 and SCRAM-SHA-512 over TLS. The TLS tests used a temporary trust anchor and IP SAN.
- An unreachable address, untrusted certificate, wrong hostname and invalid PLAIN and SCRAM-SHA-256 passwords produced errors. A restricted user saw one topic and group. A user without grants saw no visible resources. A separate topic had no known link.
- Stopping the broker and refreshing retained the last rows and UTC time with a stale warning. Browser tests also simulated a partition timeout and recovery. OpenShift, multiple brokers, other Kafka versions and organizational access controls remain unverified.

[Connect](connect.png) · [Live fixture](live.png) · [Limited access](limited.png) · [Stale snapshot](stale.png) · [Offline recording](topictrail.webm)

## Catalog scale

Run `make scale` to exercise the real HTTP handler and UI with a synthetic admin implementation. This test constructs 5,000 topics and 20,000 groups in memory. It uses Chrome on the development Mac. The following values are individual local observations, with no real broker latency or production performance guarantee.

| Browser viewport | Build synthetic catalog | Navigation to first 40 DOM entries | First group query input event to next animation frame |
| --- | ---: | ---: | ---: |
| 1280 × 720 | 15.5 ms | 60.2 ms | 2.0 ms |
| 390 × 844 | 16.6 ms | 59.8 ms | 1.9 ms |

The test finds the last group via a mixed-case substring, checks group state, all three relationship filters, empty results, clearing, keyboard navigation, a round trip through the selected pair, long names, missing commits, limited access, cancellation and page width. It measures the first frame callback after the query, excluding physical keyboard latency. The DOM is paged to 40 catalog entries, three link cards and 50 partition rows. Browser requests are counted to ensure typing, filtering, sorting and paging remain local.

The fake admin test records one ListTopics and one ListGroups call for initial discovery, with no descriptions or offset reads. Looking up the last group takes one description and one offset batch. Repeating the inspection uses the cached link. A scan checks at most 250 additional groups, in ten batches of 25. The single-protocol fixture uses ten description and ten offset calls for that scan. Mixed protocols may require two description calls per batch. These are client method counts. The number of network requests depends on broker distribution, sharding and retries. A separate selected partition read checks the current assignment, commits and log boundaries again.

A 10-second server deadline, serialized requests and a revision plus checked count bound concurrent checks. Cancelled batches stay unchecked. Completed batches remain available. Partial rights can yield a checked group with unknown assignment. Refresh invalidates previous relationship checks on success. The initial name list and the local cache still require memory proportional to the visible catalog and inspected links.

[Desktop](scale-1280.png) · [Narrow screen](scale-390.png) · [Partial desktop](scale-partial-1280.png) · [Partial narrow screen](scale-partial-390.png)

## Build and verify without publishing

Use the [development prerequisites](../README.md#build-from-source). Run from a Unix checkout with the pinned Go toolchain. On macOS, select a locally installed JDK 21 with `export JAVA_HOME=$(/usr/libexec/java_home -v 21)`.

```sh
make check
make scale
make verify-package
cd bin/0.1.0
shasum -a 256 -c SHA256SUMS
```

On Linux use `sha256sum -c SHA256SUMS`. For the optional container tests run `make smoke-linux DOCKER_SOCKET="$HOME/.docker/run/docker.sock"` from the project root with a local Docker socket and both CPU targets available. This imports temporary images containing only the extracted executable and a small HTTP test probe. Each test removes its container and image. Docker and Java are test dependencies only.

Each ZIP contains a single executable with the UI, license and [third-party notices](../THIRD_PARTY_NOTICES.txt) embedded. Use `--version` and `--licenses` to inspect it. The build disables CGO and VCS stamping, trims paths, clears the build ID and normalizes ZIP metadata. Two local builds produced matching SHA-256 lists. Cross-host reproducibility remains unverified. The Windows PE resource tree contains the expected application manifest (RT_MANIFEST, ID 1) and its static import table listed only kernel32.dll. Windows has no publisher signature. macOS has no Developer ID signature or notarization. A checksum verifies integrity against a trusted reference and does not establish authorship on its own.

The [CI workflow](../.github/workflows/check.yml) builds on Ubuntu and passes the verified ZIPs through a one-day workflow artifact to Windows Server x64, both macOS CPUs and both Linux CPUs. Each native job checks SHA-256 and version, starts the matching executable, requests embedded UI files and checks the demo through loopback HTTP. All except Linux ARM64 also run Chrome. Windows runner process termination is test cleanup only. A hosted Windows job cannot establish Windows 11 Standard User, UAC, double-click or endpoint policy behavior. The workflow has read-only repository permissions and no release or deployment job. The run linked above covers the previous candidate only.

For a local repeat on a matching computer use `python3 scripts/smoke.py bin/0.1.0`. Add `--browser` with the Node test dependencies and Chrome installed. Use `make source` for a checksummed source ZIP containing the application, tests, project documentation, licenses and workflow. The build excludes generated JS, local caches, binaries, the separate website and launch drafts.

## Optional Windows Server check

In **TopicTrail checks → Run workflow**, choose the reviewed revision and enable **standard_user**. The extra job is disabled on pushes, pull requests and ordinary manual runs. It requires a disposable GitHub-hosted Windows machine. Do not run its account setup script on a workstation.

The runner creates a temporary local Users account with a random password held in memory. No repository secrets, administrator membership for the test account, policy changes or elevation prompts are requested. The probe verifies the expected SID, rejects administrator membership and checks that both the probe and the application have a non-elevated token with no linked token. It checks SHA-256, extracts the ZIP, runs the demo and verifies the embedded UI and partition results over loopback. The account is removed on exit. Setup or identity failures fail the optional job.

This additional job has not run yet. Even a pass covers a server process with manual URL access only. Windows 11 desktop, SmartScreen, UAC, browser launch and interactive shutdown remain separate checks.

## Clean-machine acceptance

Start with a fresh Windows 11 x64 VM, Standard User and existing browser. Use an approved user directory without a prior extraction. Obtain the ZIP and a trusted copy of SHA256SUMS through an approved channel. In PowerShell, from the folder containing both files, run

```powershell
$zip = "topictrail-0.1.0-windows-amd64.zip"
$line = Get-Content .\SHA256SUMS | Where-Object { $_.EndsWith("  $zip") }
if (@($line).Count -ne 1) { throw "Missing or ambiguous checksum" }
$expected = ($line -split '\s+')[0]
if ((Get-FileHash -Algorithm SHA256 $zip).Hash -ne $expected) { throw "Checksum mismatch" }
Expand-Archive -LiteralPath $zip -DestinationPath .\TopicTrail
Set-Location .\TopicTrail
.\topictrail.exe --version
```

1. With external networking disconnected, double-click the extracted executable. Confirm no UAC prompt, a printed loopback URL and automatic browser opening. Select **Try demo** and follow the [offline walkthrough](GETTING_STARTED.md#start-with-synthetic-data).
2. Stop with Ctrl+C. Confirm that reloading the old URL fails. Run `.\topictrail.exe --demo --no-browser`, open the new URL manually and repeat the search. Stop again. Verify no process remains. Repeat with `.\topictrail.exe --demo` and verify browser launch.
3. In a separate approved environment where loopback binding is denied, verify the terminal reports a local port error and the process exits without opening the browser. A browser policy denying the URL is a different failure. Record the policy message without changing it.
4. Repeat the same checks on each clean desktop target under an unprivileged user. On Unix extract the matching ZIP and use `./topictrail`, `./topictrail --demo` and `./topictrail --demo --no-browser`. Record the OS build, CPU, browser, archive digest, outcome and any blocking policy.
5. If SmartScreen, App Control, AppLocker or Gatekeeper blocks execution, stop and give IT the version, source and SHA-256. Keep protections enabled. Any signing or notarization requires approved credentials. Recompute checksums after signing and repeat acceptance on the final bytes.

Before a public release, review dependency notices and the project-generated UI captures, run CI, verify the final ZIPs on their target systems and obtain explicit owner approval.
