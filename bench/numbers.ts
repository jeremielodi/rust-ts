// Integers: a prime sieve, Collatz sequences and a rolling hash.

const ROUNDS = 4;

function primes(limit: int): int {
  let composite = new Array<boolean>(limit + 1).fill(false);
  let count = 0;
  for (let i = 2; i <= limit; i++) {
    if (composite[i]) continue;
    count += 1;
    for (let j = i * 2; j <= limit; j += i) composite[j] = true;
  }
  return count;
}

function collatz(limit: int): int {
  let longest = 0;
  for (let start = 1; start < limit; start++) {
    let n: long = start as long;
    let steps = 0;
    while (n !== 1) {
      if (n % 2 === 0) n = n / 2;
      else n = n * 3 + 1;
      steps += 1;
    }
    if (steps > longest) longest = steps;
  }
  return longest;
}

function mix(rounds: int): int {
  let state = 7;
  let sum = 0;
  for (let i = 0; i < rounds; i++) {
    state = (state * 1103 + 12345) % 65536;
    if (state > 30000) sum = (sum + state) % 1000003;
    else sum = (sum ^ i) % 1000003;
  }
  return sum;
}

export function main(): void {
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    const result = primes(3000000) + collatz(300000) + mix(30000000);
    console.error(Date.now() - start);
    console.log(result);
  }
}
