interface Label { kind: "label"; text: string }
type State = Label | { kind: "count"; n: int } | { kind: "empty" };

function change(start: int): int {
  let s: State = { kind: "count", n: start };
  if (s.kind !== "count" || s.n < 0) return -1;
  s = { kind: "count", n: s.n + 1 };
  console.log(s.n);
  s = { kind: "label", text: "new" };
  console.log(s.text);
  s = { kind: "count", n: s.text.length };
  return s.n;
}

function reset(): int {
  let s: State = { kind: "label", text: "test" };
  if (s.kind === "label" && s.text.length > 0) {
    s = { kind: "count", n: s.text.length };
    return s.n;
  }
  return 0;
}

console.log(change(7), reset(), change(-1));
