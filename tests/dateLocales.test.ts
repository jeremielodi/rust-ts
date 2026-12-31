// Dates written for a language (src/codegen/dateLocales.ts): the patterns read from Intl, the
// tables of rust_ts/date.rs and the time zones of chrono-tz, compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { localePattern } from "../src/codegen/dateLocales.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const LANGUAGES = ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"];
const D = "const d = new Date(2026, 11, 31);\n";

describe("dates in a language: the generated code", () => {
  it("reads the pattern of a language from Intl", () => {
    expect(localePattern("fr-FR", { dateStyle: "short", timeStyle: "medium" })).toBe("dd/MM/y HH:mm:ss");
    expect(localePattern("en-US", { dateStyle: "short", timeStyle: "short" })).toBe("M/d/yy, h:mm a");
    expect(localePattern("fr-FR", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })).toBe("d MMMM 'à' H:mm");
    expect(localePattern("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("y-MM-dd");
    expect(localePattern("en-US", { hour: "numeric", hourCycle: "h11" })).toBe("K a");
    expect(localePattern("en-US", { hour: "numeric", hourCycle: "h24" })).toBe("kk");
  });

  it("writes the pattern of a literal language", () => {
    const code = rust(D + 'console.log(d.toLocaleDateString("fr-FR"), d.toLocaleTimeString("en"));');
    expect(code).toContain('d.local_text(crate::RustTsLocale::FrFr, "dd/MM/y")');
    expect(code).toContain('d.local_text(crate::RustTsLocale::EnUs, "h:mm:ss a")');
  });

  it("chooses the pattern of a language known when the program runs", () => {
    const code = rust(D + "function show(l: string): string { return d.toLocaleDateString(l); }\nconsole.log(show(\"fr\"));");
    expect(code).toContain("let locale = crate::RustTsLocale::of(l);");
    expect(code).toContain('locale.pick(&["dd/MM/y", "y-MM-dd", "M/d/y", "dd/MM/y", "y-MM-dd", "y-MM-dd"])');
  });

  it("needs chrono-tz only for the other time zones than UTC", () => {
    const features = (zone: string) => compileProject(D + `console.log(d.toLocaleString("fr-FR", { timeZone: "${zone}" }));`, "input.ts").features;
    expect(features("UTC").has("timezones")).toBe(false);
    expect(features("Europe/Paris").has("timezones")).toBe(true);
    expect(rust(D + 'console.log(d.toLocaleString("fr-FR", { timeZone: "utc" }));')).toContain("&crate::RustTsZone::Utc)");
  });

  it("leaves the languages out of the other programs", () => {
    const date = compileProject(D + "console.log(d.toISOString());", "input.ts").runtime.find(f => f.name === "date")!.code;
    expect(date).not.toContain("RustTsLocale");
  });
});

describe("dates in a language: errors", () => {
  it.each([
    ["d.toLocaleDateString()", "toLocaleDateString needs a language"],
    ['d.toLocaleDateString("de-DE")', 'the language "de-DE" is not supported yet'],
    ["d.toLocaleDateString(3)", "the language is a string"],
    ["d.toLocaleDateString(process.env.LANG)", "the language can be undefined"],
    ['d.toLocaleString("fr-FR", { timeZone: process.env.TZ })', "the time zone can be undefined"],
    ['d.toLocaleString("fr-FR", { timeZone: "Foo/Bar" })', 'unknown time zone "Foo/Bar"'],
    ['d.toLocaleString("fr-FR", { month: "narrow" })', 'month is one of "numeric", "2-digit", "short", "long" here'],
    ['d.toLocaleString("fr-FR", { timeZoneName: "short" })', "the option `timeZoneName` of toLocaleString is not supported yet"],
    ['d.toLocaleString("fr-FR", { dateStyle: "short", day: "numeric" })', "day cannot be used with dateStyle or timeStyle"],
    ['d.toLocaleDateString("fr-FR", { timeStyle: "short" })', "toLocaleDateString does not accept timeStyle"],
    ['d.toLocaleTimeString("fr-FR", { dateStyle: "short" })', "toLocaleTimeString does not accept dateStyle"],
  ])("%s", (call, message) => {
    expect(() => compile(D + `console.log(${call});`)).toThrow(message);
  });
});

/** Every option of the parts and of the styles, in the six languages. */
function everyOption(): string {
  const all: Record<string, string | boolean>[] = [];
  const add = (options: Record<string, string | boolean | undefined>) =>
    all.push(Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as Record<string, string | boolean>);
  const number = [undefined, "numeric", "2-digit"];
  for (const weekday of [undefined, "short", "long"]) for (const year of number)
    for (const month of [...number, "short", "long"]) for (const day of number) add({ weekday, year, month, day });
  for (const hour of number) for (const minute of number) for (const second of [undefined, "2-digit"])
    for (const cycle of hour ? [{}, { hour12: true }, { hour12: false }, { hourCycle: "h11" }, { hourCycle: "h24" }] : [{}])
      for (const date of [{}, { day: "numeric", month: "long" }, { day: "numeric", month: "numeric", year: "numeric" }]) add({ ...date, hour, minute, second, ...cycle });
  for (const dateStyle of [undefined, "short", "medium", "long", "full"]) for (const timeStyle of [undefined, "short", "medium"]) add({ dateStyle, timeStyle });
  const calls = all.map(options => {
    const text = JSON.stringify(options);
    const methods = ["toLocaleString", ...("timeStyle" in options ? [] : ["toLocaleDateString"]), ...("dateStyle" in options ? [] : ["toLocaleTimeString"])];
    return methods.map(method => `d.${method}(l, ${text})`).join(", ");
  });
  return `${calls.map((c, i) => `function f${i}(d: Date, l: string): void { console.log(${i}, l, ${c}); }`).join("\n")}
const dates: Date[] = [new Date(2027, 8, 1, 3, 4, 6), new Date(2026, 11, 31, 14, 5, 9), new Date(2026, 1, 9, 0, 30, 0), new Date(1999, 4, 20, 12, 0, 59)];
for (const d of dates) {
  for (const l of ${JSON.stringify(LANGUAGES)}) {
${calls.map((_, i) => `    f${i}(d, l);`).join("\n")}
  }
}
for (const l of ${JSON.stringify(LANGUAGES)}) {
  for (let m = 0; m < 12; m += 1) {
    const d = new Date(2026, m, m + 1);
    console.log(d.toLocaleDateString(l, { weekday: "long", month: "long", day: "numeric" }), d.toLocaleDateString(l, { weekday: "short", month: "short", day: "numeric" }));
  }
}
`;
}

const PLACES = `const d = new Date(2026, 11, 31, 14, 5, 9);
console.log(new Date(NaN).toLocaleString("fr"), new Date(-63000000000000).toLocaleDateString("fr-FR", { timeZone: "UTC" }));
console.log(new Date(Date.UTC(2026, 11, 31, 23, 30)).toLocaleString("en-CA", { timeZone: "UTC", hour12: false }));
function show(l: string, x: Date): string {
  try { return x.toLocaleDateString(l); } catch (e) { return (e as Error).name; }
}
console.log(show("en-GB", d), show("FR-fr", d), show("en", d), show("??", d));
const dates = [d, new Date(2026, 0, 2)];
console.log(dates.map(x => x.toLocaleDateString("fr-FR")).join(" "));
`;

const ZONES = `function at(l: string, d: Date, zone: string): string {
  try { return d.toLocaleString(l, { dateStyle: "short", timeStyle: "medium", timeZone: zone }); } catch (e) { return \`\${(e as Error).name}: \${(e as Error).message}\`; }
}
const zone = "Africa/Kinshasa";
const times: double[] = [0.0, 1800000000000, 1774745999000, 1774746000000, -300000000000, 1950000000000, 2500000000000, -5000000000000];
for (const t of times) {
  const d = new Date(t);
  for (const z of [zone, "Europe/Paris", "america/new_york", "Asia/Kolkata", "UTC", "+01:30", "-0330", "+05", "Foo/Bar", "+25:00", "", "US/Pacific", "Asia/Calcutta", "Etc/GMT+5"]) console.log(z, at("fr-FR", d, z));
}
const d = new Date(1800000000000);
console.log(d.toLocaleDateString("fr-FR", { timeZone: "Africa/Kinshasa", weekday: "long", hour: "2-digit", minute: "2-digit" }), zone.length);
`;

const ASYNC = `async function stamp(zone: string): Promise<string> { await new Promise(r => setTimeout(r, 1)); return new Date(1.8e12).toLocaleString("fr-FR", { timeZone: zone }); }
export async function main(): Promise<void> {
  console.log(await stamp("Europe/Paris"));
  try { console.log(await stamp("bad")); } catch (e) { console.log((e as Error).message); }
  const all = await Promise.all(["UTC", "Asia/Tokyo"].map(z => stamp(z))); console.log(all.join(" / "));
}
`;

describe.skipIf(!hasRustc())("dates in a language: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-date-locales-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const lines = (text: string): string[] => text.replace(/\r/g, "").split("\n");

  it.each([["every option", everyOption()], ["places", PLACES]])("prints what Node.js prints: %s", async (name, source) => {
    const file = join(dir, name.replace(" ", "-") + ".ts");
    writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { maxBuffer: 1 << 24 });
    const native = compileAndRun(source);
    expect(native.code).toBe(0);
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
  }, 300_000);

  it("stops the program for an unknown language that nothing catches", () => {
    const result = compileAndRun('function show(l: string): string { return new Date(0).toLocaleDateString(l); }\nconsole.log(show("de-DE"));\n');
    expect(result.code).toBe(101);
    expect(result.stderr).toContain("rust-ts has no tables for the language de-DE yet");
  }, 120_000);

  it.each([["example", ""], ["zones", ZONES], ["async", ASYNC]])("prints what Node.js prints, with time zones: %s", async (name, source) => {
    const file = name === "example" ? "examples/dateTexts.ts" : join(dir, name + ".ts"), exe = join(dir, name + ".exe");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, name === "async" ? ["--import", "tsx", "examples/async/run.mjs", file] : ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(lines(native.stdout)).toEqual(lines(node.stdout));
  }, 600_000);
});
