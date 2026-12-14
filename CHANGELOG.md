# Changelog

## [0.1.0](https://github.com/vasylskliarov/topictrail/releases/tag/v0.1.0) · 2026-12-14

- Added a local connection screen, an offline demo and an embedded topic and consumer group explorer.
- Added read-only Kafka metadata, group descriptions, committed offsets and partition lag with separate catalog and detail timestamps.
- Separated name discovery from relationship checks. Added group lookup on demand, cancellable batches, coverage, local filters and paged results.
- Added verified TLS and SASL/PLAIN or SCRAM over TLS, a session disconnect action and stale data warnings.
- Added a disposable Kafka 4.2.2 integration check, browser tests and single-executable ZIP packaging with SHA-256 checksums.
- Added native archive checks for Windows x64, macOS on Apple silicon and Intel, and Linux ARM64 and x64. An optional Windows Server check can verify a temporary non-admin user and the application token. It was skipped for this release.

Maintained by [Vasyl Skliarov](https://github.com/vasylskliarov).
