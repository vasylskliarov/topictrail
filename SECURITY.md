# Security

Report suspected vulnerabilities privately to [Vasyl Skliarov](mailto:skliarov.dev@gmail.com) with the affected version, OS, potential impact and a minimal reproduction on synthetic data. Omit credentials, private certificates, proprietary data and identifying logs. Avoid public issue reports until a disclosure plan is agreed. This project is evaluating its first release candidate and has no long-term support branch.

TopicTrail listens on IPv4 loopback. The local server checks Host, Origin and browser fetch metadata. Connection changes additionally require a session token. The token protects browser actions from unrelated sites. Any process with access to the local HTTP server could retrieve a session. Use a trusted computer. All tabs of one process share its connection. Disconnect when finished and stop the process with Ctrl+C. Do not expose the HTTP server via forwarding or a reverse proxy.

Plaintext is restricted to local test brokers. For TLS, verify the hostname and chain using the system trust store or the supplied public CA bundle. Credentials are held in memory for the session. The application does not persist settings or credentials. Use only approved test credentials and endpoints. See [connection and access limits](docs/GETTING_STARTED.md#connection-choices).
