// text.normalize(form): the same letter can be written in two ways in Unicode.

const COMBINING = /[\u0300-\u036f]/g;

/** "Élodie" → "Elodie": NFD separates each letter from its accent. */
function withoutAccents(text: string): string {
  return text.normalize("NFD").replace(COMBINING, "");
}

/** "Été à Zürich" → "ete-a-zurich" */
function slug(title: string): string {
  return withoutAccents(title).toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

/** A search that ignores accents and capital letters. */
function search(names: string[], text: string): string[] {
  const wanted = withoutAccents(text).toLowerCase();
  return names.filter(name => withoutAccents(name).toLowerCase().includes(wanted));
}

function main(): void {
  const names: string[] = ["Élodie", "Zoë", "François", "Eloi"];
  console.log(search(names, "elo").join(", "));
  console.log(search(names, "FRANÇ").join(", "));
  console.log(slug("Été à Zürich"));

  // An "é" of one character, and an "e" followed by an accent.
  const typed: string = "cafe\u0301";
  console.log(typed === "café", typed.normalize() === "café", typed.length, typed.normalize().length);
  // NFKC also replaces the ligatures and the exponents.
  console.log("ﬁn x²".normalize("NFKC"));
}
