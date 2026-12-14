import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { once } from "node:events";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

export async function demo(run) {
  const url = process.env.TT_DEMO_URL;
  if (url) {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    return withBrowser(run, url);
  }
  return launch(run, ["--demo"]);
}

export async function launch(run, flags = []) {
  const cache = resolve(".cache");
  await mkdir(cache, { recursive: true });
  const cwd = await mkdtemp(resolve(cache, "empty-"));
  const proc = spawn(resolve(process.env.TT_BINARY || "bin/topictrail"), [...flags, "--no-browser"], {
    cwd, stdio: ["ignore", "pipe", "inherit"], env: { PATH: "" }
  });
  const finished = once(proc, "exit");
  try {
    const url = await Promise.race([
      once(proc.stdout, "data").then(([line]) => line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]),
      finished.then(() => undefined),
    ]);
    assert.ok(url, "binary did not report a loopback URL");
    await withBrowser(run, url);
  } finally {
    if (proc.exitCode === null) proc.kill("SIGINT");
    const [exitCode] = await finished;
    assert.equal(exitCode, 0, "expected clean shutdown on interrupt");
    assert.deepEqual(await readdir(cwd), [], "demo wrote to the empty working directory");
  }
}

async function withBrowser(run, url) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-background-networking", "--no-first-run"]
  });
  try {
    await run(browser, url);
  } finally {
    await browser.close();
  }
}
