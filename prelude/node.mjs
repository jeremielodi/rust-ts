// rust-ts for Node.js: the functions that rust-ts adds to JavaScript, so that the same program
// runs under Node.js and natively, with the same output.
//   node --import tsx --import rust-ts/prelude/node.mjs app.ts

import { spawnSync } from "node:child_process";
import Module from "node:module";

// Ordered list patterns. Only the selected arm runs.
const ANY = Symbol("_"), REST = Symbol("rest"), TEST = Symbol("test");
// range(1, 9) and oneOf([1, 2]) without an arm: a part of a like pattern.
const matcher = (test, arm) => ({ test: value => test(value) && (!arm?.guard || arm.guard(value)), arm, [TEST]: test });
const fits = (pattern, value) => {
  if (pattern === ANY) return true;
  if (Array.isArray(pattern)) {
    if (!Array.isArray(value)) return false;
    const at = pattern.indexOf(REST);
    if (at < 0) return pattern.length === value.length && pattern.every((p, i) => fits(p, value[i]));
    const gap = value.length - pattern.length + 1;
    return gap >= 0 && pattern.every((p, i) => i === at || fits(p, value[i < at ? i : i + gap - 1]));
  }
  if (pattern?.[TEST]) return pattern[TEST](value);
  if (pattern !== null && typeof pattern === "object") return value !== undefined && Object.entries(pattern).every(([key, p]) => fits(p, value[key]));
  return pattern === value;
};
const patterns = {
  _: ANY,
  rest: REST,
  like: (pattern, arm) => matcher(value => fits(pattern, value), arm),
  range: (first, last, arm) => matcher(value => first <= value && value <= last, arm),
  oneOf: (options, arm) => matcher(value => options.includes(value), arm),
  when: (guard, arm) => Object.assign(value => arm(value), { guard }),
  otherwise: arm => matcher(() => true, arm),
  match(value, cases) {
    for (const entry of cases) if (entry.test(value)) return entry.arm(value);
    throw new Error("non-exhaustive match");
  },
};
// JavaScript exposes length only. Reserving space must not create holes.
function withCapacity(capacity) {
  if (!Number.isInteger(capacity) || capacity < 0) throw new RangeError("invalid array capacity");
  return [];
}
class MaybeUninit {
  #state = "empty";
  #value;
  write(value) {
    if (this.#state !== "empty") throw new Error("MaybeUninit already written");
    this.#value = value;
    this.#state = "ready";
  }
  assumeInit() {
    if (this.#state !== "ready") throw new Error("MaybeUninit requires a fresh write");
    this.#state = "consumed";
    const value = this.#value;
    this.#value = undefined;
    return value;
  }
}
function runProcess(program, args = [], input = "") {
  try {
    const out = spawnSync(program, args, { input, encoding: "utf8", shell: false, windowsHide: true, maxBuffer: Infinity });
    if (out.error) throw out.error;
    return { status: out.status ?? -1, ok: out.status === 0, stdout: out.stdout, stderr: out.stderr, error: "" };
  } catch (err) {
    return { status: -1, ok: false, stdout: "", stderr: "", error: err.message };
  }
}
function waitForSignal(signal, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (signal !== "SIGINT" && signal !== (process.platform === "win32" ? "SIGBREAK" : "SIGTERM"))
      return reject(new Error("unsupported signal " + signal));
    function received() {
      clearTimeout(timer);
      resolve(true);
    }
    process.once(signal, received);
    const timer = setTimeout(() => {
      process.removeListener(signal, received);
      resolve(false);
    }, Math.max(0, timeoutMs));
  });
}
for (const [name, value] of Object.entries({ ...patterns, withCapacity, MaybeUninit, runProcess, waitForSignal })) {
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

// xs.subarray(start, end): a view of an array, as the subarray of typed arrays. Reads and writes
// go to the array; the length is fixed (rust-ts refuses push and the like at compile time).
if (!Object.hasOwn(Array.prototype, "subarray")) {
  Object.defineProperty(Array.prototype, "subarray", {
    configurable: true,
    writable: true,
    value: function subarray(start = 0, end = this.length) {
      const source = this;
      const length = source.length;
      const bound = (i) => {
        const n = Math.trunc(i);
        return n < 0 ? Math.max(length + n, 0) : Math.min(n, length);
      };
      const from = bound(start);
      const size = Math.max(bound(end), from) - from;
      const index = (key) => {
        if (typeof key !== "string") return -1;
        const n = Number(key);
        return Number.isInteger(n) && n >= 0 && String(n) === key ? n : -1;
      };
      const fixed = () => {
        throw new TypeError("a subarray has a fixed length");
      };
      return new Proxy([], {
        get(target, key, receiver) {
          if (key === "length") return size;
          const i = index(key);
          if (i >= 0) return i < size ? source[from + i] : undefined;
          return Reflect.get(target, key, receiver);
        },
        set(target, key, value) {
          const i = index(key);
          if (i >= 0 && i < size) {
            source[from + i] = value;
            return true;
          }
          return fixed();
        },
        has(target, key) {
          const i = index(key);
          return i >= 0 ? i < size : Reflect.has(target, key);
        },
        deleteProperty: fixed,
        defineProperty: fixed,
        ownKeys() {
          return [...Array.from({ length: size }, (_, i) => String(i)), "length"];
        },
        getOwnPropertyDescriptor(target, key) {
          if (key === "length") return { value: size, writable: false, enumerable: false, configurable: false };
          const i = index(key);
          if (i >= 0 && i < size) return { value: source[from + i], writable: true, enumerable: true, configurable: true };
          return undefined;
        },
      });
    },
  });
}

// drop(x): releases a resource declared with const now. A `using` would call its method again at the
// end of its block (JavaScript reads the method at the declaration): declare the value with const.
globalThis.drop ??= value => { value?.[Symbol.dispose]?.(); };

// sheet.addChart(...) and sheet.addPivotTable(...) of rust-ts: exceljs has neither, so the workbook is written without them. The
// worksheets get the method when the program loads exceljs, and other programs do not load it.
const loadModule = Module._load;
Module._load = function (request, ...rest) {
  const loaded = Reflect.apply(loadModule, this, [request, ...rest]);
  if (typeof loaded === "function" && loaded.name === "Worksheet" && loaded.prototype.addTable && !loaded.prototype.addChart) {
    loaded.prototype.addChart = function addChart() { warnOnce("sheet.addChart: Node.js writes the workbook without its charts"); };
    loaded.prototype.addPivotTable = function addPivotTable() { warnOnce("sheet.addPivotTable: Node.js writes the workbook without its pivot tables"); };
  }
  return loaded;
};
const warned = new Set();
function warnOnce(message) {
  if (!warned.has(message)) console.warn(`rust-ts: ${message}`);
  warned.add(message);
}
