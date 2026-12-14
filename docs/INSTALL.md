# Run TopicTrail from a ZIP

You need a browser and permission to run a local program. The web UI is inside the executable. No installer, Go, Node.js, Java, Docker or browser extension is needed to try it.

**0.1.0 is under review.** There is no public download yet. For local review use the ZIP and `SHA256SUMS` supplied together in `bin/0.1.0/`. After publication, choose the ZIP for your platform and its checksum list from the same version on the [TopicTrail releases page](https://github.com/vasylskliarov/topictrail/releases). Do not use the source code ZIP as the executable.

## Pick your file

| Computer | ZIP for 0.1.0 |
| --- | --- |
| Windows x64 | `topictrail-0.1.0-windows-amd64.zip` |
| Mac with an Apple chip | `topictrail-0.1.0-darwin-arm64.zip` |
| Mac with an Intel processor | `topictrail-0.1.0-darwin-amd64.zip` |
| Linux, x86_64 | `topictrail-0.1.0-linux-amd64.zip` |
| Linux, aarch64 | `topictrail-0.1.0-linux-arm64.zip` |

All five targets ran in [hosted CI for the previous release candidate](https://github.com/vasylskliarov/topictrail/actions/runs/49243366630). That Windows check used Windows Server. Windows 11 desktop launch, Standard User permissions, UAC prompts and endpoint policies still require separate verification.

Check **System → About** on Windows, **About This Mac** on macOS or `uname -m` on Linux. See the [verification record](RELEASE.md) before relying on a platform.

## Verify and open

Use an approved user folder. Compare the full SHA-256 of the **ZIP** against its line in a trusted `SHA256SUMS`. Stop if the name or hash differs. A hash checks the bytes against that reference. This build lacks publisher signing and macOS notarization. If execution is blocked, keep protections enabled and send the version, source and hash to IT.

### Windows x64

In File Explorer open the folder containing the ZIP. Choose **Open in Terminal** and run in PowerShell.

```powershell
Get-FileHash -Algorithm SHA256 .\topictrail-0.1.0-windows-amd64.zip
```

After verifying the hash, choose **Extract All** and open the extracted folder. Double-click **topictrail.exe** and choose **Try demo**. For a manual browser launch, open PowerShell in that extracted folder and run

```powershell
.\topictrail.exe --demo --no-browser
```

The packaged Windows executable requests the current user's privileges. Standard User acceptance on Windows 11 is still pending.

### macOS

In Terminal, change to the ZIP folder. For Apple silicon use

```sh
shasum -a 256 topictrail-0.1.0-darwin-arm64.zip
```

For an Intel Mac replace `arm64` with `amd64`. After checking the hash, extract into a new folder with Archive Utility. In Terminal, change to the folder containing `topictrail` and run `./topictrail --demo`.

### Linux

In the ZIP folder, for x86_64 use

```sh
sha256sum topictrail-0.1.0-linux-amd64.zip
```

For aarch64 replace `amd64` with `arm64`. After checking the hash, extract into an approved folder with your archive manager. In a terminal there, run `./topictrail --demo`. If the desktop has no default URL handler, use the printed URL.

## Your first minute

1. Keep the terminal open. The address starts with `http://127.0.0.1:` followed by a different port on each run. Open the exact printed URL in a browser on the same computer if needed.
2. Press **/** and type `orders.created`. Press **Enter**. Select **billing-service** and look for partition 3 with a lag of **8,420 offsets**. Partition 7 has an assignment and no commit.
3. Switch to **warehouse-sync** and **audit-export** to see stored and unknown relationships. Use the name beside **Partition lag** to open the other side of the relationship.
4. **Disconnect** closes the session. **Ctrl+C** in the terminal stops the program. Closing a tab alone leaves the process running.

For an approved disposable broker, launch without `--demo` or choose **Disconnect** and use the [connection guide](GETTING_STARTED.md#connection-choices). Only enter Kafka credentials in the running local application. The website's example runs entirely on synthetic data.

[Help](../SUPPORT.md) · [Security](../SECURITY.md) · [Vasyl Skliarov](https://github.com/vasylskliarov)
