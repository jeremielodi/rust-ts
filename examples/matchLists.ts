// node --import tsx --import ./prelude/node.mjs examples/matchLists.ts
function score(n: int): int {
  return match(n, [
    range(-9, -1, x => -x),
    range(1, 9, x => x),
    oneOf([10, 20], x => x * 2),
    otherwise(() => 0),
  ]);
}

function label(text: string): string {
  return match(text, [
    oneOf(["open", "closed"], state => state),
    otherwise(() => "unknown"),
  ]);
}

for (const n of [-10, -9, -1, 0, 1, 9, 10, 15, 20]) console.log(score(n));
console.log(label("open"), label("closed"), label("idle"));
