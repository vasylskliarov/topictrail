import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { demo } from "./launch.mjs";

const capture = process.argv.includes("--capture");
const viewport = { width: 1280, height: 720 };
const pause = async (ms = 1100) => { if (capture) await delay(ms); };

await demo(async (browser, url) => {
  const errors = [];
  const requests = [];
  async function open(record = false) {
    const page = await browser.newPage({
      viewport,
      recordVideo: record ? { dir: ".cache/video", size: viewport } : undefined,
    });
    page.setDefaultTimeout(7000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const target = new URL(route.request().url());
      if (target.origin !== url) {
        errors.push("External request: " + target.origin);
        return route.abort();
      }
      requests.push(target.pathname);
      return route.continue();
    });
    await page.goto(url);
    await page.locator("tbody tr").first().waitFor();
    return page;
  }
  const page = await open(capture);
  const button = name => page.getByRole("button", {name, exact: true});
  const select = async (name, expected) => {
    await page.locator(".card").filter({hasText:name}).click();
    await page.getByRole("table", {name: new RegExp(expected)}).waitFor();
  };
  const rows = page.locator("tbody tr");
  const cells = row => row.locator("td").allTextContents();
  const first = () => cells(rows.first());
  const filter = name => page.locator(".filters").getByRole("button", {name}).click();
  await page.locator(".entry").filter({hasText:"cart.updated"}).click();
  await page.getByRole("table", {name:/cart.updated/}).waitFor();
  await pause(750);

  const beforeSearch = requests.length;
  await page.keyboard.press("/");
  const search = page.getByRole("textbox", {name:"Search topics"});
  assert.ok(await search.evaluate(input => document.activeElement === input));
  await search.pressSequentially("orders", {delay: capture ? 125 : 0});
  assert.equal(await page.locator(".entry").count(), 3);
  assert.equal(requests.length, beforeSearch, "typing must not request more data");
  await pause(600);
  await page.locator(".entry").filter({hasText:"orders.created"}).click();
  await page.getByRole("table", {name:/orders.created and billing-service/}).waitFor();
  assert.equal(await rows.count(), 8);
  assert.deepEqual(await page.locator(".card .badge").allTextContents(),
    ["Assigned now", "Stored offset only", "Unknown"]);
  assert.deepEqual(await first(), ["3", "billing-01", "118,420", "126,840", "8,420"]);
  assert.equal((await cells(rows.last()))[4], "No commit");
  assert.equal(await page.locator("progress").count(), 7);
  await pause(1350);
  await button("Clear search").click();
  await page.locator("h1").click();
  assert.ok(await page.locator(".note").evaluate(n => n.getBoundingClientRect().bottom <= innerHeight));
  assert.ok(await page.locator(".grid").evaluate(n => n.scrollWidth <= n.clientWidth));
  if (capture) {
    await mkdir("docs", {recursive:true});
    await page.screenshot({path:"docs/topictrail.png"});
  }
  await filter(/^With lag/);
  assert.equal(await rows.count(), 5);
  await pause();
  await filter(/^Unknown/);
  assert.deepEqual(await first(), ["7", "billing-02", "No commit", "123,965", "No commit"]);
  await pause();

  await select("warehouse-sync", "warehouse-sync");
  assert.equal(await page.getByText("Unassigned", {exact:true}).count(), 8);
  assert.deepEqual(await cells(rows.last()), ["1", "Unassigned", "0", "125,604", "Out of range"]);
  await pause(1550);
  await select("audit-export", "audit-export");
  assert.match(await page.getByRole("status").innerText(), /Access denied/);
  assert.deepEqual(await first(), ["0", "Unknown", "124,725", "124,820", "95"]);
  assert.equal((await cells(rows.nth(3)))[4], "Partial data");
  assert.equal((await cells(rows.nth(4)))[4], "Read error");
  assert.ok(await page.locator(".note").evaluate(n => n.getBoundingClientRect().bottom <= innerHeight));
  await pause(1650);
  await select("billing-service", "billing-service");
  await pause(750);
  await button("billing-service").click();
  assert.equal(await page.locator("h1").innerText(), "billing-service");
  assert.equal(await page.locator(".card[aria-pressed=true] .card-name").innerText(), "orders.created");
  await pause(1400);
  await button("orders.created").click();
  assert.equal(await page.locator("h1").innerText(), "orders.created");
  await page.mouse.move(1050, 95);
  await pause(1400);
  if (capture) {
    const video = page.video();
    await page.close();
    await video.saveAs("docs/topictrail.webm");
  } else {
    await page.close();
  }
  console.log("Search → topic → groups → partition lag and reverse navigation passed.");

  const checks = await open();
  const lag = checks.getByRole("button", {name:"Lag (offsets)"});
  await lag.click();
  assert.equal(await checks.locator("tbody td").first().innerText(), "1");
  assert.equal(await checks.locator("tbody td").last().innerText(), "No commit");
  await checks.getByRole("button", {name:"Partition", exact:true}).click();
  assert.equal(await checks.locator("tbody td").first().innerText(), "0");
  await checks.getByRole("button", {name:"Reading guide"}).click();
  await checks.getByRole("dialog").waitFor();
  await checks.keyboard.press("Escape");

  const oldTime = await checks.locator("time").getAttribute("datetime");
  const oldRows = await checks.locator("tbody").innerText();
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await checks.route("**/api/partitions?*", async route => {
    await hold;
    await route.abort();
  }, {times:1});
  await checks.getByRole("button", {name:"Refresh"}).click();
  try {
    await checks.getByText(/Stale snapshot.*timed out/).waitFor();
    assert.equal(await checks.locator("time").getAttribute("datetime"), oldTime);
    assert.equal(await checks.locator("tbody").innerText(), oldRows);
  } finally {
    release();
  }
  await checks.getByRole("button", {name:"Refresh"}).click();
  await checks.locator(".warning").waitFor({state:"detached"});
  assert.notEqual(await checks.locator("time").getAttribute("datetime"), oldTime);
  await checks.route("**/api/partitions?*", route => route.fulfill({status:403}), {times:1});
  await checks.locator(".card").filter({hasText:"warehouse-sync"}).click();
  await checks.getByRole("heading", {name:"Access denied."}).waitFor();
  assert.equal(await checks.locator("table, time").count(), 0, "cannot reuse another group's snapshot");
  await checks.getByRole("button", {name:"Refresh"}).click();
  await checks.getByRole("table", {name:/warehouse-sync/}).waitFor();
  await checks.keyboard.press("/");
  const input = checks.getByRole("textbox");
  await input.fill("nonexistent");
  await checks.getByText(/No matches/).waitFor();
  await input.fill("SANDBOX");
  await input.press("Enter");
  await checks.getByText("No known consumer groups").waitFor();
  assert.equal(await checks.locator("table").count(), 0);
  await checks.getByRole("button", {name:"Consumer groups", exact:true}).click();
  await input.fill("warehouse");
  await input.press("Enter");
  await checks.getByRole("table", {name:/inventory.changes and warehouse-sync/}).waitFor();
  await checks.getByRole("button", {name:/Assigned 0/}).click();
  await checks.getByText("No partitions match this filter.").waitFor();
  await checks.close();
  assert.deepEqual(errors, []);
  console.log("Sorting, keyboard, timeout recovery, empty states and local-only requests passed.");
});
