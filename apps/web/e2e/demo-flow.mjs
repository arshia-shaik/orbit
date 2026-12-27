/**
 * Browser end-to-end smoke test of the full ORBIT demo, driven purely through the UI:
 * Chaos Lab → run "Duplicate orders" → open incident → Investigate → Validate → Approve → Execute → Resolved.
 *
 * Requires the API (:8000) and web app (:3000) running, and a local Chrome/Chromium.
 *   CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node e2e/demo-flow.mjs [screenshotDir]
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

const waitText = (t, timeout = 45_000) =>
  page.waitForFunction((x) => document.body.innerText.toLowerCase().includes(x.toLowerCase()), { timeout }, t);
const clickText = async (selector, text) => {
  await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some((e) => e.innerText.trim().startsWith(t) && !e.disabled),
    { timeout: 45_000 }, selector, text);
  await page.evaluate((s, t) => [...document.querySelectorAll(s)].find((e) => e.innerText.trim().startsWith(t) && !e.disabled).click(), selector, text);
};
const snap = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const step = (m) => console.log(`✓ ${m}`);

await page.goto(`${BASE}/chaos`, { waitUntil: "domcontentloaded" });
await waitText("Duplicate orders");
await clickText("button", "Duplicate orders");
await clickText("button[role=radio]", "Medium");
// Chaos Lab preselects the last-run scenario; make sure our selection took effect (clicks before hydration are lost)
await waitText("3% exact duplicates");
await clickText("button", "Run simulation");
step("simulation started from Chaos Lab");
await waitText("Detection complete");
await page.waitForSelector('a[href^="/incidents/INC-"]', { timeout: 45_000 });
await snap("01-chaos-result");
const href = await page.$eval('a[href^="/incidents/INC-"]', (a) => a.getAttribute("href"));
step(`incident created: ${href}`);

await page.goto(`${BASE}${href}`, { waitUntil: "domcontentloaded" });
await waitText("Duplicate primary keys");
await clickText("button", "Investigate");
await waitText("Rules-based");
step("investigation completed (engine label shown)");
await clickText("button", "Validate in isolation");
await waitText("balances — no silent loss");
step("isolated validation passed, row accounting balances");
await snap("02-validated");
await clickText("button", "Approve");
await page.waitForSelector("#prompt-text");
await page.type("#prompt-text", "Counts verified in isolated validation");
await clickText('[role=dialog] button', "Approve");
step("approved with comment");
await clickText("button", "Execute & verify");
// the resolution note is written by the server only after verification succeeds
await waitText("Resolved by DEDUPLICATE", 60_000);
const api = process.env.ORBIT_API_URL ?? "http://localhost:8000";
const final = await (await fetch(`${api}/api${href}`)).json();
if (final.incident.status !== "RESOLVED" || final.plans[0].execution?.verification?.passed !== true) {
  throw new Error(`expected RESOLVED + verified, got ${final.incident.status}`);
}
step(`executed, verified and resolved (server state: ${final.incident.status}, execution ${final.plans[0].execution.status})`);
await snap("03-resolved");

await browser.close();
if (errors.length) { console.error("Console errors:\n" + errors.join("\n")); process.exit(1); }
console.log("UI demo flow passed with no console errors");
