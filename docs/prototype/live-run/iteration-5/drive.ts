// Drives the real app UI in headless Chrome over CDP: types into quick-add, clicks, reloads,
// and saves screenshots. Usage: bun drive.ts <outDir> <url>
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const [outDir, url] = process.argv.slice(2);
mkdirSync(outDir!, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = 9334;
const profile = `${outDir}/profile`;
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1280,860", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let wsUrl = "";
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  try {
    const list = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
    wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? "";
  } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map<number, (v: any) => void>();
const problems: string[] = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(String(m.data));
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)!(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown") problems.push("exception: " + msg.params.exceptionDetails.text + " " + (msg.params.exceptionDetails.exception?.description ?? ""));
  if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) problems.push(`console.${msg.params.type}: ` + msg.params.args.map((a: any) => a.value ?? a.description).join(" "));
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") problems.push("log: " + msg.params.entry.text);
};
const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr: string) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });

async function shot(name: string) {
  await sleep(400);
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(r.result.data, "base64"));
  console.log("saved", name);
}
async function go(u: string) { await send("Page.navigate", { url: u }); await sleep(900); }
async function typeQuickAdd(text: string) {
  await evalJs(`document.querySelector('#quick-add-input').focus()`);
  await send("Input.insertText", { text });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await sleep(250);
}
const clickNav = (label: string) => evalJs(`[...document.querySelectorAll('.nav-item')].find(b => b.querySelector('.nav-label').textContent === ${JSON.stringify(label)}).click()`);


const clickButton = (name: string) => evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === ${JSON.stringify(name)}); if (!b) return 'missing ' + ${JSON.stringify(name)}; b.click(); return 'ok'; })()`);
async function typeInto(label: string, text: string, enter = false) {
  await evalJs(`(() => { const el = document.querySelector('[aria-label=${JSON.stringify(label)}]'); el.focus(); el.select?.(); })()`);
  await send("Input.insertText", { text });
  if (enter) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  }
  await sleep(300);
}
const d = new Date(); d.setDate(d.getDate() - 1);
const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

await go(url!);
await evalJs(`localStorage.clear()`);
await go(url!);
for (const t of [
  "Buy milk today @errands @home p2",
  "Pick up dry cleaning tomorrow @errands",
  "Pay rent tomorrow p1 #Home",
  `Renew passport ${yesterday} p1 @errands`,
  "Review pull requests today p3 #Work @deep",
  "Write quarterly plan friday #Work @deep p2",
  "Call the dentist @phone",
  "Water the plants @home",
]) await typeQuickAdd(t);
await shot("01-inbox-with-labels");
console.log("label nav:", await clickButton("errands"));
await shot("02-label-view-errands");
console.log("search:", await evalJs(`document.querySelector('[aria-label="Search tasks"]') ? 'ok' : 'missing'`));
await typeInto("Search tasks", "pl");
await shot("03-search-pl");
await evalJs(`(() => { const el = document.querySelector('[aria-label="Search tasks"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
console.log("filters nav:", await clickButton("Filters"));
await sleep(300);
await typeInto("Filter query", "@errands today | p1", true);
await shot("04-filter-errands-today-or-p1");
await go(url!);
await shot("05-filters-after-reload");
console.log("problems:", problems.length ? problems.join("\n") : "none");
ws.close(); chrome.kill();
process.exit(0);
