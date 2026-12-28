// rust-ts for Node.js: the functions that rust-ts adds to JavaScript, so that the same program
// runs under Node.js and natively, with the same output.
//   node --import tsx --import rust-ts/prelude/node.mjs app.ts

// Ordered list patterns. Only the selected arm runs.
const patterns = {
  range: (first, last, arm) => ({ test: value => first <= value && value <= last, arm }),
  oneOf: (options, arm) => ({ test: value => options.includes(value), arm }),
  otherwise: arm => ({ test: () => true, arm }),
  match(value, cases) {
    for (const entry of cases) if (entry.test(value)) return entry.arm(value);
    throw new Error("non-exhaustive match");
  },
};
for (const [name, value] of Object.entries(patterns)) {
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
