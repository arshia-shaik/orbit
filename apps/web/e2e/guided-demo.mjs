/**
 * Browser end-to-end test of the guided demo ("Autopilot"): one click on the Overview starts a
 * step-by-step run of the real API (inject → detect → lineage impact → investigate → validate).
 * After every step it pauses until "Next" is clicked (one step is advanced with the right-arrow
 * key), stops for human approval, then executes and verifies. Asserts the incident is RESOLVED.
 *
 *   CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node e2e/guided-demo.mjs [screenshotDir]
 */
import puppeteer from "puppeteer-core";

const BASE = process.env.ORBIT_WEB_URL ?? "http://localhost:3000";
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const shots = process.argv[2];
const errors = [];

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !m.text().includes("EventSource") && errors.push(m.text()));

const t0 = Date.now();
process.on("unhandledRejection", async (e) => {
  if (shots) await page.screenshot({ path: `${shots}/guided-failure.png` }).catch(() => {});
  console.error("FAILED:", e.message); process.exit(1);
});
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
// The demo pauses after every step until the presenter advances it.
// Wait until the panel shows the expected step *and* its Next button, so a stale button from the
// previous step is never clicked twice.
const atStep = (n) => page.waitForFunction((n) => {
  const panel = document.querySelector('[aria-label="Guided demo"]');
  return panel && panel.innerText.toLowerCase().includes(`step ${n}/8`)
    && [...panel.querySelectorAll("button")].some((b) => b.innerText.startsWith("Next:") && !b.disabled);
}, { timeout: 90_000, polling: 100 }, n);
const advance = async (n, label, viaKeyboard = false) => {
  await atStep(n);
  step(label);
  if (viaKeyboard) await page.keyboard.press("ArrowRight");
  else await page.evaluate(() => [...document.querySelectorAll('[aria-label="Guided demo"] button')].find((b) => b.innerText.startsWith("Next:")).click());
};
await advance(1, "fault injected; paused for the presenter");
await advance(2, "incident detected; advanced with the right-arrow key", true);
await advance(3, "downstream impact traced");
await advance(4, "investigated with evidence");
await advance(5, "fix validated in isolation");
await waitText("Approve & execute");
const autoExecuted = await page.evaluate(() => document.body.innerText.includes("Back to green"));
if (autoExecuted) throw new Error("the demo executed without approval");
step("paused for human approval (nothing executes without it)");
await new Promise((r) => setTimeout(r, 600)); // let the narrator transition settle
await snap("guided-approval");
await click("Approve & execute");
await advance(7, "executed and verified");
await waitText("Back to green", 30_000);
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
