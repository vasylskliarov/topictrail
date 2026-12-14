import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const [url, widthArg, last] = process.argv.slice(2);
const width = Number(widthArg);
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
await mkdir(".cache/rc", {recursive:true});
const browser = await chromium.launch({channel:"chrome",headless:true,args:["--disable-background-networking","--no-first-run"]});
const page = await browser.newPage({viewport:{width,height:width===390?844:720}});
page.setDefaultTimeout(8000);
const errors=[], calls=[];
page.on("pageerror", err=>errors.push(err.message));
page.on("request", req=>{
  if (!req.url().startsWith(url+"/")) errors.push(req.url());
  if (req.url().startsWith(url+"/api/")) calls.push(new URL(req.url()).pathname);
});
const button = name => page.getByRole("button",{name,exact:true});
const entries = page.locator(".entry");
const search = page.locator("#search");
const field = page.locator("#relationship");
const text = selector => page.locator(selector).innerText();
const shot = label => page.screenshot({path:`.cache/rc/${label}-${width}.png`,fullPage:width===390});
const fits = async () => {
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  if (width === 390 && await page.locator(".grid").count()) {
    assert.ok(await page.locator(".grid").evaluate(el=>el.scrollWidth<=el.clientWidth),"mobile table overflow");
  }
  assert.ok(await entries.count()<=40);
  assert.ok(await page.locator(".card").count()<=3);
  assert.ok(await page.locator("tbody tr").count()<=50);
};
const hit = async query => {
  const before = calls.length;
  await search.fill(query);
  assert.equal(calls.length,before,"typing made a request");
};
try {
  await page.addInitScript(()=>{
    document.addEventListener("input", event=>{
      if (event.target.id!=="search" || window.inputStart) return;
      window.inputStart=performance.now();
      requestAnimationFrame(()=>window.nextFrame=performance.now()-window.inputStart);
    },true);
    new MutationObserver((_,observer)=>{
      if (document.querySelectorAll(".entry").length===40) {
        window.rendered=performance.now();
        observer.disconnect();
      }
    }).observe(document,{subtree:true,childList:true});
  });
  await page.goto(url);
  await entries.first().waitFor();
  assert.equal(await entries.count(),40);
  assert.match(await text("#results"),/40 shown \/ 5,000 found/);
  assert.match(await text("#coverage"),/20,000 visible \/ 0 checked/);
  assert.match(await text("#detail"),/partially checked/);
  await fits();
  await button("Next results").click();
  assert.match(await entries.first().innerText(),/00040/);
  await button("Previous results").click();
  await button("Consumer groups").click();
  const count = calls.length;
  assert.equal(await entries.count(),40);
  assert.match(await text("#results"),/20,000 found/);
  await page.keyboard.press("/");
  assert.ok(await search.evaluate(el=>el===document.activeElement));
  await hit("MENTS-19999");
  assert.equal(await entries.count(),1);
  await page.waitForFunction(()=>window.nextFrame!==undefined);
  const timings = await page.evaluate(()=>({initialMs:window.rendered,inputToFrameMs:window.nextFrame}));
  console.log({width, ...timings, maxCatalogRows:40});
  await page.locator("#state").selectOption("Empty");
  assert.match(await text("#results"),/0 shown \/ 0 found/);
  await fits();
  await button("Reset").click();
  assert.equal(await search.inputValue(),"");
  assert.equal(await entries.count(),40);
  await hit("19999");
  await search.press("Escape");
  assert.equal(await entries.count(),40);
  await page.locator("#state").selectOption("Stable");
  assert.match(await text("#results"),/10,000 found/);
  await hit("reCONciLiaTion");
  await fits();
  assert.equal(calls.length,count,"paging/filters requested data");
  await search.press("Enter");
  await page.locator("tbody tr").first().waitFor();
  assert.equal(await text("h1"),last);
  assert.match(await text("#coverage"),/1 checked/);
  assert.equal(calls.filter(c=>c==="/api/inspect").length,1);
  await fits();
  await button("orders.00000.created").click();
  assert.equal(await text("h1"),"orders.00000.created");
  await button(last).click();
  assert.equal(await text("h1"),last);
  await button("orders.00000.created").click();
  await button("Check next 250").click();
  await page.getByText(/20,000 visible \/ 251 checked/).waitFor();
  assert.match(await text("#coverage"),/Access denied/);
  assert.equal(await page.locator(".card").count(),3);
  assert.equal(await text("#reverse"),last);
  const before=calls.length;
  for (const [value,label] of [["stored","Stored offset only"],["unknown","Unknown"],["assigned","Assigned now"]]){
    await field.selectOption(value);
    const badges=await page.locator(".card .badge").allTextContents();
    assert.ok(badges.length && badges.every(b=>b===label));
  }
  await field.selectOption("");
  await button("Next links").click();
  assert.equal(await page.locator(".card").count(),3);
  await button("Previous links").click();
  await button("Lag (offsets)").click();
  assert.equal(await text("tbody tr:first-child td:last-child"),"0");
  assert.equal(await text("tbody tr:last-child td:last-child"),"No commit");
  await button("Lag (offsets)").click();
  assert.equal(await text("tbody tr:first-child td:last-child"),"7");
  await page.locator('.filters [data-filter="unknown"]').click();
  assert.equal(await page.locator("tbody tr").count(),1);
  await page.locator('.filters [data-filter="all"]').click();
  assert.equal(calls.length,before,"local filters hit Kafka");
  const old = await text("tbody"), time=await page.locator("time").getAttribute("datetime");
  await button("Check next 250").click();
  await button("Cancel scan").click();
  await page.getByText(/Scan cancelled/).waitFor();
  assert.equal(await text("tbody"),old);
  assert.equal(await page.locator("time").getAttribute("datetime"),time);
  await fits();
  await hit("ORDERS.04999");
  await search.press("Enter");
  await fits();
  await hit("orders.00000");
  await search.press("Enter");
  await page.locator("tbody tr").first().waitFor();
  await button("Clear search").click();
  await field.selectOption("unknown");
  await page.locator(".card").first().click();
  await page.getByText(/Access denied for group assignments. Only/).waitFor();
  assert.equal(await text("#reverse"),"payments-00002");
  await button("payments-00002").click();
  await button("orders.00000.created").click();
  assert.equal(await text("#reverse"),"payments-00002");
  await field.selectOption("unknown");
  await fits();
  await page.evaluate(()=>{document.activeElement.blur(); window.scrollTo(0,0);});
  await shot("scale-partial");
  await field.selectOption("");
  await page.locator(".card").first().click();
  await page.getByRole("table",{name:new RegExp(last)}).waitFor();
  await fits();
  await page.evaluate(()=>{document.activeElement.blur(); window.scrollTo(0,0);});
  await shot("scale");
  assert.deepEqual(errors,[]);
  console.log("Large catalog checks passed",width, calls);
} catch (err) {
  await shot("scale-failure");
  console.log((await text("main")).slice(0,700),errors);
  throw err;
} finally {
  await browser.close();
}
