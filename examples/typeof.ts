// typeof, known at compile time: each value has a static type, so the text of typeof follows
// from it. Only an optional value is tested at run time (present or not).

enum Level { Low, High }
enum Color { Red = "red", Blue = "blue" }

interface Item {
  name: string;
  price: double;
  note?: string;
}

// The branch for numbers is the only one that can run: the other one is dropped.
function describe(value: double): string {
  if (typeof value === "number") {
    return `number ${value}`;
  }
  return "something else";
}

// An optional value: typeof tells whether it is there.
function noteOf(item: Item): string {
  const note = item.note;
  if (typeof note === "string") {
    return `note: ${note.toUpperCase()}`;
  } else if (typeof note === "undefined") {
    return "no note";
  }
  return "never";
}

function label(text: string | undefined): string {
  if (typeof text === "undefined") return "(none)";
  return text;
}

export function main(): void {
  const count = 3;
  const ratio: double = 0.5;
  const title = "rust-ts";
  const ready = true;
  const tags: string[] = ["a", "b"];
  const prices = new Map<string, double>();
  const level = Level.High;
  const color = Color.Blue;
  const item: Item = { name: "pen", price: 1.5 };
  const noted: Item = { name: "ink", price: 4.25, note: "blue" };
  const twice = (n: number): number => n * 2;

  // typeof as a value.
  console.log(typeof count, typeof ratio, typeof title, typeof ready);
  console.log(typeof tags, typeof prices, typeof item, typeof twice);
  console.log(typeof level, typeof color);
  console.log(typeof item.note, typeof noted.note);
  const kind = typeof noted.note;
  console.log(`kind: ${kind}`);

  // Comparisons, folded into constants.
  console.log(typeof count === "number", typeof title !== "string", "boolean" === typeof ready);
  console.log(typeof tags === "object", typeof twice === "function", typeof color === "string");
  console.log(typeof count === typeof ratio);

  // With other tests.
  if (typeof count === "number" && count > 2) console.log("more than two");
  if (typeof title === "number" || title.length > 3) console.log("long title");
  if (!(typeof ready === "boolean")) console.log("never printed");
  console.log(typeof ratio === "number" ? ratio * 2 : 0.0);

  // Optional values: tested at run time.
  for (const it of [item, noted]) {
    console.log(it.name, it.price, noteOf(it), typeof it.note === "string" ? "noted" : "plain");
    if (typeof it.note !== "undefined") console.log("has a note");
  }
  console.log(label(undefined), label("given"));

  console.log(describe(ratio));
}
