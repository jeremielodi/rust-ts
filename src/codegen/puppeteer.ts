// PDF files and pictures, with the API of puppeteer:
//
//   import puppeteer from "puppeteer";
//   const browser = await puppeteer.launch();        →  crate::rust_ts_launch(&serde_json::Value::Null).await
//   const page = await browser.newPage();            →  browser.new_page().await
//   await page.setContent(html);                     →  page.set_content(&html, &serde_json::Value::Null).await
//   const file = await page.pdf({ format: "A4" });   →  page.pdf(&serde_json::json!({ "format": "A4" })).await
//
// The browser is the Chrome or the Edge of the computer. A browser and a page are handles, as the objects of
// puppeteer, and every wait is a real one: the other requests of a server go on. The functions given to the
// page (page.evaluate) are JavaScript: they are refused. The runtime is in puppeteerRuntime.ts.
import type { CallExpr, Expr, ImportDecl, MemberExpr, Program } from "../ast.js";
import type { Features } from "../cargo.js";
import { fail, type Ctx, type FnSig, type ParamInfo } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, UNARY, checkFieldValue, emitExpr, inferType, jsonReference, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { BROWSER_OPTIONS, browserText } from "./puppeteerRuntime.js";
import { BOOL, BROWSER, BROWSER_PAGE, BYTES, F64, STRING, UNIT, isInt, isKnown, isNumeric, isString, renderType, ty, type Ty } from "./types.js";

export const PUPPETEER_PACKAGES = ["puppeteer", "puppeteer-core"];
/** The mark of a program that imports puppeteer, in `ctx.getters`: a module comes after those it imports. */
const MARK = "$puppeteer";
const LAUNCH = "pup:launch";
const TYPES: Record<string, string> = { Browser: "pup:browser", Page: "pup:page", PaperFormat: "string", PuppeteerLifeCycleEvent: "string",
  LaunchOptions: "JsonValue", PDFOptions: "JsonValue", PDFMargin: "JsonValue", ScreenshotOptions: "JsonValue", ScreenshotClip: "JsonValue", Viewport: "JsonValue", WaitForOptions: "JsonValue", GoToOptions: "JsonValue" };

type Node = Record<string, unknown> & { kind: string; pos: number };

function replace(e: object, by: object): void {
  const node = e as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, by);
}

/** `import puppeteer, { type Browser, type Page } from "puppeteer"`, before the analyses. */
export function lowerPuppeteer(program: Program, imp: ImportDecl, ctx: Ctx): void {
  ctx.getters.set(MARK, new Set());
  let local: string | undefined;
  const types = new Map<string, string>(), launchers = new Set<string>();
  for (const b of imp.bindings) {
    if (b.name === "default") local = b.local;
    else if (b.name === "launch") launchers.add(b.local);
    else if (Object.hasOwn(TYPES, b.name)) types.set(b.local, TYPES[b.name]!);
    else fail(`${b.name} of puppeteer is not supported yet`, b.pos, /Error$/.test(b.name) ? `(e as Error).name === "${b.name}"` : "supported: the default export, and the types " + Object.keys(TYPES).join(", "));
  }
  forEachNode(program.body, n => {
    const node = n as unknown as Node;
    if (node.kind === "TypeRef" && types.has(String(node.name))) node.name = types.get(String(node.name));
    if (node.kind === "MemberExpr" && (node.object as Node).kind === "Identifier" && (node.object as Node).name === local) {
      if (node.property !== "launch") fail(`puppeteer.${node.property} is not supported yet`, node.pos, "await puppeteer.launch({ headless: true })");
      replace(node, { kind: "Identifier", name: LAUNCH, pos: node.pos });
    } else if (node.kind === "Identifier" && launchers.has(String(node.name))) node.name = LAUNCH;
    else if (node.kind === "Identifier" && node.name === local) fail("call puppeteer.launch directly", node.pos, "const browser = await puppeteer.launch();");
  });
}

// ---------- the calls ----------

/** How an argument is written in Rust. */
type Arg = "text" | "number" | "media" | keyof typeof BROWSER_OPTIONS;
interface Method { ret: Ty; args?: Arg[]; /** The arguments that are needed. */ least?: number; /** Node.js gives the value at once. */ now?: true; usage: string }

const CALLS: Record<string, Record<string, Method>> = {
  [BROWSER.name]: {
    newPage: { ret: BROWSER_PAGE, usage: "const page = await browser.newPage();" },
    version: { ret: STRING, usage: "await browser.version()" },
    close: { ret: UNIT, usage: "await browser.close();" },
    isConnected: { ret: BOOL, now: true, usage: "browser.isConnected()" },
  },
  [BROWSER_PAGE.name]: {
    setContent: { ret: UNIT, args: ["text", "page.setContent"], least: 1, usage: 'await page.setContent(html, { waitUntil: "load" });' },
    goto: { ret: UNIT, args: ["text", "page.goto"], least: 1, usage: 'await page.goto("https://example.org", { waitUntil: "networkidle0" });' },
    pdf: { ret: BYTES, args: ["page.pdf"], usage: 'const file = await page.pdf({ format: "A4", printBackground: true });' },
    screenshot: { ret: BYTES, args: ["page.screenshot"], usage: 'const picture = await page.screenshot({ type: "png" });' },
    setViewport: { ret: UNIT, args: ["page.setViewport"], least: 1, usage: "await page.setViewport({ width: 1280, height: 720 });" },
    emulateMediaType: { ret: UNIT, args: ["media"], usage: 'await page.emulateMediaType("screen");' },
    title: { ret: STRING, usage: "await page.title()" },
    content: { ret: STRING, usage: "await page.content()" },
    close: { ret: UNIT, usage: "await page.close();" },
    url: { ret: STRING, now: true, usage: "page.url()" },
    isClosed: { ret: BOOL, now: true, usage: "page.isClosed()" },
    setDefaultTimeout: { ret: UNIT, args: ["number"], least: 1, now: true, usage: "page.setDefaultTimeout(60000);" },
    setDefaultNavigationTimeout: { ret: UNIT, args: ["number"], least: 1, now: true, usage: "page.setDefaultNavigationTimeout(60000);" },
  },
};
const START: Method = { ret: BROWSER, args: ["puppeteer.launch"], usage: "const browser = await puppeteer.launch();" };
/** What the functions of the page need is made before, in the HTML. */
const IN_PAGE = new Set(["evaluate", "evaluateHandle", "$eval", "$$eval", "waitForFunction", "evaluateOnNewDocument", "exposeFunction"]);
const NAMES: Record<string, string> = { [BROWSER.name]: "a browser", [BROWSER_PAGE.name]: "a page" };

const snake = (name: string): string => name.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
const inner = (t: Ty): Ty => t.name === "Option" ? t.args[0]! : t;

interface Call { method: Method; name: string; receiver?: Expr }

function browserCall(e: Expr, ctx: Ctx): Call | undefined {
  if (!ctx.getters.has(MARK) || e.kind !== "CallExpr") return undefined;
  const c = e.callee;
  if (c.kind === "Identifier") return c.name === LAUNCH ? { method: START, name: "launch" } : undefined;
  if (c.kind !== "MemberExpr") return undefined;
  const type = inner(inferType(c.object, ctx)).name, calls = Object.hasOwn(CALLS, type) ? CALLS[type]! : undefined;
  if (!calls) return undefined;
  if (Object.hasOwn(calls, c.property)) return { method: calls[c.property]!, name: c.property, receiver: c.object };
  if (IN_PAGE.has(c.property)) fail(`page.${c.property} runs a JavaScript function in the page: it cannot be compiled to Rust`, e.pos, "write the values in the HTML, or a <script> in the page");
  return fail(`\`${c.property}\` of ${NAMES[type]} is not supported yet`, e.pos, "supported: " + Object.keys(calls).join(", "));
}

/** `browser.connected` becomes a call, in its place in the tree. */
export function resolveBrowserRead(e: Expr, ctx: Ctx): boolean {
  if (!ctx.getters.has(MARK) || e.kind !== "MemberExpr" || !["connected", ...Object.keys(CALLS[BROWSER_PAGE.name]!), "newPage"].includes(e.property)) return false;
  const type = inferType(e.object, ctx).name;
  if (!Object.hasOwn(CALLS, type)) return false;
  if (e.property !== "connected" || type !== BROWSER.name) return fail(`call ${e.property} directly`, e.pos, CALLS[type]![e.property]?.usage);
  replace(e, { kind: "CallExpr", callee: { ...e, property: "isConnected" }, args: [], pos: e.pos } satisfies CallExpr);
  return true;
}

export function puppeteerSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const call = browserCall(e, ctx);
  if (!call) return undefined;
  const params = e.args.map((a): ParamInfo => ({ name: "value", ty: a.kind === "ObjectExpr" || a.kind === "ObjectSpreadExpr" ? ty("_") : inferType(a, ctx), mode: "ref" }));
  return { params, ret: call.method.ret, ...(!call.method.now && { async: true }), receiver: "ref" } as FnSig;
}

/** The browser can refuse any call that waits for it. */
export function puppeteerFails(e: Expr, ctx: Ctx): boolean {
  const call = browserCall(e, ctx);
  return !!call && !call.method.now;
}

/** An option that the runtime does not know is an error, not a silence. */
function checkOptions(e: Expr, call: keyof typeof BROWSER_OPTIONS): void {
  const names: readonly string[] = BROWSER_OPTIONS[call];
  const fields = e.kind === "ObjectExpr" ? e.fields : e.kind === "ObjectSpreadExpr" ? e.parts.filter((p): p is (MemberExpr & { name: string; value: Expr }) => !("spread" in p)) : [];
  for (const f of fields) {
    if (!names.includes(f.name)) fail(`the option ${f.name} of ${call} is not supported`, f.pos, f.name === "encoding" ? 'Buffer.from(picture).toString("base64")' : "supported: " + names.join(", "));
  }
}

function argument(e: Expr, arg: Arg, call: Call, ctx: Ctx): string {
  const missing = e.kind === "Identifier" && e.name === "None", t = inferType(e, ctx);
  if (arg === "number") {
    if (isKnown(t) && !isNumeric(t)) fail(`${call.name} takes a number of milliseconds, not \`${renderType(t)}\``, e.pos);
    return e.kind === "Literal" || !isInt(t) ? emitExpr(e, ctx, F64) : `${wrap(e, ctx, UNARY)} as f64`;
  }
  if (arg === "media" && missing) return "None";
  if (arg === "media" && t.name === "Option" && isString(t.args[0]!)) return `${wrap(e, ctx, ATOM)}.as_deref()`;
  if (arg === "text" || arg === "media") {
    checkFieldValue(e, STRING, arg === "media" ? "the type of media" : call.name === "goto" ? "the address of the page" : "the HTML of the page", ctx);
    const text = e.kind === "Literal" ? rustStringLiteral(String(e.value)) : "&" + wrap(e, ctx, UNARY);
    return arg === "media" ? `Some(${text})` : text;
  }
  if (missing) return "&serde_json::Value::Null";
  checkOptions(e, arg);
  const code = jsonReference(e, ctx, arg);
  return e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr" || t.name === "serde_json::Value" ? code : `&serde_json::json!(${code.slice(1)})`;
}

export function emitPuppeteer(e: CallExpr, ctx: Ctx): string | undefined {
  const call = browserCall(e, ctx);
  if (!call) return undefined;
  const { method, name, receiver } = call, takes = method.args ?? [];
  if (!method.now && !e.awaited) fail(`${name} must be awaited`, e.pos, method.usage);
  if (e.typeArgs || e.args.length > takes.length || e.args.length < (method.least ?? 0)) fail(`wrong arguments for ${name}`, e.pos, method.usage);
  ctx.features.add("browser").add("json").add("base64").add("time");
  if (receiver && inferType(receiver, ctx).name === "Option") fail(`${NAMES[inner(inferType(receiver, ctx)).name]} can be undefined here`, e.pos, "test it first: if (browser) { ... }, or browser!");
  const args = takes.flatMap((arg, i) => {
    const given = e.args[i];
    return given ? [argument(given, arg, call, ctx)] : arg === "media" ? ["None"] : ["&serde_json::Value::Null"];
  });
  if (!receiver) return settled(`crate::rust_ts_launch(${args.join(", ")}).await`, e, ctx);
  const code = `${wrap(receiver, ctx, ATOM)}.${name === "isConnected" ? "connected" : snake(name)}(${args.join(", ")})`;
  return method.now ? code : settled(code + ".await", e, ctx);
}

const settled = (code: string, e: CallExpr, ctx: Ctx): string => catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";

/** `console.log(page)` prints the whole object in Node.js. */
export function refuseBrowserPrint(t: Ty, pos: number): void {
  const name = NAMES[inner(t).name];
  if (name) fail(`${name} of puppeteer cannot be printed`, pos, name === "a page" ? "print its address: page.url()" : "print its version: await browser.version()");
}

/** rust_ts/browser.rs */
export const browserRuntime = (features: Features): string | undefined => features.has("browser") ? browserText : undefined;
