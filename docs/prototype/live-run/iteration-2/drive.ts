// Drives the real app UI in headless Chrome over CDP: types into quick-add, clicks, reloads,
// and saves screenshots. Usage: bun drive.ts <outDir> <url>
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const [outDir, url] = process.argv.slice(2);
mkdirSync(outDir!, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = 9333;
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
  await evalJs(`document.querySelector('[aria-label="Add task"]').focus()`);
  await send("Input.insertText", { text });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await sleep(250);
}
const clickNav = (label: string) => evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click()`);

// Yesterday as a local YYYY-MM-DD, for an overdue task.
const d = new Date(); d.setDate(d.getDate() - 1);
const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

await go(url!);
await evalJs(`localStorage.clear()`);
await go(url!);
await shot("01-empty-inbox");

for (const t of [
  "Pay rent tomorrow p1 #Home",
  "Buy groceries today p2 #Home",
  `Renew passport ${yesterday} p1`,
  "Call the dentist friday p2",
  "Plan sprint next week p3 #Work",
  "Review pull requests today p3 #Work",
  "Read a chapter of a book",
  "Water the plants tmr p4 #Home",
]) await typeQuickAdd(t);
await shot("02-inbox-after-quick-add");

await clickNav("Today"); await shot("03-today-overdue");
await clickNav("Upcoming"); await shot("04-upcoming");
await clickNav("Home"); await shot("05-project-home");

// Complete one task through its circle, then show the view again.
// F1: double click within 350 ms must complete once, with one toast.
await evalJs(`(() => { const b = document.querySelector('[aria-label="Complete task: Pay rent"]'); b.click(); b.click(); })()`);
await sleep(900);
console.log("F1 toasts:", await evalJs(`[...document.querySelectorAll('[data-sonner-toast]')].filter(t => t.textContent.includes('Task completed')).length`), "state:", await evalJs(`JSON.parse(localStorage.getItem('todoist-lite:v1')).tasks.find(t => t.title === 'Pay rent').done`));
await shot("06-home-after-complete");

// Reload: everything should come back from localStorage.
await clickNav("Add project"); await sleep(400); await send("Input.insertText", { text: "Errands" }); await shot("07-add-project-dialog");
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
await sleep(500);
await go(url!);
const after = await evalJs(`JSON.stringify({ title: document.querySelector('h1').textContent, nav: [...document.querySelectorAll('[data-sidebar="menu-item"]')].map(b => b.textContent.trim()) })`);
await shot("08-after-reload");
console.log("after reload:", after);
console.log("problems:", problems.length ? problems.join("\n") : "none");
ws.close(); chrome.kill();
process.exit(0);
