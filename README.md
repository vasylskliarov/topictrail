# TopicTrail

Created by [**Vasyl Skliarov**](https://github.com/vasylskliarov) · [LinkedIn](https://www.linkedin.com/in/skliarov/) · [X](https://x.com/VasylSkliarov) · [Dev email](mailto:skliarov.dev@gmail.com)

Find which Kafka consumer groups are linked to a topic, distinguish active assignments from historical commits, and inspect partition lag. TopicTrail serves a local browser interface from one Go executable. It reads metadata and offsets without joining groups, fetching message payloads or changing the cluster.

[Download v0.1.0](https://github.com/vasylskliarov/topictrail/releases/tag/v0.1.0) or [try the synthetic demo](https://vasylskliarov.github.io/topictrail/#demo). See [verification and platform limits](docs/RELEASE.md#platform-checks).

## Run without developer tools

[Choose your ZIP and verify its SHA-256](docs/INSTALL.md) before extracting the single executable. The executables have no publisher signature. The macOS builds are not notarized.

## Try it offline

From the extracted folder run `.\topictrail.exe --demo` in Windows PowerShell or `./topictrail --demo` on macOS or Linux. If the browser does not open, use the printed loopback URL. Keep the terminal open and press Ctrl+C to stop.

Search for `orders.created` and pick **billing-service**. Partition 3 has a lag of **8,420 offsets**. Partition 7 has an assignment but no commit. Switch to **warehouse-sync** for historical commits or **audit-export** for unknown membership. Select the linked name next to **Partition lag** to navigate in reverse.

![TopicTrail showing three group states and eight partitions](docs/topictrail.png)

[Watch the recording](docs/topictrail.webm) · [First run, test broker and troubleshooting](docs/GETTING_STARTED.md) · [Changelog](CHANGELOG.md)

## Connect to a test broker

Start the executable without `--demo`, enter bootstrap brokers and select the matching listener security mode. The local plaintext mode is restricted to loopback. The [walkthrough](docs/GETTING_STARTED.md#try-a-disposable-kafka-broker) includes a reproducible broker fixture, tested TLS/SASL options, required permissions and a field guide.

For large catalogs, search all visible names locally. Choose a group to inspect it directly, or use **Check next 250** to extend the topic links. The counter shows how many visible groups have been checked. See [large catalog navigation](docs/GETTING_STARTED.md#find-a-group-in-a-large-catalog) and [OpenShift listener notes](docs/GETTING_STARTED.md#kafka-on-openshift).

Production deployments and OpenShift have not been tested. The viewer shows only visible relationships. Assignment alone cannot confirm message processing. Lag is a distance in offsets. Missing data stays separate from zero.

## Build from source

Use Go 1.26.12, Node.js 22 with npm, and Make on a Unix development host. The first build fetches dependencies locally. TypeScript compilation precedes Go embedding. The resulting executable needs a browser and no development tools.

```sh
make build
./bin/topictrail --demo --no-browser
```

| Command | Purpose |
| --- | --- |
| `make check` | Check gofmt, go vet, unit tests, race detection, UI logic and Chrome demo E2E |
| `make scale` | Test 5,000 topics and 20,000 groups in Chrome with a synthetic Kafka admin implementation |
| `make fixture` | Start a disposable local Kafka broker, print CLI observations and wait for Enter |
| `make integration` | Compare browser and Kafka CLI readings, inspect broker requests and test failures |
| `make package` | Write five ZIPs and SHA256SUMS under bin/0.1.0/ |
| `make verify-package` | Inspect all archives and run the native archive through demo and integration tests |
| `make capture` | Regenerate the demo screenshot and video with project-local Playwright FFmpeg |

The browser checks use installed Chrome. Race detection needs a C toolchain. Packaging uses Python 3.9+. Kafka tests also require JDK 21, curl and tar. The [release checklist](docs/RELEASE.md) describes how to verify the build without publishing.

[Support](SUPPORT.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

[Apache-2.0](LICENSE) · [Dependency notices](THIRD_PARTY_NOTICES.txt) · [Project brief](CODEX_TASK.md)
