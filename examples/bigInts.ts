// bigint: integers without a limit, on the num-bigint crate. The program goes through Cargo.
// Run it with: rust-ts run examples/bigInts.ts

const MAX_SAFE = 2n ** 53n - 1n;

function factorial(n: int): bigint {
  let result = 1n;
  for (let i = 2; i <= n; i++) result *= BigInt(i);
  return result;
}

/** (base ** exponent) % modulus, without the huge number in the middle. */
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let square = base % modulus;
  let rest = exponent;
  while (rest > 0n) {
    if ((rest & 1n) === 1n) result = (result * square) % modulus;
    square = (square * square) % modulus;
    rest >>= 1n;
  }
  return result;
}

class Account {
  /** In the smallest unit, as payment systems count. */
  balance: bigint = 0n;

  deposit(amount: bigint): void {
    this.balance += amount;
  }
}

console.log(factorial(30), factorial(20) > MAX_SAFE);
console.log(modPow(3n, 10n ** 20n, 1000000007n));
console.log(-17n / 5n, -17n % 5n, -17n >> 2n);

const id = BigInt("0xffffffffffffffff");
console.log(`${id}`, id.toString(16), BigInt.asIntN(64, id), Number(id));

let account = new Account();
account.deposit(9007199254740993n);
account.deposit(MAX_SAFE);
console.log("balance", account.balance);

const amounts: bigint[] = [5n, 10n ** 20n, -3n];
console.log(amounts.reduce((sum, x) => sum + x, 0n), amounts.map(x => x * 2n).join(" "));

// The 64-bit integers of a binary format.
const bytes = new Uint8Array(8);
const view = new DataView(bytes.buffer);
view.setBigUint64(0, id - 1n);
console.log(view.getBigInt64(0), view.getBigUint64(0));
