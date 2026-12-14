# Contributing to TopicTrail

Use an isolated development machine, synthetic data and a disposable broker. Keep fixtures separate from the executable. The viewer must never fetch payloads, join groups, commit offsets or change broker state. Preserve TLS verification and the loopback-only web interface.

## Local checks

Install the [development prerequisites](README.md#build-from-source) in your own development environment. The Makefile compiles TypeScript before Go embeds it. From the project root run

```sh
make build
make check
make scale
make verify-package
```

The last command runs a temporary Kafka 4.2.2 broker, creates synthetic resources using a separate test harness and compares the extracted application's results with the official CLI. See [verification details](docs/RELEASE.md). For a change to the browser flow, include screenshots at 1280 × 720 and 390 × 844. Check keyboard navigation and keep unknown, missing, zero and stale observations distinct.

Keep changes focused. Add regression tests, document constraints and list any checks that did not run. Exclude local caches, compiled assets, test data, drafts and credentials. The site is reviewed separately. Review [third-party notices](THIRD_PARTY_NOTICES.txt) when adding dependencies. Contributions are accepted under the project's [Apache-2.0 license](LICENSE). Preserve existing attribution.

[Support](SUPPORT.md) · [Security reports](SECURITY.md) · [Vasyl Skliarov](https://github.com/vasylskliarov)
