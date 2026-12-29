// npm run bench: compares each program of this folder with the same program written by hand
// in Rust, and with Node.js.
//
//   npm run bench                  every program
//   npm run bench -- text maps     some programs
//   npm run bench -- --save        every program, then rewrite bench/RESULTS.md
//
// The hand-written programs are in bench/rust. Both Rust programs are compiled with the same options. Every program repeats its work and
// writes the time of each round, in milliseconds, on the error output. The fastest round
// counts: it is the one the rest of the machine disturbed least.
import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const LIMIT = 1.05;
const RUNS = 3;
const NODE_RUNS = 1;

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const out = join(tmpdir(), "rust-ts-bench");
const suffix = process.platform === "win32" ? ".exe" : "";
const cli = ["--import", "tsx", join(root, "src", "index.ts")];

const args = process.argv.slice(2);
const save = args.includes("--save");
const wanted = args.filter(arg => arg !== "--save");
const all = readdirSync(here).filter(file => file.endsWith(".ts")).map(file => file.slice(0, -3));
const unknown = wanted.filter(name => !all.includes(name));
if (unknown.length || (save && wanted.length)) {
  console.error(unknown.length ? `unknown program: ${unknown.join(", ")} (known: ${all.join(", ")})` : "--save measures every program: do not name any");
  process.exit(2);
}
const names = wanted.length ? wanted : all;

/** The hand-written program: rustc with the options of `rust-ts build`, or Cargo when it uses serde. */
async function buildHand(name) {
  const source = join(here, "rust", name + ".rs");
  const exe = join(out, name + "-hand" + suffix);
  if (!readFileSync(source, "utf8").includes("use serde::")) {
    const flags = ["opt-level=3", "codegen-units=1", "lto=fat", "panic=abort"].flatMap(flag => ["-C", flag]);
    await exec("rustc", [source, "--edition=2021", "--crate-name", "hand", ...flags, "-o", exe]);
    return exe;
  }
  // The project rust-ts writes for its own program: same crates, same profile.
  const project = join(out, name + "-hand-cargo");
  await exec(process.execPath, [...cli, "cargo", join(here, name + ".ts"), "-o", join(out, name + "-cargo")], { cwd: root });
  mkdirSync(join(project, "src"), { recursive: true });
  copyFileSync(join(out, name + "-cargo", "Cargo.toml"), join(project, "Cargo.toml"));
  writeFileSync(join(project, "src", "main.rs"), readFileSync(source));
  await exec("cargo", ["build", "--release", "--quiet", "--target-dir", join(out, "target")], { cwd: project });
  copyFileSync(join(out, "target", "release", "rust_ts_app" + suffix), exe);
  return exe;
}

async function buildGenerated(name) {
  const exe = join(out, name + suffix);
  // `build` writes the generated Rust next to its source: work on a copy, outside of the repository.
  const source = join(out, name + ".ts");
  copyFileSync(join(here, name + ".ts"), source);
  await exec(process.execPath, [...cli, "build", source, "-o", exe], { cwd: root });
  return exe;
}

/** One run: what the program prints, and its fastest round. */
function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", cwd: root });
  if (result.status !== 0) throw new Error(`${command} failed\n${result.stderr}`);
  const rounds = result.stderr.trim().split(/\s+/).map(Number);
  if (!rounds.every(Number.isFinite)) throw new Error(`${command} wrote no times: ${result.stderr}`);
  return { output: result.stdout, time: Math.min(...rounds) };
}

function measure(name, generated, hand) {
  const node = ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", `bench/${name}.ts`];
  const times = { rustTs: Infinity, hand: Infinity, node: Infinity };
  let expected;
  const add = (key, command, args) => {
    const { output, time } = run(command, args);
    expected ??= output;
    if (output !== expected) throw new Error(`${name}: ${key} prints another result\n${output}\ninstead of\n${expected}`);
    times[key] = Math.min(times[key], time);
  };
  for (let i = 0; i < NODE_RUNS; i++) add("node", process.execPath, node);
  // One after the other, and never in the same order twice in a row.
  // A difference above the limit, in either direction, needs more runs of both programs.
  const doubtful = () => Math.max(times.rustTs / times.hand, times.hand / times.rustTs) > LIMIT;
  for (let i = 0; i < RUNS || (i < 3 * RUNS && doubtful()); i++) {
    const pair = [() => add("rustTs", generated, []), () => add("hand", hand, [])];
    for (const step of i % 2 ? pair.reverse() : pair) step();
  }
  return { name, ...times, ratio: times.rustTs / times.hand };
}

mkdirSync(out, { recursive: true });
console.log(`compiling ${names.length * 2} programs...`);
const begin = performance.now();
const built = await Promise.all(names.map(async name => [name, await buildGenerated(name), await buildHand(name)]));
console.log(`compiled in ${Math.round((performance.now() - begin) / 1000)} s`);
const rows = [];
for (const [name, generated, hand] of built) {
  const row = measure(name, generated, hand);
  rows.push(row);
  console.log(`${name.padEnd(9)} rust-ts ${String(row.rustTs).padStart(5)} ms   Rust ${String(row.hand).padStart(5)} ms   ratio ${row.ratio.toFixed(2)}   Node.js ${String(row.node).padStart(5)} ms`);
}

if (save) {
  const rustc = (await exec("rustc", ["--version"])).stdout.trim().split(" ").slice(0, 2).join(" ");
  writeFileSync(join(here, "RESULTS.md"), [
    "# Benchmark results",
    "",
    "Written by `npm run bench -- --save`. Times are in milliseconds, for the fastest round.",
    "The ratio compares rust-ts with the hand-written Rust program: below 1, rust-ts is faster.",
    "",
    `${new Date().toISOString().slice(0, 10)}, ${rustc}, Node.js ${process.versions.node}, ${cpus()[0].model.trim()}, ${process.platform}.`,
    "",
    "| Program | rust-ts | Rust | Ratio | Node.js |",
    "|---|---:|---:|---:|---:|",
    ...rows.map(row => `| [${row.name}](${row.name}.ts) | ${row.rustTs} | ${row.hand} | ${row.ratio.toFixed(2)} | ${row.node} |`),
    "",
  ].join("\n"));
}
const slow = rows.filter(row => row.ratio > LIMIT);
if (slow.length) {
  console.error(`more than 5% slower than the hand-written Rust: ${slow.map(row => row.name).join(", ")}`);
  process.exit(1);
}
