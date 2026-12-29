// npm run bench:http: the server of this folder compiled by rust-ts, the same server written by
// hand with Axum, and Node.js with Express.
//
//   npm run bench:http              every route
//   npm run bench:http -- --save    then rewrite bench/http/RESULTS.md
//
// Each route is loaded for a moment on each server in turn, several times. The ratio compares the
// runs that follow each other, and the median counts.
// The servers and the load share the processor: the numbers compare the servers with each other,
// they are not what one machine can serve.
import { execFile, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";

// The ratio of a route changes by about 3% from one measure to the next.
const LIMIT = 0.9;
const RUNS = 7;
const MILLISECONDS = 500;
// Few enough for the processor to keep its speed: at full load, a laptop slows down within seconds.
const CONNECTIONS = 8;
const ROUTES = [
  { name: "text", method: "GET", path: "/hello", status: 200 },
  { name: "one object", method: "GET", path: "/products/50", status: 200 },
  { name: "100 objects", method: "GET", path: "/products", status: 200 },
  { name: "JSON body", method: "POST", path: "/orders", status: 201, body: '{"product":7,"count":2}' },
  { name: "async file", method: "GET", path: "/note", status: 200 },
];

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(dirname(here));
const out = join(tmpdir(), "rust-ts-bench", "http");
const suffix = process.platform === "win32" ? ".exe" : "";

const save = process.argv.includes("--save");

async function buildAll() {
  const project = join(out, "generated"), hand = join(out, "hand");
  mkdirSync(join(hand, "src"), { recursive: true });
  await exec(process.execPath, ["--import", "tsx", join(root, "src", "index.ts"), "cargo", join(here, "server.ts"), "-o", project], { cwd: root });
  // The same crates and profile, and the Json type of Axum.
  const manifest = readFileSync(join(project, "Cargo.toml"), "utf8");
  if (!manifest.includes('"http1"]')) throw new Error("unexpected manifest");
  writeFileSync(join(hand, "Cargo.toml"), manifest.replace('"http1"]', '"http1", "json"]').replace('tokio = { version = "1", features = [', 'tokio = { version = "1", features = ["macros", '));
  copyFileSync(join(here, "rust", "server.rs"), join(hand, "src", "main.rs"));
  const exes = {};
  // One after the other: both write to the same target folder.
  for (const [key, dir] of [["rustTs", project], ["hand", hand]]) {
    await exec("cargo", ["build", "--release", "--quiet", "--target-dir", join(out, "target-" + key)], { cwd: dir });
    exes[key] = join(out, key + suffix);
    copyFileSync(join(out, "target-" + key, "release", "rust_ts_app" + suffix), exes[key]);
  }
  exes.load = join(out, "load" + suffix);
  await exec("rustc", [join(here, "rust", "load.rs"), "--edition=2021", "-O", "-o", exes.load]);
  return exes;
}

const freePort = () => new Promise(resolve => {
  const server = createServer().listen(0, () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

async function start(command, args) {
  const port = await freePort();
  const child = spawn(command, args, { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", text => { if (String(text).includes("ready")) resolve(); });
    child.on("exit", code => reject(new Error(`${command} stopped (${code})`)));
  });
  return { port, child };
}

/** What a route answers, to check that the three servers do the same work. */
async function answer({ port }, route) {
  const reply = await fetch(`http://127.0.0.1:${port}${route.path}`, {
    method: route.method, body: route.body, headers: route.body ? { "content-type": "application/json" } : {},
  });
  const text = await reply.text();
  const type = reply.headers.get("content-type");
  return [reply.status, type.split(";")[0], type.includes("json") ? JSON.parse(text) : text];
}

const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];

console.log("compiling...");
const exes = await buildAll();
const servers = {};
const rows = [];
try {
  servers.rustTs = await start(exes.rustTs, []);
  servers.hand = await start(exes.hand, []);
  servers.node = await start(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "bench/http/server.ts"]);
  for (const route of ROUTES) {
    const expected = await answer(servers.node, route);
    for (const key of ["rustTs", "hand"]) {
      const found = await answer(servers[key], route);
      if (!isDeepStrictEqual(found, expected)) throw new Error(`${route.path}: ${key} answers ${JSON.stringify(found)} instead of ${JSON.stringify(expected)}`);
    }
    const seen = { rustTs: [], hand: [], node: [] };
    for (let i = 0; i < RUNS; i++) {
      const order = i % 2 ? ["hand", "rustTs"] : ["rustTs", "hand"];
      for (const key of i < 2 ? [...order, "node"] : order) {
        const args = [servers[key].port, CONNECTIONS, MILLISECONDS, route.method, route.path, route.status, ...(route.body ? [route.body] : [])];
        const { stdout } = await exec(exes.load, args.map(String));
        seen[key].push(stdout.trim().split(" ").map(Number));
      }
    }
    const row = { route };
    for (const key of Object.keys(seen)) row[key] = [0, 1, 2].map(i => median(seen[key].map(values => values[i])));
    row.ratio = median(seen.rustTs.map((values, i) => values[0] / seen.hand[i][0]));
    rows.push(row);
    const show = ([rate, p50, p99]) => `${String(rate).padStart(6)}/s (${p50} µs, 99%: ${p99} µs)`;
    console.log(`${route.name.padEnd(12)} rust-ts ${show(row.rustTs)}   Axum ${show(row.hand)}   ratio ${row.ratio.toFixed(2)}   Node.js ${show(row.node)}`);
  }
} finally {
  for (const { child } of Object.values(servers)) {
    child.removeAllListeners("exit");
    child.kill();
  }
}

if (save) {
  const cells = ([rate, , p99]) => `${rate} | ${p99}`;
  writeFileSync(join(here, "RESULTS.md"), [
    "# HTTP benchmark results",
    "",
    `Written by \`npm run bench:http -- --save\`: ${CONNECTIONS} connections, the load on the same machine as the servers.`,
    "Each server has its requests per second, and the time under which 99% of the responses arrive, in microseconds.",
    "The ratio compares the requests per second of rust-ts with those of the server written by hand with Axum: above 1, rust-ts is faster.",
    "Node.js runs JavaScript on one core, and the two others use all of them.",
    "",
    `${new Date().toISOString().slice(0, 10)}, Node.js ${process.versions.node}, ${cpus()[0].model.trim()}, ${process.platform}.`,
    "",
    "| Route | rust-ts | 99% | Axum | 99% | Ratio | Node.js | 99% |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...rows.map(row => `| ${row.route.name} | ${cells(row.rustTs)} | ${cells(row.hand)} | ${row.ratio.toFixed(2)} | ${cells(row.node)} |`),
    "",
  ].join("\n"));
}
const slow = rows.filter(row => row.ratio < LIMIT);
if (slow.length) {
  console.error(`more than 10% slower than the server written by hand: ${slow.map(row => row.route.name).join(", ")}`);
  process.exit(1);
}
