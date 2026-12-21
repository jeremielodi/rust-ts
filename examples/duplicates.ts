// Step 12: detect duplicates with a Set.

/** Words that appear more than once, in order of their second occurrence. */
function duplicates(words: string[]): string[] {
  let seen = new Set<string>();
  let repeated: string[] = [];
  for (const word of words) {
    if (seen.has(word)) {
      repeated.push(word);
    } else {
      seen.add(word);
    }
  }
  return repeated;
}

function main(): void {
  const words = ["a", "b", "a"];
  let unique = new Set<string>();
  for (const word of words) {
    unique.add(word);
  }
  console.log("distinct words:", unique.size);
  console.log("contains b:", unique.has("b"));
  console.log("duplicates:", duplicates(words).join(", "));

  // delete reports whether the word was present.
  console.log("removed a:", unique.delete("a"), "removed z:", unique.delete("z"));
  console.log("left:", unique.size);
}
