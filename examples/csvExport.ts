// CSV texts, with the npm API of papaparse: an export for Excel, then an import.
// Run: rust-ts run examples/csvExport.ts
import Papa from "papaparse";

interface Line { name: string; quantity: int; price: double; note?: string }

const lines: Line[] = [
  { name: "Tea; green", quantity: 3, price: 2.5 },
  { name: 'Cup "blue"', quantity: 1, price: 12.25, note: "fragile" },
];

// An optional field can be absent from the first row: the columns are named.
console.log(Papa.unparse(lines, { columns: ["name", "quantity", "price", "note"] }));

// Other titles, the separator of Excel in French, and the mark that gives it the accents.
const rows = lines.map(l => [l.name, l.price.toFixed(2).replace(".", ",")]);
const text = Papa.BYTE_ORDER_MARK + Papa.unparse({ fields: ["Désignation", "Prix"], data: rows }, { delimiter: ";" });
console.log(text.length);

// A text that starts a formula in a spreadsheet stays a text.
console.log(Papa.unparse([["=1+1", "+33 1"]], { escapeFormulae: true }));

function load(csv: string): Line[] {
  const result = Papa.parse<Line>(csv, { header: true, skipEmptyLines: true, dynamicTyping: { quantity: true, price: true } });
  for (const e of result.errors) console.log(`row ${e.row ?? 0}: ${e.message}`);
  return result.data;
}

// The separator and the line ends are found in the text.
for (const l of load('name;quantity;price\r\n"Tea; green";3;2.5\r\nCup;1;12.25\r\n')) console.log(l.name, (l.quantity as double) * l.price);

// Without an interface: the names of the columns are keys.
const users = Papa.parse<Record<string, string>>(" Name ,City\nAnn,Paris\nBob", { header: true, transformHeader: h => h.trim().toLowerCase() });
for (const u of users.data) console.log(u["name"], u["city"] ?? "-");
console.log(users.errors.map(e => e.code).join(), users.meta.delimiter);
