/**
 * Browser end-to-end test of the guided demo ("Autopilot"): one click on Mission Control drives the
 * real API through inject → detect → lineage impact → investigate → validate, stops for human
 * approval, then executes and verifies. Asserts the incident is RESOLVED server-side.
 *
 *   CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node e2e/guided-demo.mjs [screenshotDir]
 */
import puppeteer from "puppeteer-core";

const BASE = process.env.ORBIT_WEB_URL ?? "http://localhost:3000";
const API = process.env.ORBIT_API_URL ?? "http://localhost:8000";
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const shots = process.argv[2];
const errors = [];

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !m.text().includes("EventSource") && errors.push(m.text()));

const t0 = Date.now();
const step = (m) => console.log(`✓ ${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
const waitText = (t, timeout = 90_000) =>
  page.waitForFunction((x) => document.body.innerText.toLowerCase().includes(x.toLowerCase()), { timeout, polling: 100 }, t);
const click = (text) => page.evaluate((t) => [...document.querySelectorAll("button")].find((b) => b.innerText.includes(t) && !b.disabled).click(), text);
const snap = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector("svg.orbit", { timeout: 60_000 }); // client-rendered → hydrated
await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.innerText.includes("Watch a recovery") && !b.disabled));
const api = process.env.ORBIT_API_URL ?? "http://localhost:8000";
const newest = async () => (await (await fetch(`${api}/api/incidents?page_size=1`)).json()).items[0]?.id ?? null;
const before = await newest();
await click("Watch a recovery");
step("guided demo started");
for (const s of ["Detect & open an incident", "Trace downstream impact", "Investigate with evidence", "Validate the fix in isolation"]) {
  await waitText(s);
  step(s);
}
await waitText("Approve & execute");
step("paused for human approval (nothing executes without it)");
await new Promise((r) => setTimeout(r, 1200)); // let the narrator transition settle
await snap("guided-approval");
await click("Approve & execute");
await waitText("Back to green", 120_000);
step("recovered");
await snap("guided-done");

// the demo's incident is the one it created: the newest incident, which must differ from the one before the run
const created = await newest();
if (!created || created === before) throw new Error("the guided demo did not create an incident");
const final = await (await fetch(`${api}/api/incidents/${created}`)).json();
if (final.incident.status !== "RESOLVED" || final.plans[0].execution?.verification?.passed !== true) {
  throw new Error(`expected RESOLVED + verified, got ${final.incident.status}`);
}
step(`server state: ${final.incident.id} ${final.incident.status}, execution ${final.plans[0].execution.status}`);
await browser.close();
if (errors.length) { console.error("Console errors:\n" + errors.join("\n")); process.exit(1); }
console.log("Guided demo passed with no console errors");
