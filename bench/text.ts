// Text: building, splitting, changing case, replacing and comparing.

const ROUNDS = 4;

function sentence(count: int): string {
  const words = ["alpha", "beta", "gamma", "delta", "epsilon"];
  let text = "";
  for (let i = 0; i < count; i++) {
    if (i > 0) text += " ";
    text += words[i % 5];
    text += `${i % 97}`;
  }
  return text;
}

function initials(text: string): string {
  let out = "";
  for (const word of text.split(" ")) {
    if (word.startsWith("a") || word.endsWith("7")) out += word.toUpperCase();
    else if (word.includes("mm")) out += word.replace("mm", "m");
  }
  return out;
}

function isPalindrome(chars: string[]): boolean {
  let left = 0;
  let right = chars.length - 1;
  while (left < right) {
    if (chars[left] !== chars[right]) return false;
    left += 1;
    right -= 1;
  }
  return true;
}

function palindromes(limit: int): int {
  let count = 0;
  for (let i = 0; i < limit; i++) {
    if (isPalindrome(`${i}`.split(""))) count += 1;
  }
  return count;
}

export function main(): void {
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const text = sentence(100000);
      total += initials(text).length;
      total += text.replaceAll("beta", "b").length;
    }
    total += palindromes(300000);
    console.error(Date.now() - start);
    console.log(total);
  }
}
