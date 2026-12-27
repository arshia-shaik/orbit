/**
 * Browser end-to-end check of the AI Governance page against the real API:
 * the ledger renders real decisions, a dry run shows a full trace, and the dry run writes nothing.
 *
 * Requires the API (:8000) and web app (:3000) running, at least one incident, and a local Chrome.
 *   node e2e/governance.mjs [screenshotDir]
 */
import puppeteer from "puppeteer-core";

const BASE = process.env.ORBIT_WEB_URL ?? "http://localhost:3000";
const API = process.env.ORBIT_API_URL ?? "http://localhost:8000";
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const shots = process.argv[2];
const errors = [];
const step = (m) => console.log(`✓ ${m}`);
const total = async () => (await (await fetch(`${API}/api/ai/decisions?page_size=1`)).json()).total;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run"] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !m.text().includes("EventSource") && errors.push(m.text()));
const waitText = (t, timeout = 30_000) =>
  page.waitForFunction((x) => document.body.innerText.toLowerCase().includes(x.toLowerCase()), { timeout }, t);

try {
  const before = await total();
  await page.goto(`${BASE}/governance`, { waitUntil: "domcontentloaded" });
  await waitText("The four questions");
  await waitText("Decision log");
  await page.waitForFunction(() => document.querySelectorAll("table tbody tr").length > 0, { timeout: 30_000 });
  step(`page rendered (${before} decisions in the ledger)`);
  await waitText("Blocked"); // the cloud model is blocked: data may not leave this computer
  step("remote model shown as blocked by residency");

  await page.waitForFunction(() => document.querySelector("#dry-incident option"), { timeout: 30_000 });
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.includes("Check this problem")).click());
  await page.waitForFunction(() => /AI would be used|No AI would be used/.test(document.body.innerText), { timeout: 30_000 });
  step("dry run produced a verdict and trace");
  if (shots) await page.screenshot({ path: `${shots}/ai-governance.png` });

  const after = await total();
  if (after !== before) throw new Error(`dry run wrote to the ledger (${before} → ${after})`);
  step("dry run wrote nothing to the ledger");
  if (errors.length) throw new Error(`console errors: ${errors.join(" | ")}`);
  console.log("Governance flow passed with no console errors");
} finally {
  await browser.close();
}
