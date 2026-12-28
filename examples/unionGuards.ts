type Step = { kind: "more"; count: int } | { kind: "done"; total: int };

// An early return leaves only the "more" variant.
function value(s: Step): int {
  if (s.kind !== "more") return -1;
  return s.count;
}

function completed(s: Step): int {
  if (s.kind === "more") return -1;
  return s.total;
}

function both(s: Step): int {
  if (s.kind !== "more") return s.total;
  else return s.count;
}

// Each iteration checks the current variant, including after continue.
function run(n: int): int {
  let s: Step = { kind: "more", count: n };
  let acc = 0;
  while (s.kind !== "done") {
    acc += s.count;
    if (s.count === 0) {
      s = { kind: "done", total: acc };
      continue;
    }
    s = { kind: "more", count: s.count - 1 };
  }
  return completed(s);
}
const a: Step = { kind: "more", count: 3 };
const b: Step = { kind: "done", total: 8 };
console.log(value(a), value(b), completed(a), completed(b), both(a), both(b), run(4));
