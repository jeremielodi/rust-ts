// Numbers written as text: toFixed, toLocaleString and Intl.NumberFormat.
//   rust-ts run examples/numberTexts.ts

interface Invoice {
  id: int;
  total: double;
  currency?: string;
}

const LANGUAGES: string[] = ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"];

// A format that several functions use.
const AMOUNT = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The language and the currency are known when the program runs.
function price(invoice: Invoice, language: string): string {
  return new Intl.NumberFormat(language, { style: "currency", currency: invoice.currency ?? "USD" }).format(invoice.total);
}

// An unknown currency is a RangeError.
function isCurrency(code: string): boolean {
  try {
    (0).toLocaleString("en-US", { style: "currency", currency: code });
    return true;
  } catch {
    return false;
  }
}

const invoices: Invoice[] = [
  { id: 1, total: 1234.5, currency: "EUR" },
  { id: 2, total: 2500000, currency: "CDF" },
  { id: 3, total: 1234.5, currency: "JPY" },
  { id: 4, total: -99.995 },
];
for (const invoice of invoices) {
  console.log(invoice.id, AMOUNT.format(invoice.total), LANGUAGES.map(l => price(invoice, l)).join(" | "));
}

// toFixed rounds the exact value of the double, toLocaleString its shortest text.
const x: double = 1.005;
console.log(x.toFixed(2), x.toLocaleString("en-US", { maximumFractionDigits: 2 }));
console.log((2.5).toFixed(0), (-1.45).toFixed(1), (1e21).toFixed(2));

const count: int = 1234567;
console.log(count.toLocaleString("en-US"), count.toFixed(2));
console.log((0.256).toLocaleString("fr-FR", { style: "percent", maximumFractionDigits: 1 }));
console.log((12.5).toLocaleString("en-US", { signDisplay: "always" }), (1234).toLocaleString("en-US", { useGrouping: false }));
console.log(isCurrency("CDF"), isCurrency("francs"));
