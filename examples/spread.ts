// Object spread: copies of records with some fields changed, as a Node.js backend writes them.
// Node.js: node --import tsx examples/spread.ts
// Native:  rust-ts run examples/spread.ts

interface Supplier {
  id: int;
  name: string;
  city: string;
  note?: string;
}

/** A supplier as the API shows it: its fields and a label. */
interface SupplierView {
  id: int;
  name: string;
  city: string;
  note?: string;
  label: string;
}

function rename(supplier: Supplier, name: string): Supplier {
  // The same type: the other fields are those of `supplier`.
  return { ...supplier, name };
}

function view(supplier: Supplier): SupplierView {
  return { ...supplier, label: `${supplier.name} (${supplier.city})` };
}

function annotate(supplier: Supplier, note: string | undefined, urgent: boolean): Supplier {
  return {
    ...supplier,
    // Only when a note is given.
    ...(note !== undefined && { note }),
    ...(urgent && { city: supplier.city.toUpperCase() }),
  };
}

function withDefaults(supplier: Supplier): Supplier {
  // The note of `supplier` replaces the default one, unless it has none.
  return { note: "none", ...supplier };
}

const first: Supplier = { id: 1, name: "Atlas", city: "Lyon" };
const renamed = rename(first, "Atlas Group");
console.log(renamed.name, renamed.city, first.name);

const shown = view(renamed);
console.log(shown.label, shown.id, shown.name, shown.city, shown.note ?? "-");

const noted = annotate(first, "pays late", true);
console.log(noted.city, noted.note ?? "-");
const plain = annotate(first, undefined, false);
console.log(plain.city, plain.note ?? "-");

console.log(withDefaults(first).note ?? "-", withDefaults(noted).note ?? "-");

const copy = { ...first };
console.log(copy.name === first.name, copy.id);
