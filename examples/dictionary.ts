// Texts in the order of a dictionary, with localeCompare.
//   rust-ts run examples/dictionary.ts

interface Product {
  name: string;
  shelf: string;
}

let words: string[] = ["zebra", "Étage", "apple", "étage", "Banana", "eta", "œuf", "Oslo"];

// Accents and capitals come after the letters: "étage" is next to "eta", not after "zebra".
words.sort((a, b) => a.localeCompare(b));
console.log(words.join(" "));

// Without localeCompare, texts follow the codes of their characters.
words.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
console.log(words.join(" "));

// Two criteria: the second one decides when the first one gives 0.
let products: Product[] = [
  { name: "pencil", shelf: "B2" },
  { name: "eraser", shelf: "B10" },
  { name: "Pencil", shelf: "A1" },
];
products.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.shelf.localeCompare(b.shelf));
console.log(products.map(p => `${p.name} ${p.shelf}`).join(", "));

// numeric: B2 comes before B10.
products.sort((a, b) => a.shelf.localeCompare(b.shelf, undefined, { numeric: true }));
console.log(products.map(p => p.shelf).join(", "));

// A search that ignores accents and capitals.
const wanted = "ETAGE";
console.log(words.filter(w => w.localeCompare(wanted, "fr", { sensitivity: "base" }) === 0).length);

// Swedish puts å, ä and ö after z.
let cities: string[] = ["Örebro", "Ystad", "Åre", "Kiruna", "Ängelholm"];
cities.sort((a, b) => a.localeCompare(b, "sv-SE"));
console.log(cities.join(" "));
cities.sort((a, b) => a.localeCompare(b, "en-GB"));
console.log(cities.join(" "));
