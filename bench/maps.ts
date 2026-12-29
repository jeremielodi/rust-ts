// Map: counting words, and grouping numbers.

const ROUNDS = 4;

function words(count: int): string[] {
  let out: string[] = [];
  let state = 1;
  for (let i = 0; i < count; i++) {
    state = (state * 1103 + 12345) % 1000003;
    out.push(`word${state % 5000}`);
  }
  return out;
}

function countWords(list: string[]): Map<string, int> {
  let counts = new Map<string, int>();
  for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

function groups(count: int): int {
  let sums = new Map<int, int>();
  for (let i = 0; i < count; i++) {
    const key = (i * 7) % 10007;
    sums.set(key, (sums.get(key) ?? 0) + (i % 10));
  }
  let best = 0;
  for (let key = 0; key < 10007; key++) {
    const sum = sums.get(key) ?? 0;
    if (sum > best) best = sum;
  }
  return best;
}

export function main(): void {
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    const list = words(1000000);
    let most = 0;
    for (let i = 0; i < 5; i++) {
      const counts = countWords(list);
      most += counts.get("word42") ?? 0;
      most += counts.size;
    }
    const best = groups(5000000);
    console.error(Date.now() - start);
    console.log(most, best);
  }
}
