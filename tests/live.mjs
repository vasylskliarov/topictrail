import assert from "node:assert/strict";
import { writeFile, access } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "./launch.mjs";

const {TT_ADDRESS: local, TT_TLS: tls, TT_SASL: sasl, TT_CA: ca, TT_TEST_PASSWORD: password, TT_WORK: work} = process.env;
for (const addr of [local, tls, sasl]) assert.match(addr, /^127\.0\.0\.1:\d+$/);
const rows = JSON.parse(process.env.TT_ROWS);

await launch(async (browser,url) => {
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.on("request", req => {
    if (!req.url().startsWith(url + "/") || req.url().includes(password)) errors.push("Unexpected request");
  });
  const button = name => page.getByRole("button",{name,exact:true});
  const ready = () => button("Connect").waitFor();
  const shot = name => page.screenshot({path:".cache/rc/" + name + ".png"});
  const search = async name => {
    const input = page.getByRole("textbox",{name:"Search topics"});
    await input.fill(name);
    await input.press("Enter");
    await page.getByRole("heading", {name, exact:true}).waitFor();
  };
  async function disconnect() {
    await button("Disconnect").click();
    await ready();
    assert.equal(await page.inputValue("#brokers"), "");
    assert.equal(await page.inputValue("#password"), "");
    assert.equal(await page.locator("table").count(),0);
    assert.deepEqual(await page.evaluate(() => [localStorage.length,sessionStorage.length]), [0,0]);
  }
  async function connect(mode, user = "viewer", bad = null) {
    let address = mode==="local" ? local : mode==="tls" ? tls : sasl;
    if (bad==="hostname") address = address.replace("127.0.0.1","localhost");
    await page.fill("#brokers", bad==="offline" ? "127.0.0.1:1" : address);
    await page.selectOption("#security",mode);
    if (mode!=="local" && bad!=="certificate") {
      const disclosure = page.locator("#custom");
      if (!await disclosure.evaluate(el=>el.open)) await disclosure.locator("summary").click();
      await page.fill("#ca",ca);
    }
    if (!["local","tls"].includes(mode)) {
      await page.fill("#username", user);
      await page.fill("#password", bad==="auth" ? "synthetic-wrong-password" : password);
    }
    await button("Connect").click();
    await page.waitForFunction(() => {
      const m = document.getElementById("connect-message");
      return document.getElementById("mode")?.innerText === "Connected" ||
        m && m.innerText && !m.innerText.startsWith("Checking");
    });
    const feedback = await page.locator("#connect-message").allTextContents();
    if (bad) {
      assert.match(feedback.join(""), {offline:/Broker unavailable|Timed out/,certificate:/TLS/,hostname:/TLS/,auth:/Authentication failed/}[bad]);
      assert.equal(await page.inputValue("#password"),"");
      console.log("Rejected",bad);
      return;
    }
    assert.deepEqual(feedback,[], "Connection failed: " + feedback.join(""));
    await page.locator("#visibility").waitFor();
    console.log("Connected",mode,user);
  }
  try {
    await page.goto(url);
    await ready();
    await shot("connect");
    await button("Try demo").click();
    await page.getByRole("table",{name:/orders.created/}).waitFor();
    await disconnect();
    await connect("local", "viewer","offline");
    await connect("tls", "viewer","certificate");
    await connect("tls", "viewer","hostname");
    await connect("plain", "viewer","auth");
    await connect("scram256", "viewer","auth");
    for (const mode of ["local","tls","plain","scram256","scram512"]) {
      await connect(mode);
      for (const [key,expected] of Object.entries(rows)) {
        const [topic,group] = key.split("/");
        await search(topic);
        const card = page.locator(".card").filter({hasText:group});
        await card.click();
        const table = page.getByRole("table", {name:"Partition lag for " + topic + " and " + group, exact:true});
        await table.waitFor();
        assert.match(await card.innerText(), group==="warehouse-test" ? /Stored offset only/ : /Assigned now/);
        const actual = await table.locator("tbody tr").evaluateAll(rs =>
          rs.map(tr => Array.from(tr.cells, td => td.textContent)).sort((a,b)=>Number(a[0])-Number(b[0])));
        assert.deepEqual(actual, expected, mode+" "+key);
        assert.ok(await page.locator("time").getAttribute("datetime"));
        if (mode==="local" && group==="billing-test") {
          await shot("live");
          await button(group).click();
          await page.getByRole("heading",{name:group,exact:true}).waitFor();
          await button(topic).click();
        }
      }
      await search("empty.test");
      await page.getByText("No known consumer groups").waitFor();
      await disconnect();
    }
    await connect("plain","blind");
    await page.getByText("No visible topics or groups").waitFor();
    await disconnect();
    await connect("plain","limited");
    assert.equal(await page.locator(".entry").count(),1);
    assert.equal(await page.locator(".card").count(),1);
    await page.getByRole("table",{name:/orders.test and billing-test/}).waitFor();
    assert.match(await page.locator("#visibility").innerText(),/ACLs may hide/);
    await shot("limited");
    const before = await page.locator("tbody").innerText();
    const time = await page.locator("time").getAttribute("datetime");
    await writeFile(work + "/checked","ok");
    for (let i=0; i<600; i++) {
      if (await access(work + "/offline").then(()=>true,()=>false)) break;
      await sleep(100);
    }
    await button("Refresh").click();
    await page.getByText(/Stale snapshot/).waitFor();
    assert.equal(await page.locator("tbody").innerText(),before);
    assert.equal(await page.locator("time").getAttribute("datetime"),time);
    assert.equal(await page.locator("#mode").innerText(),"Stale");
    await shot("stale");
    await disconnect();
    assert.deepEqual(errors,[]);
    console.log("Live browser matched Kafka CLI, detected broker shutdown and retained stale data.");
  } catch (err) {
    await shot("failure");
    console.error("Visible state:", (await page.locator("body").innerText()).replaceAll(password,"[redacted]").slice(0,900));
    throw err;
  }
});
