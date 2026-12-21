// Step 12: count words with a Map.

function countWords(words: string[]): Map<string, int> {
  let counts = new Map<string, int>();
  for (const word of words) {
    // A missing word starts at zero.
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

function main(): void {
  const words = ["a", "b", "a"];
  const counts = countWords(words);
  console.log("a:", counts.get("a") ?? 0);
  console.log("b:", counts.get("b") ?? 0);
  console.log("c:", counts.get("c") ?? 0);
  console.log("distinct words:", counts.size);
}
