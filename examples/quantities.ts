// Numbers read from text, as a backend reads its query strings, forms and settings.

interface Page {
  page: double;
  limit: double;
}

// ?page=2&limit=50: a missing, empty or invalid value takes the default.
function readPage(page: string | undefined, limit: string | undefined): Page {
  return {
    page: Number.parseInt(page ?? "") || 1,
    limit: Math.min(Number.parseInt(limit ?? "") || 20, 100),
  };
}

// "12.50 €": parseFloat reads the number at the start, Number the whole text.
function price(text: string): double {
  return parseFloat(text) || 0;
}

export function main(): void {
  const queries: [string, string][] = [["2", "50"], ["", "500"], ["abc", "10x"], ["  3 ", "0"]];
  for (const [page, limit] of queries) {
    const p = readPage(page, limit);
    console.log(`page ${p.page}, limit ${p.limit}`);
  }
  console.log(readPage(undefined, undefined).limit);
  for (const text of ["12.50 €", "€12", "1e3", ".5", "-0.25kg"]) {
    console.log(text, price(text), Number(text));
  }
  // Hexadecimal colors and binary flags.
  console.log(Number.parseInt("ff", 16), Number("0x1F"), Number.parseInt("101", 2), Number(" 42 "), Number(""));
  const port = Number(process.env.RUST_TS_EXAMPLE_PORT) || 3000;
  console.log(`port ${port}`);
}
