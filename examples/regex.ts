// Regular expressions: checks, clean-ups, escapes and parsing, as a backend writes them.
// Each literal is translated to the Rust regex crate when the program is compiled, and
// compiled once, the first time it runs.
// Node.js: node --import tsx examples/async/run.mjs examples/regex.ts

// A module constant: its static compiles the pattern.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HTML = new Map<string, string>([["&", "&amp;"], ["<", "&lt;"], [">", "&gt;"], ['"', "&quot;"], ["'", "&#39;"]]);

function isIsoDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text);
}

// Spaces, tabs and line breaks become one space.
function normalize(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function safeFileName(name: string): string {
  return name.replace(/[^\w.-]+/g, "_");
}

// A LIKE pattern matches the text itself: \, % and _ are escaped.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, c => "\\" + c);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => HTML.get(c) ?? c);
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function snakeCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

// The number of matches of any pattern.
function count(pattern: RegExp, text: string): number {
  return (text.match(pattern) ?? []).length;
}

// key = value lines; the others are skipped.
function settings(text: string): string[] {
  let found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/);
    if (m) found.push(`${m[1]}=${m[2]}`);
  }
  return found;
}

export function main(): void {
  console.log(isIsoDate("2026-12-26"), isIsoDate("26/12/2026"));
  console.log(UUID.test("3F2504E0-4F89-11D3-9A0C-0305E82C3301"), UUID.test("3f2504e0"));
  console.log(`[${normalize("  monthly \t report\n\n2026  ")}]`);
  console.log(safeFileName("Final report (v2).pdf"), safeFileName("café 2026/notes.txt"));
  console.log(escapeLike("50%_off\\"));
  console.log(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`));
  console.log([csvCell("plain"), csvCell("a,b"), csvCell('say "hi"')].join(";"));
  console.log(snakeCase("createdAt"), snakeCase("userID2Name"));

  // Groups: by number, by name, and every match with the g flag.
  console.log("2026-12-26".replace(/(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1"));
  console.log("2026-12-26".replace(/(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})/, "$<day>.$<month>.$<year>"));
  console.log((("Ship #42 and #7, not 9".match(/#\d+/g)) ?? []).join(" "));
  const order = "order 2026-0042 paid".match(/(\d{4})-(\d+)/);
  if (order) console.log(order[0], order[1], order[2]);
  console.log("John Smith".replace(/(\w+)\s+(\w+)/, (whole, first, last) => `${last.toUpperCase()}, ${first}`));
  console.log(count(/[aeiouy]/gi, "Rust and TypeScript"), count(/x/g, "none"));

  // Splitting: around commas with spaces, and lines of a text from Windows or Unix.
  console.log("a, b ,c,, d".split(/\s*,\s*/).join("|"));
  console.log(settings("# comment\r\nhost = example.org\nport=5432\r\n\nname = rust-ts  ").join(" "));
  console.log("x1y22z".split(/(\d+)/).join("|"));
  console.log("Price: €12.50".search(/\d/), "none".search(/\d/));
}
