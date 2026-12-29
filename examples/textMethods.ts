// The string methods that build a text from another one.

// "7" → "07"
function two(n: int): string {
  return `${n}`.padStart(2, "0");
}

function duration(seconds: int): string {
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

// In a replacement, `$&` is the text that was found and `$$` a dollar.
function mark(text: string, word: string, by: string): string {
  return text.replaceAll(word, by);
}

function row(name: string, price: int): string {
  return name.padEnd(8, ".") + `${price}`.padStart(5);
}

const path = "a/b/c";
console.log(path.replace("/", "."), path.replaceAll("/", "."), path);
console.log(duration(3725), duration(59));
console.log(mark("one two one", "one", "[$&]"), mark("5 EUR", "EUR", "$$"));
console.log(row("tea", 3));
console.log(row("coffee", 12));

const width = 14;
console.log("=".repeat(width));
console.log(`${"  left".trimStart()}|${"right  ".trimEnd()}|`);
