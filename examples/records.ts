// Objects used as dictionaries (Record<string, T>), and Object.keys / values / entries / assign.

interface Product {
  id: int;
  name: string;
  category: string;
  note?: string;
}

interface Totals {
  stock: int;
  orders: int;
}

// The products of each category: a Record filled key by key.
function byCategory(products: Product[]): Record<string, string[]> {
  let groups: Record<string, string[]> = {};
  for (const p of products) {
    let names = groups[p.category] ?? [];
    names.push(p.name);
    groups[p.category] = names;
  }
  return groups;
}

// The errors of a form, by field: an empty Record means a valid form.
function validate(p: Product, limits: Record<string, int>): Record<string, string> {
  let errors: Record<string, string> = {};
  if (p.name.length > (limits.name ?? 20)) errors.name = "tooLong";
  if (p.id <= 0) errors.id = "invalid";
  if ("note" in p && (p.note ?? "").length > (limits.note ?? 50)) errors.note = "tooLong";
  return errors;
}

export function main(): void {
  const products: Product[] = [
    { id: 1, name: "Pen", category: "office" },
    { id: 2, name: "Desk", category: "furniture", note: "oak" },
    { id: 3, name: "Stapler", category: "office" },
  ];
  for (const [category, names] of Object.entries(byCategory(products))) {
    console.log(`${category}: ${names.join(", ")}`);
  }

  // Integer keys come first, in increasing order, as in JavaScript.
  let stock: Record<string, int> = { pens: 12 };
  stock["10"] = 3;
  stock["2"] = 7;
  stock.desks = 1;
  console.log(Object.keys(stock).join(" "), Object.values(stock).join(" "));
  delete stock.pens;
  console.log("pens" in stock, stock.pens ?? 0, Object.keys(stock).length);

  const limits: Record<string, int> = { name: 5 };
  let draft: Product = { id: 0, name: "Bookshelf", category: "furniture" };
  const errors = validate(draft, limits);
  console.log(Object.keys(errors).length > 0, Object.entries(errors).map(([field, error]) => `${field}=${error}`).join("&"));

  // Object.assign copies the fields given; Object.keys lists the fields that are set.
  Object.assign(draft, { id: 4, note: "pine" });
  console.log(Object.keys(draft).join(","), draft.id, draft.note ?? "");
  delete draft.note;
  console.log(Object.keys(draft).join(","));

  const totals: Totals = { stock: 23, orders: 5 };
  console.log(Object.values(totals).join("+"));
  const report: Record<string, double> = JSON.parse('{"march": 12.5, "1": 3, "april": 7}');
  console.log(Object.entries(report).map(([month, amount]) => `${month}:${amount}`).join(" "));
}
