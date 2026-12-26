// new RegExp: patterns built from constants are compiled once, when the program is compiled;
// a pattern built from data is translated when the program runs, and an invalid one throws
// a SyntaxError that try/catch catches.
// Node.js: node --import tsx examples/async/run.mjs examples/patterns.ts

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

interface Route {
  pattern: RegExp;
  table: string;
}

// Known texts only: each pattern is a static of the program.
const ROUTES: Route[] = [
  { pattern: new RegExp(`^/users/(${UUID})(/|$)`, "i"), table: "users" },
  { pattern: new RegExp(`^/orders/(\\d+)$`), table: "orders" },
  { pattern: new RegExp("^/health$"), table: "none" },
];

function tableOf(path: string): string {
  for (const route of ROUTES) {
    const m = path.match(route.pattern);
    if (m) return m.length > 1 ? `${route.table} ${m[1]}` : route.table;
  }
  return "unknown";
}

// A search term matches itself: its special characters are escaped.
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function search(names: string[], term: string): string[] {
  const re = new RegExp(escapeRegExp(term), "i");
  return names.filter(name => re.test(name));
}

// A pattern typed by a user: invalid ones are reported, as Node.js reports them.
function tryPattern(pattern: string, flags: string): string {
  try {
    const re = new RegExp(pattern, flags);
    return `${"Order 66, order 67".replace(re, "#")}`;
  } catch (e) {
    return `${e}`;
  }
}

export function main(): void {
  console.log(tableOf("/users/3F2504E0-4F89-11D3-9A0C-0305E82C3301/edit"));
  console.log(tableOf("/orders/42"), "|", tableOf("/health"), "|", tableOf("/orders/x"));
  console.log(search(["a.b", "axb", "A.B", "price (USD)"], "a.b").join(", "));
  console.log(search(["a.b", "axb", "A.B", "price (USD)"], "(usd)").join(", "));
  const tries: [string, string][] = [["\\d+", "g"], ["order", "gi"], ["(", ""], ["[z-a]", ""], ["*", ""], ["x", "gg"]];
  for (const [pattern, flags] of tries) {
    console.log(`/${pattern}/${flags} →`, tryPattern(pattern, flags));
  }
  // The same pattern again is not compiled again.
  let found = 0;
  for (let i = 0; i < 1000; i++) {
    if (new RegExp(`^item-${i % 10}$`).test("item-3")) found++;
  }
  console.log(found);
}
