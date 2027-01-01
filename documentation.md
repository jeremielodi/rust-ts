# rust-ts — Language Handbook and Reference

**Edition of December 30, 2026 — rust-ts 0.0.1, compiler revision `ca18c55`**

rust-ts compiles valid TypeScript, extended with a few Rust-inspired functions and types, to readable Rust, and then to a native executable. You write no `&`, lifetime, `trait` or `impl`: the compiler infers ownership and borrowing. It is not a JavaScript engine. Values have static types, there is no garbage collector, and a construct without a Rust translation is refused at compile time.

## Reading this handbook

**Generated Rust** blocks are the output of this revision of the compiler, without the header comment. **Output** blocks were captured from the native executable. Examples marked *Node.js: same output* were also run under Node.js. Examples marked *Native only* use features that Node.js does not have, or rules that differ from JavaScript. Examples without an output, such as the web, database and file programs, were compiled but not run for this edition; the repository tests cover those features.

| You want to | Read |
|---|---|
| Install the compiler and run a first program | [1](#1-installation-and-command-line), [2](#2-first-program) |
| Learn how the language differs from TypeScript | [3](#3-types-and-arithmetic) to [9](#9-pattern-matching) |
| Build a backend | [10](#10-modules-and-project-layout) to [14](#14-postgresql-websockets-and-socketio) |
| Use Rust features from TypeScript | [15](#15-native-rust-integration) to [17](#17-advanced-abstractions) |
| Test, verify, target WebAssembly | [18](#18-contracts-tests-and-webassembly) |
| Know what is missing | [20](#20-limitations-and-feature-index) |

The repository also holds a longer [README](README.md) (in French), one runnable program per feature in [examples](examples), the type declarations in [prelude/rust-ts.d.ts](prelude/rust-ts.d.ts), and the [roadmap](next_steps.md).

## 1. Installation and command line

You need:

- Node.js 20.19 or later in the 20 branch, or 22.12 and later. Keep npm's optional dependencies: they contain the native Oxc parser.
- The Rust toolchain (`rustc`, `cargo`) and the linker of your platform.
- Network access on the first build of a program that uses Tokio, Axum, SQLx or another crate.

The Z3 solver used by `verify` is installed by npm.

```sh
git clone https://github.com/jeremielodi/rust-ts.git
cd rust-ts
npm install
npm run build
npm link
rust-ts --help
```

Without `npm link`, replace `rust-ts` by `node dist/index.js`.

| Command | Purpose |
|---|---|
| `rust-ts app.ts [-o output.rs]` | Write the Rust source |
| `rust-ts build app.ts [-o executable]` | Write the Rust source and the executable |
| `rust-ts run app.ts [-- arguments]` | Build, then run. Forwards the arguments, the standard streams and the exit code |
| `rust-ts build node-app/ -o rust-app/` | Compile a whole folder, keeping its tree |
| `rust-ts cargo app.ts [-o directory]` | Generate a standalone Cargo project |
| `rust-ts test [file or folder] [-- filter]` | Run the built-in tests |
| `rust-ts verify app.ts` | Prove the contracts with Z3 |
| `rust-ts build lib.ts --wasm [-o lib.wasm]` | Build a WebAssembly module and its JavaScript bindings |
| `rust-ts app.ts --ast` | Print the syntax tree as JSON |
| `rust-ts app.ts --typed-ast` | Print the tree with resolved calls, types and passing modes |

| Option of `build` and `run` | Effect |
|---|---|
| `--dev` | No optimization, debug assertions and integer overflow checks: faster builds |
| `--native` | Optimize for the processor of this machine. The executable may not run elsewhere |
| *(none)* | Optimized release build |

The generated `.rs` file is written beside the source. Do not edit it: the next build replaces it. An executable whose source, compiler versions and options have not changed is reused.

### Editor setup

VS Code recognizes the rust-ts types when the prelude is part of the project. Put this `tsconfig.json` beside your sources, with the path of your installation:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "types": [],
    "strict": true,
    "moduleDetection": "force",
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["**/*.ts", "node_modules/rust-ts/prelude/rust-ts.d.ts"]
}
```

### Running the same file under Node.js

Programs that use no native-only feature also run under Node.js, for instance with [tsx](https://tsx.is). `like`, `range`, `oneOf`, `otherwise` and `subarray` need the prelude helper:

```sh
node --import tsx --import rust-ts/prelude/node.mjs app.ts
```

`Option`, `Result`, `spawn`, `Mutex`, `Rc`, contracts, the integer methods and the `rust:` imports only exist in compiled programs.

## 2. First program

```typescript
function greet(name: string): string {
  return `Hello, ${name}!`;
}

console.log(greet("native world"));
```

Generated Rust:

```rust
fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

fn main() {
    println!("{}", greet("native world"));
}
```

Output:

```text
Hello, native world!
```

*Node.js: same output.*

Save it as `hello.ts`, then run `rust-ts run hello.ts`.

A program starts with its top-level statements, or with a function named `main`. `function main(): int` gives the exit code of the process. Export `main` if you also want to start it from another file under Node.js.

`console.log`, `info` and `debug` write to standard output, `console.error` and `warn` to standard error. The comments of the source are kept in the generated Rust.

## 3. Types and arithmetic

| TypeScript | Rust |
|---|---|
| `number`, `int`, `i32` | `i32` |
| `long`, `i64` | `i64` |
| `short`, `i16` / `byte`, `u8` / `i8` | `i16` / `u8` / `i8` |
| `u16`, `u32`, `u64`, `u128`, `i128`, `usize`, `isize` | the same type |
| `double`, `f64` / `float`, `f32` | `f64` / `f32` |
| `boolean` / `string` / `void` | `bool` / `String` or `&str` / `()` |
| `bigint` | `num_bigint::BigInt` |
| `T[]` | `Vec<T>` or `&[T]` |
| `FixedArray<T, N>` | `[T; N]` |
| `[A, B]` | `(A, B)` |
| `T \| undefined`, `field?: T` | `Option<T>` |
| `Option<T>`, `Result<T, E>` | the same type |
| `Map<K, V>`, `Set<T>` | `HashMap`, `HashSet`, or a table that keeps insertion order when the program iterates |
| `Record<string, T>` | an ordered dictionary with JavaScript's key order |
| `Date`, `RegExp`, `Buffer` | support types; `Buffer` is `Vec<u8>` |
| `(x: int) => int` | `impl Fn(i32) -> i32`, or `Box<dyn Fn(i32) -> i32>` in a field or a collection |

`null` and `any` are refused. `undefined` is the absent value.

**`number` is a 32-bit integer.** Use `double` for decimals. Integers divide as in Rust, and types do not mix without a conversion:

```typescript
const total = 7;
console.log(total / 2);              // integer division
console.log((total as double) / 2);  // real division

const price: double = 19.99;
console.log(price * (total as double));
```

The same holds for an assignment, an argument and a return value: with a double `sum`, `sum += total` is refused, and the message gives the conversion, `total as double`. `Math.floor(x) + 1` is an int where an int is expected.

Generated Rust:

```rust
mod rust_ts {
    pub mod double;
}
use rust_ts::double::rust_ts_double;

fn main() {
    let total = 7;
    println!("{}", total / 2); // integer division
    println!("{}", crate::rust_ts_double((total as f64) / 2.0)); // real division
    let price: f64 = 19.99;
    println!("{}", crate::rust_ts_double(price * (total as f64)));
}
```

Output:

```text
3
3.5
139.92999999999998
```

*Native only.*

### Conversions

```typescript
const value: u32 = 300;
const low = value as u8;             // keeps the low bits
const checked = tryInto<u8>(value);  // Result<u8, string>
const parsed = parseInt<u8>("ff", 16);
console.log(low, checked.isErr(), parsed.unwrap());

console.log(Number("12.5"), parseFloat("12px"), Number.parseInt("42 items"));
```

Generated Rust:

```rust
mod rust_ts {
    pub mod double;
    pub mod number;
}
use rust_ts::double::rust_ts_double;
use rust_ts::number::{rust_ts_number, rust_ts_parse_float, rust_ts_parse_int};

fn main() {
    let value: u32 = 300;
    let low = value as u8; // keeps the low bits
    let checked = <u32 as std::convert::TryInto<u8>>::try_into(value).map_err(|err| err.to_string()); // Result<u8, string>
    let parsed = {
        let (text, radix) = (&String::from("ff"), 16 as i128);
        if (2..=36).contains(&radix) {
            u8::from_str_radix(text.trim(), radix as u32).map_err(|err| err.to_string())
        } else {
            Err(String::from("radix must be between 2 and 36"))
        }
    };
    println!("{low} {} {}", checked.is_err(), parsed.unwrap());
    println!("{} {} {}", crate::rust_ts_double(crate::rust_ts_number("12.5")), crate::rust_ts_double(crate::rust_ts_parse_float("12px")), crate::rust_ts_double(crate::rust_ts_parse_int("42 items", 0)));
}
```

Output:

```text
44 true 255
12.5 12 42
```

*Native only.*

- `as` converts numbers with Rust's rules. From a float, it truncates and clamps to the target range.
- `tryInto<T>(n)` checks the range. The global `parseInt<T>(text, radix)` parses the whole text. Both return a `Result`.
- `Number`, `parseFloat`, `Number.parseFloat` and `Number.parseInt` follow JavaScript and return a `double`, NaN included. `Number(process.env.PORT) || 3000` works as expected.
- `console.log(x)`, `` `${x}` ``, `String(x)`, `x.toString()` and `xs.join()` write a `double` with the digits of JavaScript: `1e+21`, `1e-7`, `Infinity`. The generated code calls `rust_ts_double` for it, in `rust_ts/double.rs`.

### Integers without a limit: bigint

```typescript
function factorial(n: int): bigint {
  let result = 1n;
  for (let i = 2; i <= n; i++) result *= BigInt(i);
  return result;
}

console.log(factorial(25));
console.log(2n ** 64n - 1n, -17n / 5n);
```

Generated Rust:

```rust
use num_bigint::BigInt;

fn factorial(n: i32) -> BigInt {
    let mut result = BigInt::from(1);
    {
        let mut i = 2;
        while i <= n {
            result *= BigInt::from(i);
            i += 1;
        }
    }
    result
}

fn main() {
    println!("{}n", factorial(25));
    println!("{}n {}n", BigInt::from(2).pow(64) - 1i32, BigInt::from(-17) / BigInt::from(5));
}
```

Output:

```text
15511210043330985984000000n
18446744073709551615n -3n
```

- A `bigint` is a `BigInt` of the num-bigint crate, so the program goes through Cargo: use `rust-ts run` or `rust-ts build`. The value is allocated. Operators borrow their operands, and a copy of a variable is a clone. Prefer `long` or `u64` when 64 bits are enough.
- The operators are those of JavaScript: `+ - * / % **`, `& | ^ ~ << >>`, comparisons, `++` and the compound assignments. `/` and `%` round towards zero.
- `bigint` and `number` do not mix in an operation: write `BigInt(n)` or `Number(big)`. `**` applies to two `bigint` values. For numbers, use `Math.pow`.
- `BigInt(text)`, `big.toString(16)`, `BigInt.asIntN(64, big)` and `BigInt.asUintN(64, big)` give the results of JavaScript. A `bigint` can be a Map key.
- `console.log(big)` prints `5n`, and `` `${big}` `` is `5`. A list printed whole shows its values without the `n`.
- A `try` catches the errors of these operations, with the class and the message of Node.js: a division by zero, a result that is too large, `BigInt("abc")` and `BigInt(1.5)`. It also catches a DataView access outside its bounds. Without a `try`, the error ends the program. These errors are caught too when they start in a method or in an array callback such as `map`. See [rangeErrors.ts](examples/rangeErrors.ts).

See [bigInts.ts](examples/bigInts.ts).

### Integer widths and overflow

Ordinary `+`, `-` and `*` panic on overflow with `--dev` and wrap in release builds. Choose a behavior explicitly when it matters:

```typescript
const high: u8 = 250;
console.log(high.wrappingAdd(10), high.saturatingAdd(10), high.checkedAdd(10).isNone());

const [sum, overflow] = high.overflowingAdd(10);
console.log(sum, overflow);

const word = u32.fromBeBytes([18, 52, 86, 120]);
console.log(word, word.rotateLeft(8), word.countOnes(), word.toLeBytes()[0], u8.MAX);
```

Generated Rust:

```rust
fn main() {
    let high: u8 = 250;
    println!("{} {} {}", u8::wrapping_add(high, 10), u8::saturating_add(high, 10), u8::checked_add(high, 10).is_none());
    let (sum, overflow) = u8::overflowing_add(high, 10);
    println!("{sum} {overflow}");
    let word = u32::from_be_bytes([18, 52, 86, 120]);
    println!("{word} {} {} {} {}", u32::rotate_left(word, (8) as u32), u32::count_ones(word), u32::to_le_bytes(word)[0], u8::MAX);
}
```

Output:

```text
4 255 true
4 true
305419896 878082066 13 120 255
```

*Native only.*

- The families `wrapping`, `checked` (gives an `Option`), `saturating` and `overflowing` cover the arithmetic operations; the prelude lists each method.
- `&`, `|`, `^`, `~`, `<<`, `>>` and `>>>` keep the width of the integer. Shift distances are reduced modulo the width.
- Bits: `rotateLeft`, `rotateRight`, `countOnes`, `countZeros`, `leadingZeros`, `trailingZeros`, `reverseBits`, `swapBytes`, `isPowerOfTwo`, `nextPowerOfTwo`.
- Bytes: `toLeBytes`, `toBeBytes`, `toNeBytes` and `fromLeBytes`, `fromBeBytes`, `fromNeBytes`. Constants: `MIN`, `MAX`, `BITS`.

See [integers.ts](examples/integers.ts) and [conversions.ts](examples/conversions.ts).

### Strings

String indexes and `length` count UTF-16 units, as in JavaScript. `text.chars()` gives whole Unicode characters.

```typescript
const text = "é🌍!";
console.log(text.length, text.chars().length, text.slice(1, -1));
console.log("a,b,,c".split(",").length, "  trim ".trim().toUpperCase());
console.log("banana".indexOf("na"), "banana".lastIndexOf("na"), "banana".includes("nan"));
```

Output:

```text
4 3 🌍
4 TRIM
2 4 true
```

*Native only.*

Half of a surrogate pair, which a Rust string cannot hold, becomes `�`. Available methods include `split`, `slice`, `trim`, `toUpperCase`, `toLowerCase`, `startsWith`, `endsWith`, `includes`, `charAt`, `at`, `repeat`, `padStart`, `padEnd`, `trimStart`, `trimEnd`, `indexOf`, `lastIndexOf`, and `String(value)`, `replace` and `replaceAll` with a text or a regular expression, `match` and `search` with a regular expression. As in JavaScript, `replace` changes the first match of a text, and `$&` in the replacement is the text that was found.

## 4. Functions and control flow

```typescript
function price(unit: int, count = 1, discount?: int): int {
  const total = unit * count - (discount ?? 0);
  return total < 0 ? 0 : total;
}

function sumPositive(values: int[]): int {
  let total = 0;
  for (const value of values) {
    if (value > 0) total += value;
  }
  return total;
}

console.log(price(12), price(12, 3, 6), price(12, undefined, 15));
console.log(sumPositive([4, -2, 5]));
```

Generated Rust:

```rust
fn price(unit: i32, count: Option<i32>, discount: Option<i32>) -> i32 {
    let count = match count { Some(value) => value, None => 1 };
    let total = unit * count - discount.unwrap_or(0);
    if total < 0 { 0 } else { total }
}

fn sum_positive(values: &Vec<i32>) -> i32 {
    let mut total = 0;
    for value in values.iter().copied() {
        if value > 0 {
            total += value;
        }
    }
    total
}

fn main() {
    println!("{} {} {}", price(12, None, None), price(12, Some(3), Some(6)), price(12, None, Some(15)));
    println!("{}", sum_positive(&vec![4, -2, 5]));
}
```

Output:

```text
12 30 0
9
```

*Node.js: same output.*

- Loops: `while`, `do...while`, `for`, `for...of`, `for...in`, `break`, `continue`, with a label too (`continue outer;`, see [labels.ts](examples/labels.ts)). `i++` and `i--` are statements; so are `++i`, `a = 1, b = 2` and `new Server(8080)`, and the header of a `for` takes `i++, j--` (see [commonForms.ts](examples/commonForms.ts)).
- `switch` becomes a `match`. Consecutive cases share a branch; falling through after statements is refused.
- Parameters may be optional, have a default value, be destructured, or collect the rest (`...values: int[]`).
- A condition follows JavaScript: `""`, `0`, `0n`, NaN and `undefined` are false. `if (!name)`, `while (list.length)`, `!!n`, `Boolean(x)` and `xs.filter(Boolean)` work on ordinary values too. An array or an object that is not optional is always true, so `if (list)` is refused: write `if (list.length)`. See [plainConditions.ts](examples/plainConditions.ts).
- The function of `filter`, `some`, `every` and `find` follows the same rule: `users.filter(u => u.name)`. An optional value can be compared with an ordinary one: `user.age === age`. See [predicates.ts](examples/predicates.ts).
- A callback can return before its end: `xs.map(x => { if (x < 0) return 0; return x; })`, `xs.forEach(x => { if (!x) return; ... })`. All its returns give the same type, or `undefined`. A `return` inside a `try` of the callback is refused with a message. See [earlyReturns.ts](examples/earlyReturns.ts).

### Functions as values

```typescript
function applyTwice(x: int, f: (n: int) => int): int {
  return f(f(x));
}

const factor = 2;
const scale = (n: int) => n * factor;
console.log(applyTwice(3, scale), [1, 2, 3].map(scale).join());
```

Generated Rust:

```rust
fn apply_twice(x: i32, f: impl Fn(i32) -> i32) -> i32 {
    f(f(x))
}

fn main() {
    let factor = 2;
    let scale = |n: i32| n * factor;
    println!("{} {}", apply_twice(3, &scale), {
        use std::fmt::Write as _;
        let (values, sep) = (&vec![1, 2, 3].iter().map(|&__arg0| scale(__arg0)).collect::<Vec<_>>(), ",");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```

Output:

```text
12 2,4,6
```

*Node.js: same output.*

Annotate the parameters of an arrow function stored in a variable when the context does not give their types. An arrow function declared at the top level can be called from any function, exported, `async`, or have optional, default and rest parameters: it becomes a Rust function. Write the type of its result when it is `async` or recursive.

**Stored functions.** A function kept in a field, a list or a Map becomes a `Box<dyn Fn(...)>`: one allocation when it is stored, and an indirect call. A parameter that is only called stays an `impl Fn`.

```typescript
class Button {
  onClick: (times: int) => string;

  constructor(onClick: (times: int) => string) {
    this.onClick = onClick;
  }
}

const user = "Ada";
const button = new Button(times => `${user} saved ${times}x`);
console.log(button.onClick(2));
```

A function can return a function that keeps its own state, in locals or in number and text parameters: `function counter(n: int): () => int { return () => { n++; return n; }; }`. An arrow function that returns an object it captured (`const read = () => base`) gives a copy in Rust, where JavaScript gives the object itself. Changing the result is refused when the program then uses `base` or calls `read` again. Write `read().slice()` for an intended copy. See [counters.ts](examples/counters.ts).

An optional callback can move into a list on its last use. Both `if (f) this.fs.push(f)` and `if (f !== undefined) this.fs.push(f)` move the box out of the option. Storing the same callback twice is rejected.

A stored arrow can update a mutable local holding a `Copy` value, a string, or a dynamic array of strings or `Copy` elements when no other code needs it afterwards. A `RefCell` holds the `FnMut` closure so repeated calls share its state while the field or collection still accepts `Box<dyn Fn>`. For state shared with the caller, use `Rc<RefCell<int>>`. To return an independent snapshot of a modified array, use `return xs.slice()`. Returning the captured array directly is rejected.

Stored callbacks can also mutate private class instances, records and nested dynamic arrays of supported owned values. For this state, the result must be a string, a `Copy` value or `void`. Such a callback stores and returns copies only: write `rows.push({ ...row })` or `xs = v.slice()`. Without the copy, compilation stops, since JavaScript would share the object. Recursive records and complex return values are currently rejected, including independently constructed objects.

Fields, lists and Maps can store named async functions and async arrows with a `Promise<T>` result. Each call must be awaited and creates a fresh boxed Rust future. The future owns its arguments and copies any captured values it needs. Writing to captures is rejected. See [stored.ts](examples/async/stored.ts).

A parameter of type `(n: int) => Promise<int>` takes an async arrow function or the name of an async function: `bus.on(async order => { ... })`, `await retry(3, async () => await load())`. A function can also return one. It is always a `Box`, since its future is one, and a `try` around the call catches its errors. Write `async x => await f(x)`, not `x => f(x)`. In an Express server and in a program with timers, these functions and their futures are `Send`: a capture that uses `Rc` or `RefCell` is rejected. The other stored functions are `Send + Sync` there too, so a record that holds one can be used after an `await` in a route ([steps.ts](examples/http/steps.ts)); when one of them reads an `Rc`, all of them keep the plain `Box<dyn Fn(..)>`. See [callbacks.ts](examples/async/callbacks.ts).

The stored function owns what it reads: `Box::new(move |times: i32| ...)`, with a clone when the program reads the variable again. Compilation stops with a message when a variable that it reads changes afterwards, when it modifies a variable still used by the caller, when it uses `this`, and when an object that holds a function is copied (`{ ...button }`, `list.slice()`). Loops, `list.filter(...).map(...)` and `const f = byName.get("save")` borrow instead. See [storedFunctions.ts](examples/storedFunctions.ts).

`find` and `findLast` can borrow elements containing callbacks. Use a local such as `const rule = rules.find(r => r.check(text))` and test `if (rule)` before reading its fields. A saved result needs a stable array that remains unchanged until its last use. Direct reads with `!` and `?.` also borrow.

### Enums

```typescript
enum Light { Red, Yellow, Green }

function next(light: Light): Light {
  switch (light) {
    case Light.Red: return Light.Green;
    case Light.Green: return Light.Yellow;
    case Light.Yellow: return Light.Red;
  }
}

console.log(next(Light.Red) === Light.Green);
```

Generated Rust:

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Light {
    Red,
    Yellow,
    Green,
}

fn next(light: Light) -> Light {
    match light {
        Light::Red => Light::Green,
        Light::Green => Light::Yellow,
        Light::Yellow => Light::Red,
    }
}

fn main() {
    println!("{}", next(Light::Red) == Light::Green);
}
```

Output:

```text
true
```

*Node.js: same output.*

A numeric enum prints its value and a string enum its text, as in TypeScript. `const enum` is compiled as `enum`.

## 5. Ownership, borrowing and mutation

In Rust a value has one owner, and other code borrows it for reading or for writing. rust-ts infers the mode from what each function does with its parameters:

```typescript
function isReady(status: string): boolean {
  return status === "ready";
}

function append(values: int[], value: int): void {
  values.push(value);
}

const status = "ready";
console.log(isReady(status), status);

let values = [1, 2];
append(values, 3);
console.log(values.length);
```

Generated Rust:

```rust
fn is_ready(status: &str) -> bool {
    status == "ready"
}

fn append(values: &mut Vec<i32>, value: i32) {
    values.push(value);
}

fn main() {
    let status = String::from("ready");
    println!("{} {status}", is_ready(&status));
    let mut values = vec![1, 2];
    append(&mut values, 3);
    println!("{}", values.len() as i32);
}
```

Output:

```text
true ready
3
```

*Node.js: same output.*

- A parameter that is only read is borrowed, one that is modified is borrowed mutably, and one that is stored is taken by value.
- Declare with `let` any array, collection or object that you modify, even through a method. `const` values cannot change.
- When a value is given away and read again later, the compiler clones it. At its last use, it is moved.

`rust-ts app.ts --typed-ast` shows the mode of each argument: `ref`, `mut`, `copy` or `owned`.

**Assignment copies.** `let b = a` on an array or an object creates an independent value, while JavaScript would share it. To share a value on purpose, see [shared ownership](#shared-ownership).

### Views without copies

```typescript
let numbers = [10, 20, 30, 40];
let middle = numbers.subarray(1, 3);
middle[0] = 99;
console.log(middle.length, numbers.join(" "));
```

Generated Rust:

```rust
fn main() {
    let mut numbers = vec![10, 20, 30, 40];
    let middle: &mut [i32] = {
        let (start, end, values) = (1 as i64, 3 as i64, &mut numbers[..]);
        let len = values.len();
        let bound = |i: i64| if i < 0 { len.saturating_sub(i.unsigned_abs() as usize) } else { len.min(i as usize) };
        let from = bound(start);
        &mut values[from..bound(end).max(from)]
    };
    middle[0] = 99;
    println!("{} {}", middle.len() as i32, {
        use std::fmt::Write as _;
        let (values, sep) = (&numbers, " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```

Output:

```text
2 10 99 30 40
```

*Node.js: same output.*

`subarray` gives a view of fixed length, a Rust slice. A constant `text.slice(a, b)` also borrows the text when that is its last use.

A private function can return a part of its argument. The compiler finds the lifetime:

```typescript
interface Parser {
  input: string;
}

function parser(input: string): Parser {
  return { input };
}

function readInput(parser: Parser): string {
  return parser.input;
}

const source = "let x";
console.log(readInput(parser(source)));
```

Generated Rust:

```rust
struct Parser {
    input: String,
}

fn parser(input: String) -> Parser {
    Parser { input }
}

fn read_input<'a>(parser: &'a Parser) -> &'a str {
    &parser.input
}

fn main() {
    let source = String::from("let x");
    println!("{}", read_input(&parser(source)).to_owned());
}
```

Output:

```text
let x
```

*Node.js: same output.*

See [views.ts](examples/views.ts) and [borrowedReturns.ts](examples/borrowedReturns.ts).

A function that returns a part of its argument returns a reference (`fn last<'a>(xs: &'a Vec<Task>) -> &'a Task`), and a private record can borrow several texts (`struct Label<'a> { text: &'a str, color: &'a str }`). A value is copied only where an owned one is needed. The returned value can be a ternary, the variable of a loop or a literal text. A method lends too when the program reads a part of its result: `top(): Row { return this.rows[0]; }` becomes `fn top(&self) -> &Row`. See [lentParts.ts](examples/lentParts.ts).

A change made through a returned value reaches the original, as in JavaScript. rust-ts adds a variant that lends for writing:

| TypeScript | Rust |
|---|---|
| `last(tasks).minutes = 15;` | `last_mut(&mut tasks).minutes = 15;` |
| `board.column(1).push(task);` | `board.column_mut(1).push(task);` |
| `task.spend(5).spend(10);` with `return this` | `fn spend(&mut self, ...) -> &mut Self` |
| `week.get("mon")!.push(45);` | `week.get_mut("mon").expect(...).push(45);` |

The value must be declared with `let`. When Rust cannot lend the result (a local copy, a mix of new values and elements, a method of an interface), the change is refused with a message. See [writtenReturns.ts](examples/writtenReturns.ts).

A variable that holds a part of another value, and changes it, borrows that part:

| TypeScript | Rust |
|---|---|
| `let first = tasks[0]; first.minutes = 5;` | `let first = &mut tasks[0];` |
| `first = tasks[1];` | `first = &mut tasks[1];` |
| `let found = tasks.find(f); if (found) { found.minutes += 10; }` | `if let Some(found) = found.as_deref_mut() { ... }` |

Compilation stops with a message when `tasks` is used while `first` is still needed, when a stored function uses `first`, and when the value may or may not be shared (`ok ? tasks[0] : new Task()`). A value that is stored again (`groups.set(k, list)`) stays a copy. Two names for one value are followed too: after `const x = tasks[0]; tasks[0].minutes = 9;` or `tasks.push(task); task.minutes = 5;`, reading the changed field through the other name is refused, since the native program would show the old value. The two names can be parts of one object (`this.all.push(task); this.byId.set(task.id, task);`, then a change through `this.byId`), in different methods or functions. The two names can also be two elements of a list: after `tasks[i] = tasks[j];` or `new Array<int[]>(3).fill([0, 0])`, a change of one element is refused when the list is read afterwards. Replacing an element ends this, so sorts, swaps and `tasks[i] = tasks[tasks.length - 1]; tasks.pop();` are accepted. Keep the value in one place and its id elsewhere, or share it with `Rc<RefCell<Task>>`. Read the value again, change it before it is stored, or copy it on purpose (`{ ...value }`, `[...list]`). See [changedElements.ts](examples/changedElements.ts).

### Any number of arguments, local constants and other crates

| TypeScript | Rust |
|---|---|
| `function show<A extends Display[]>(...args: A)` called as `show(1, "a")` | `fn show_2<A1: Display, A2: Display>(args1: &A1, args2: &A2)` |
| `/** @const */ const side = sq(3);` inside a function | `const SIDE: i32 = sq(3);` |
| `/** @const */ function size(n: int): string` | `const fn size(n: i32) -> &'static str` |
| `import { Builder } from "rust:derive_builder@0.20";` with `@derive(Builder)` | `#[derive(derive_builder::Builder)]` and the dependency |
| `/** @builder(default = "3") */` above a field | `#[builder(default = "3")]` |

The body of a function with any number of arguments reads them with `for...of`, `args.length`, `args[0]` or `other(...args)`. It cannot be exported yet. A derive macro is code that Cargo downloads and runs during the build. See [variadics.ts](examples/variadics.ts), [compileTimeTexts.ts](examples/compileTimeTexts.ts) and [crateDerives.ts](examples/crateDerives.ts).

## 6. Arrays and collections

```typescript
const values = [1, 2, 3, 4, 5, 6];
const scaled = values.filter(n => n % 2 === 0).map(n => n * 3);
console.log(scaled.join(", "), values.includes(3));

let sorted = [5, 1, 4];
sorted.sort((a, b) => a - b);
console.log(sorted.join(" "), sorted.at(-1), sorted.indexOf(4));

let queue = ["a", "b", "c"];
const first = queue.shift();
queue.splice(1, 1, "x", "y");
console.log(first, queue.join(""));
```

<details>
<summary>Generated Rust</summary>

```rust
mod rust_ts {
    pub mod optional;
}
use rust_ts::optional::rust_ts_shown;

fn main() {
    let values = vec![1, 2, 3, 4, 5, 6];
    let scaled = values.iter().filter(|&&n| n % 2 == 0).copied().map(|n| n * 3).collect::<Vec<_>>();
    println!("{} {}", {
        use std::fmt::Write as _;
        let (values, sep) = (&scaled, ", ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    }, values.contains(&3));
    let mut sorted = vec![5, 1, 4];
    sorted.sort_by(|&a, &b| a.cmp(&b));
    println!("{} {} {}", {
        use std::fmt::Write as _;
        let (values, sep) = (&sorted, " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    }, crate::rust_ts_shown(&sorted.last().copied()), sorted.iter().position(|value| *value == 4).map_or(-1, |i| i as i32));
    let mut queue = vec![String::from("a"), String::from("b"), String::from("c")];
    let first = if queue.is_empty() { None } else { Some(queue.remove(0)) };
    {
        let (start, count) = (1 as i64, 1 as i64);
        let items = [String::from("x"), String::from("y")];
        let len = queue.len();
        let from = if start < 0 { len.saturating_sub(start.unsigned_abs() as usize) } else { len.min(start as usize) };
        let to = from + (len - from).min(count.max(0) as usize);
        drop(queue.splice(from..to, items));
    }
    println!("{} {}", crate::rust_ts_shown(&first), queue.join(""));
}
```
</details>

Output:

```text
6, 12, 18 true
1 4 5 5 1
a bxy
```

*Node.js: same output.*

| Purpose | Methods |
|---|---|
| Transform | `map`, `filter`, `reduce`, `slice`, `concat`, `join`, `toReversed`, `[...a, ...b]` |
| Search | `find`, `findIndex`, `some`, `every`, `includes`, `indexOf`, `lastIndexOf`, `at`, `findLast`, `findLastIndex` |
| Change in place | `push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`, `fill`, `length = n` |
| Create | `[...]`, `Array.from(x)`, `Array.from(x, f)`, `Array.from({ length: n }, (_, i) => i * 2)`, `[...Array(n).keys()]`, `[...text]`, `structuredClone(xs)`, `new Array<int>(n).fill(0)`, `flat`, `flatMap`, `toSorted`, `toSpliced`, `with`, `toReversed` |
| Loop | `for (const [i, x] of xs.entries())`, `for (const i of xs.keys())`, `reduceRight` |

- **An index out of range stops the program.** Use `at(i)`, `xs[i]?.field` or a default in a pattern (`const [a = 0] = xs`) when the element may be missing.
- `indexOf` and `includes` compare simple values, or classes with an `equals` method. For objects, use `findIndex`.
- `length = n` can only shorten an array.
- An unsupported method, such as `toLocaleString`, is refused with a message. See [copiedArrays.ts](examples/copiedArrays.ts) for the methods that give a new array.

### Lazy chains

`values()` starts a lazy chain, with the iterator helpers of ES2025. Nothing is computed before the last call, and no intermediate array is created:

```typescript
const orders = [40, 90, 75, 120, 80];
const large = orders.values().filter(o => o >= 75).map(o => o / 5).take(2).toArray();
console.log(large.join(" "));
```

Generated Rust:

```rust
fn main() {
    let orders = vec![40, 90, 75, 120, 80];
    let large = orders.iter().copied().filter(|&o| o >= 75).map(|o| o / 5).take(2).collect::<Vec<_>>();
    println!("{}", {
        use std::fmt::Write as _;
        let (values, sep) = (&large, " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```

Output:

```text
18 15
```

*Node.js: same output.*

The steps are `map`, `filter`, `take`, `drop` and `flatMap`; the chain ends with `toArray`, `reduce`, `forEach`, `some`, `every`, `find` or a `for...of` loop. Ordinary array chains are fused in the same way when their callbacks have no visible effect.

### Map, Set and Record

```typescript
let counts = new Map<string, int>();
for (const word of ["pear", "fig", "pear"]) {
  counts.set(word, (counts.get(word) ?? 0) + 1);
}
for (const [word, count] of counts) console.log(word, count);

let seen = new Set<string>(["a"]);
seen.add("b");
console.log(seen.size, seen.has("a"));

let errors: Record<string, string> = {};
errors.name = "too long";
errors["id"] = "invalid";
console.log(Object.keys(errors).join(), errors["age"] ?? "ok");
```

Generated Rust:

```rust
use std::collections::HashSet;

mod rust_ts {
    pub mod collections;
    pub mod record;
}
use rust_ts::collections::OrderedMap;
use rust_ts::record::RustTsRecord;

fn main() {
    let mut counts: OrderedMap<String, i32> = OrderedMap::new();
    for word in vec![String::from("pear"), String::from("fig"), String::from("pear")].iter().map(String::as_str) {
        if let Some(slot) = counts.get_mut(word) {
            *slot += 1;
        } else {
            counts.insert(word.to_owned(), 1);
        }
    }
    for (word, &count) in counts.iter() {
        println!("{word} {count}");
    }
    let mut seen: HashSet<String> = vec![String::from("a")].into_iter().collect::<HashSet<_>>();
    seen.insert(String::from("b"));
    println!("{} {}", seen.len() as i32, seen.contains("a"));
    let mut errors: crate::RustTsRecord<String> = crate::RustTsRecord::new();
    errors.set(String::from("name"), String::from("too long"));
    errors.set(String::from("id"), String::from("invalid"));
    println!("{} {}", errors.keys().join(","), match errors.get("age").cloned() { Some(value) => value, None => String::from("ok") });
}
```

Output:

```text
pear 2
fig 1
2 true
name,id ok
```

*Node.js: same output.*

- `Map` and `Set` have `get`, `set`, `add`, `has`, `delete`, `clear`, `size`, `keys`, `values` and `forEach`. Iteration follows insertion order. Changing a collection while iterating over it is refused.
- A list of `[key, value]` pairs fills a `Map` or an object: `new Map(users.map(u => [u.id, u]))`, `Object.fromEntries(users.map(u => [u.name, u.age]))`. The keys of `Object.fromEntries` are strings or integers. `new Map(m)` and `new Set(s)` copy a collection. Elsewhere, write a pair as `[a, b] as const`. See [entries.ts](examples/entries.ts).
- Groups: `(groups[key] ??= []).push(x)`, `Object.groupBy(users, u => u.city)` and `Map.groupBy(users, u => u.age)`. The value of a key can be changed in place: `r[key].push(x)`, `r[key].name = "a"`, `r[key] += 1`; the program stops when the key is not set. `reduce` can change its accumulator and return it. See [grouping.ts](examples/grouping.ts).
- Kept functions: a stored function can call a callback that it received (`return { ok: n => !f(n) }`) or give back a generic value (`this.makers.push(() => value)`). A callback is kept by one stored function: a second use is refused. A module constant can hold functions. See [keptCallbacks.ts](examples/keptCallbacks.ts).
- Names of Rust: a class, an interface or an enum named `Box`, `Option`, `Vec` or `Result` is written `Box_` in Rust when the generated code also needs the type of Rust.
- Interface methods can return a function: `prepare(rate: int): (price: int) => int` gives `Box<dyn Fn(i32) -> i32>`, so that the objects can be kept in a `Step[]`. See [interfaceFunctions.ts](examples/interfaceFunctions.ts).
- Values of short forms: `i++` and `++i` give a value (`{ id: this.next++ }`), refused when the same variable is read beside it. `user && user.city` is `user ? user.city : undefined` for an optional object. `user["name"]` reads the field. See [valueForms.ts](examples/valueForms.ts).
- The end of the program: `process.exit(code)` ends it at once, `process.exitCode = code` lets it finish with this code.
- `for (const key in record)` goes through the keys. `{ ...others, [key]: value }` is a `Record`: its values have one type. `[a, b] = [b, a];` exchanges variables, fields or elements. See [objectForms.ts](examples/objectForms.ts).
- Keys may be integers, strings, booleans, enums, or classes with `equals`. Two equal objects are then the same key, while Node.js compares identities.
- A `Record` has string keys and supports `key in r`, `delete r[key]`, `Object.keys`, `values` and `entries`.

### Tuples and destructuring

```typescript
interface Options { page?: int; size?: int }

function describe({ page = 1, size = 20 }: Options): string {
  return `page ${page}, ${size} per page`;
}

function split(cents: int): [int, int] {
  const rest = cents % 100;
  return [(cents - rest) / 100, rest];
}

const [units, rest] = split(1299);
const [head, ...others] = [7, 8, 9];
console.log(units, rest, head, others.length, describe({ size: 5 }));
```

Generated Rust:

```rust
struct Options {
    #[allow(dead_code)]
    page: Option<i32>,
    #[allow(dead_code)]
    size: Option<i32>,
}

fn describe(options: &Options) -> String {
    let page = options.page.unwrap_or(1);
    let size = options.size.unwrap_or(20);
    format!("page {page}, {size} per page")
}

fn split(cents: i32) -> (i32, i32) {
    let rest = cents % 100;
    ((cents - rest) / 100, rest)
}

fn main() {
    let (units, rest) = split(1299);
    let items = vec![7, 8, 9];
    let others = items.get(1..).unwrap_or_default().to_vec();
    let head = items[0];
    println!("{units} {rest} {head} {} {}", others.len() as i32, describe(&Options { size: Some(5), page: None }));
}
```

Output:

```text
12 99 7 2 page 1, 5 per page
```

*Node.js: same output.*

### Fixed-size arrays

`FixedArray<T, N>` is Rust's `[T; N]`: it needs no heap allocation, and its length is checked at compile time.

```typescript
function sum<N extends number>(values: FixedArray<int, N>): int {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

const row: FixedArray<int, 4> = [1, 2, 3, 4];
const zeros = new Array<int>(64).fill(0) as FixedArray<int, 64>;
console.log(sum(row), zeros.length);
```

Generated Rust:

```rust
fn sum<const N: usize>(values: &[i32; N]) -> i32 {
    let mut total = 0;
    for value in values.iter().copied() {
        total += value;
    }
    total
}

fn main() {
    let row: [i32; 4] = [1, 2, 3, 4];
    let zeros = [0; 64];
    println!("{} {}", sum::<4>(&row), zeros.len() as i32);
}
```

Output:

```text
10 64
```

*Node.js: same output.*

Methods that change the length are refused, and a `T[]` does not convert to a `FixedArray`. `N` is a size, not a value: read `values.length`. See [fixedArrays.ts](examples/fixedArrays.ts) for a matrix class.

## 7. Objects, interfaces, classes and generics

An interface of fields becomes a struct:

```typescript
interface Product {
  name: string;
  price: int;
  note?: string;
}

function rename(product: Product, name: string): Product {
  return { ...product, name };
}

const tea: Product = { name: "tea", price: 3 };
const mint = rename(tea, "mint tea");
const { price, ...label } = mint;
console.log(mint.name, price, label.name, tea.note ?? "no note");
```

Generated Rust:

```rust
#[derive(Clone)]
struct Product {
    name: String,
    price: i32,
    #[allow(dead_code)]
    note: Option<String>,
}

#[allow(dead_code)]
struct ProductWithoutPrice {
    name: String,
    #[allow(dead_code)]
    note: Option<String>,
}

fn rename(product: &Product, name: String) -> Product {
    Product { price: product.price, note: product.note.clone(), name }
}

fn main() {
    let tea: Product = Product { name: String::from("tea"), price: 3, note: None };
    let mint = rename(&tea, String::from("mint tea"));
    let Product { price, .. } = mint;
    let label = ProductWithoutPrice { name: mint.name.clone(), note: mint.note.clone() };
    println!("{} {price} {} {}", mint.name, label.name, match tea.note { Some(value) => value, None => String::from("no note") });
}
```

Output:

```text
mint tea 3 mint tea no note
```

*Node.js: same output.*

Spreads may be conditional: `...(note !== undefined && { note })`. The rest of an object takes the type of an interface with the same fields, or a generated struct.

### Classes

```typescript
class Counter {
  private value: int;

  constructor(initial = 0) {
    this.value = initial;
  }

  increment(): void {
    this.value += 1;
  }

  read(): int {
    return this.value;
  }

  static from(value: int): Counter {
    return new Counter(value);
  }
}

let counter = Counter.from(41);
counter.increment();
console.log(counter.read());
```

<details>
<summary>Generated Rust</summary>

```rust
struct Counter {
    value: i32,
}

impl Counter {
    fn new(initial: Option<i32>) -> Self {
        let initial = match initial { Some(value) => value, None => 0 };
        Self { value: initial }
    }

    fn increment(&mut self) {
        self.value += 1;
    }

    fn read(&self) -> i32 {
        self.value
    }

    fn from(value: i32) -> Counter {
        Counter::new(Some(value))
    }
}

impl From<i32> for Counter {
    fn from(value: i32) -> Self {
        Counter::from(value)
    }
}

impl Default for Counter {
    fn default() -> Self {
        Self::new(None)
    }
}

fn main() {
    let mut counter = Counter::from(41);
    counter.increment();
    println!("{}", counter.read());
}
```
</details>

Output:

```text
42
```

*Node.js: same output.*

Fields, `private`, static methods and async methods are supported. The short form `constructor(private value: int)` declares the field and assigns it. See [parameterProperties.ts](examples/parameterProperties.ts). A getter (`get total(): int { ... }`) is a method read without parentheses, also in an abstract class. See [getters.ts](examples/getters.ts). A setter (`set total(value: int) { ... }`) runs at each assignment, also for `+=` and in the constructor. See [setters.ts](examples/setters.ts). A constructor can call methods of its class once every field has its value. A static field that nothing changes is a Rust constant; a number or a boolean that changes (`Ticket.next++`) is an atomic. See [staticFields.ts](examples/staticFields.ts). A static text, array or object cannot change yet. Static getters, static setters and `static { ... }` blocks are refused. A concrete class cannot extend another concrete class: use an interface, or an [abstract class without state](#default-methods).

### Interfaces of methods

An interface that contains only methods becomes a trait, and a class declares it with `implements`:

```typescript
interface Shape {
  area(): double;
}

class Square implements Shape {
  private side: double;
  constructor(side: double) { this.side = side; }
  area(): double { return this.side * this.side; }
}

class Circle implements Shape {
  private radius: double;
  constructor(radius: double) { this.radius = radius; }
  area(): double { return 3.0 * this.radius * this.radius; }
}

const shapes: Shape[] = [new Square(2.5), new Circle(1.5)];
for (const shape of shapes) console.log(shape.area());
```

<details>
<summary>Generated Rust</summary>

```rust
mod rust_ts {
    pub mod double;
}
use rust_ts::double::rust_ts_double;

trait Shape {
    fn area(&self) -> f64;
}

struct Square {
    side: f64,
}

impl Square {
    fn new(side: f64) -> Self {
        Self { side }
    }
}

impl Shape for Square {
    fn area(&self) -> f64 {
        self.side * self.side
    }
}

struct Circle {
    radius: f64,
}

impl Circle {
    fn new(radius: f64) -> Self {
        Self { radius }
    }
}

impl Shape for Circle {
    fn area(&self) -> f64 {
        3.0 * self.radius * self.radius
    }
}

fn main() {
    let shapes: Vec<Box<dyn Shape>> = vec![Box::new(Square::new(2.5)), Box::new(Circle::new(1.5))];
    for shape in shapes.iter().map(Box::as_ref) {
        println!("{}", crate::rust_ts_double(shape.area()));
    }
}
```
</details>

Output:

```text
6.25
6.75
```

*Node.js: same output.*

Values of different classes are stored as `Box<dyn Shape>`. A private function that always creates the same class returns `impl Shape` instead, without an allocation ([returnedShapes.ts](examples/returnedShapes.ts)). An exported function does too, when every module of the program accepts it.

A parameter `s: Shape` of a private function is `s: &impl Shape` when each call gives a known class, and `s: &dyn Shape` otherwise ([directCalls](examples/directCalls/main.ts)). Nothing is written in the source.

A module constant can hold an interface value (`const DEFAULT = choose(true);`). Its trait is then declared `trait Greeter: Send + Sync`, because Rust shares a static between threads. A generic class cannot stand behind such a constant: the compiler reports it. `this` can be given to an interface parameter, also in a method of an abstract class ([interfaceConstants.ts](examples/interfaceConstants.ts)).

Rust has no `dyn` version of an interface with a generic method (`read<T>(...)`), a callback parameter, or a parameter of such an interface. Its values become an enum of the classes that the program converts to it, and every method works ([anyStore.ts](examples/anyStore.ts)):

| TypeScript | Rust |
|---|---|
| `const stores: Store[] = [new Memory(), new Latest()]` | `vec![AnyStore::Memory(Memory::new()), AnyStore::Latest(Latest::new())]` |
| a field, a result or a stored value of type `Store` | `AnyStore` |
| a parameter that is only read or modified, `s: Store` | `s: &impl Store` or `s: &mut impl Store` |

A generic interface has one enum per instance, and generic classes can be stored in it ([anyRepo.ts](examples/anyRepo.ts)):

| TypeScript | Rust |
|---|---|
| `const users: Repo<User> = new Memory<User>()` | `let users: AnyRepoUser = AnyRepoUser::MemoryUser(Memory::<User>::new())` |
| `const numbers: Repo<int>[] = [new Memory<int>(), new Total()]` | `vec![AnyRepoI32::MemoryI32(Memory::<i32>::new()), AnyRepoI32::Total(Total::new())]` |

When two programs of a folder share the module of the interface and use different classes, each program writes the enum in its own file (`mod any_store`).

`Repo<T>` cannot be stored where `T` is unknown, such as a field of `Service<T>`. Give the type, or take a type parameter: `S extends Repo<T>`.

### Generics

```typescript
interface Named { name(): string }
interface Scored { score(): int }

class Player implements Named, Scored {
  private label: string;
  private points: int;

  constructor(label: string, points: int) {
    this.label = label;
    this.points = points;
  }

  name(): string { return this.label; }
  score(): int { return this.points; }
}

function describe<T extends Named & Scored>(player: T): string {
  return `${player.name()}: ${player.score()}`;
}

function first<T>(items: T[]): T {
  return items[0];
}

console.log(describe(new Player("Ada", 42)), first(["x", "y"]), first([7, 8]));
```

<details>
<summary>Generated Rust</summary>

```rust
trait Named {
    fn name(&self) -> &str;
}

trait Scored {
    fn score(&self) -> i32;
}

struct Player {
    label: String,
    points: i32,
}

impl Player {
    fn new(label: String, points: i32) -> Self {
        Self { label, points }
    }
}

impl Named for Player {
    fn name(&self) -> &str {
        &self.label
    }
}

impl Scored for Player {
    fn score(&self) -> i32 {
        self.points
    }
}

fn describe<T: Named + Scored>(player: &T) -> String {
    format!("{}: {}", player.name(), player.score())
}

fn first<'a, T>(items: &'a Vec<T>) -> &'a T {
    &items[0]
}

fn main() {
    println!("{} {} {}", describe::<Player>(&Player::new(String::from("Ada"), 42)), first::<String>(&vec![String::from("x"), String::from("y")]).to_owned(), *first::<i32>(&vec![7, 8]));
}
```
</details>

Output:

```text
Ada: 42 x 7
```

*Node.js: same output.*

Functions, classes, methods, interfaces of fields (`Page<T>`) and interfaces of methods (`Repository<T>`) accept type parameters. Type arguments are inferred or written (`first<string>(...)`). Clone bounds are added when the body needs them.

When every return path selects an element of the same borrowed array, a function like `first<T>` can return `&T`. Reading `first(rows).name` needs no copy of the row. A caller that keeps an owned value copies or clones the element at the call site.

An instance method on `Shelf<T>` can also lend a value. For example, `first(): T { return this.items[0]; }` can become `fn first(&self) -> &T` when a caller reads `shelf.first().name`. All return paths must borrow from the receiver. A method that can return a separate argument keeps its owned result.

A private, read-only record can store `items: int[]` as `items: &'a Vec<i32>`. Local literals and factory calls must all supply stable arrays. Temporary arrays and changes to the source during the borrow keep the field owned. Each borrowed field has its own lifetime. A factory returning two fields from the same input uses `Pair<'a, 'a>`. A literal string can use `'static`.

For a local interface, a read such as `source.top().name` can produce `fn top(&self) -> &Row` in the trait and every implementation. All implementations must borrow from the receiver. If even one builds a new `Row`, the entire group keeps an owned result.

A non-generic class can implement the same synchronous method for several local non-generic interfaces with compatible signatures. Both trait calls and concrete calls use the class method. If any implementation constructs a value, all connected signatures keep an owned return type.

A local `@blanket` getter such as `label<T extends Named>(x: T): string { return x.name(); }` can forward the reference through both the function and the trait. This requires one local source bound, no additional arguments and a borrowed result from every source implementation. The source and target interfaces must be non-generic.

When compiling a program together with its TypeScript dependencies, the compiler groups implementations by interface declaration across files. A single implementation that constructs a value keeps the method owned in all modules. Entry-point exports and modules shared across programs retain their original signatures.

For a local generic interface `Source<T>`, `top(): T` can become `fn top(&self) -> &T`. A concrete `Source<string>` implementation must then return `&String`. If it can return a string literal, all implementations keep an owned result.

In `Shelf<T>`, a method `pick<K>(key: K, index: (k: K) => int): T` can lend `this.rows[index(key)]`. The method parameter `K` selects an element. A result whose type depends on `K` or that can come from a caller argument stays owned.

With `@associatedType Item`, `read(): Item` can become `fn read(&self) -> &Self::Item` when all implementations borrow from the receiver. Interfaces using `@lends` retain their explicit lifetime handling.

A function such as `first<T, N extends number>(xs: FixedArray<T, N>): T { return xs[0]; }` can borrow an element without requiring `T: Clone`. A method can also lend an entire field as `&[Row; N]`. A selection between two input parameters keeps an owned result.

When a local interface uses a Rust enum for dispatch, each variant forwards the borrowed result directly. A trait method returning `&T` returns `&i32` on the enum for `Source<int>` and `&String` for `Source<string>`. If any implementation constructs a new value, that method keeps an owned result across all variants.

In an abstract class, including a generic one, a default method can borrow its result when every return path calls an abstract method on `this` that lends a value. For example, `pick(i: int): Row { return i < 0 ? this.backup() : this.read(i); }` can return `&Row`. Early returns inside `if` follow the same rule. All overrides must also borrow from the receiver.

Functions and methods can lend the element from `rows.find(test)!` or `rows.findLast(test)!` when all return paths borrow from the same parameter or receiver. A missing match still triggers the non-null assertion.

### Standard behavior of a class

These public methods implement Rust's standard traits:

| Method | Trait | Used by |
|---|---|---|
| `toString(): string` | `Display` | printing, templates, `join` |
| `equals(other: T): boolean` | `PartialEq`, `Eq` | `includes`, map keys |
| `compareTo(other: T): int` | `PartialOrd`, `Ord` | comparisons, `sort()` |
| `hashCode(): int` | `Hash` | keys with a computed equality |
| `static default(): T` | `Default` | `T.default()` |

Equal values must have the same hash, and `compareTo` must be a total order: the compiler checks the signatures, not these properties. See [standard.ts](examples/standard.ts).

### Recursive types

```typescript
interface Node {
  value: int;
  next?: Node;
}

function listSum(node: Node): int {
  return node.value + match(node.next, {
    Some: next => listSum(next),
    None: () => 0,
  });
}

console.log(listSum({ value: 1, next: { value: 2, next: { value: 3 } } }));
```

Generated Rust:

```rust
#[derive(Clone)]
struct Node {
    value: i32,
    #[allow(dead_code)]
    next: Option<Box<Node>>,
}

fn list_sum(node: &Node) -> i32 {
    node.value + (match node.next.as_deref() {
        Some(next) => list_sum(next),
        None => 0,
    })
}

fn main() {
    println!("{}", list_sum(&Node { value: 1, next: Some(Box::new(Node { value: 2, next: Some(Box::new(Node { value: 3, next: None })) })) }));
}
```

Output:

```text
6
```

*Native only.*

Each child has one owner. For graphs and parent links, see [shared ownership](#shared-ownership).

## 8. Optional values and errors

### Optional values

```typescript
interface Customer { name: string; city?: string }

function find(customers: Customer[], name: string): Customer | undefined {
  return customers.find(c => c.name === name);
}

function cityOf(customers: Customer[], name: string): string {
  const customer = find(customers, name);
  if (customer === undefined) return "nobody";
  return customer.city?.toUpperCase() ?? "unknown";
}

const customers: Customer[] = [{ name: "Ada", city: "Lyon" }, { name: "Linus" }];
console.log(cityOf(customers, "Ada"), cityOf(customers, "Linus"), cityOf(customers, "Grace"));
```

Generated Rust:

```rust
#[derive(Clone)]
struct Customer {
    name: String,
    #[allow(dead_code)]
    city: Option<String>,
}

fn find(customers: &Vec<Customer>, name: &str) -> Option<Customer> {
    customers.iter().find(|&c| {
        c.name == name
    }).cloned()
}

fn city_of(customers: &Vec<Customer>, name: &str) -> String {
    let Some(customer) = find(customers, name) else {
        return String::from("nobody");
    };
    match customer.city.as_ref().map(|city| city.to_uppercase()) { Some(value) => value, None => String::from("unknown") }
}

fn main() {
    let customers: Vec<Customer> = vec![Customer { name: String::from("Ada"), city: Some(String::from("Lyon")) }, Customer { name: String::from("Linus"), city: None }];
    println!("{} {} {}", city_of(&customers, "Ada"), city_of(&customers, "Linus"), city_of(&customers, "Grace"));
}
```

Output:

```text
LYON unknown nobody
```

*Node.js: same output.*

- Tests narrow local variables and fields as in TypeScript: `x !== undefined`, `if (x)`, `!x`, `x && ...`, a ternary, and an early `return`. After `if (!req.user) return;`, `req.user.id` reads the value.
- Truthiness follows JavaScript: `0`, NaN and `""` are false. `name || "anonymous"` replaces an empty name, `name ?? "anonymous"` does not.
- When a field changes after the test, the reads before the change use a copy of its value. After `this.cache = value;`, or `if (this.cache === undefined) { this.cache = load(); }`, `this.cache` is read as its value again. A field is not narrowed inside an arrow function, as in TypeScript.
- `x ??= value` assigns when `x` is undefined, `x ||= value` when it is false, `x &&= value` when it is true. They are statements, and the target holds no call. See [smallForms.ts](examples/smallForms.ts).
- `as` gives its type to a value that has none of its own: `JSON.parse(text) as Config`, `(await response.json()) as User`, `{ id: 1, name } as User`, `[] as User[]`. The fields are checked. Between numbers, `as` converts. See [typedValues.ts](examples/typedValues.ts).
- `T | null` is not supported.

### Result and Option

For an expected failure, return a `Result`. `.try()` is Rust's `?`: it returns the error to the caller.

```typescript
class ConfigError {
  message: string;
  constructor(message: string) { this.message = message; }
  static from(reason: string): ConfigError {
    return new ConfigError("config: " + reason);
  }
}

function parsePort(text: string): Result<int, string> {
  return parseInt(text).mapErr(e => `bad port ${text}`);
}

function portOf(text: Option<string>): Result<int, ConfigError> {
  const value = text.okOr("missing port").try();
  const port = parsePort(value).try();
  return Ok(port);
}

for (const input of [Some("8080"), Some("http"), None]) {
  console.log(match(portOf(input), {
    Ok: port => `port ${port}`,
    Err: e => e.message,
  }));
}
```

<details>
<summary>Generated Rust</summary>

```rust
struct ConfigError {
    message: String,
}

impl ConfigError {
    fn new(message: String) -> Self {
        Self { message }
    }

    fn from(reason: &str) -> ConfigError {
        ConfigError::new(format!("config: {reason}"))
    }
}

impl From<String> for ConfigError {
    fn from(value: String) -> Self {
        ConfigError::from(&value)
    }
}

fn parse_port(text: &str) -> Result<i32, String> {
    text.trim().parse::<i32>().map_err(|err| err.to_string()).map_err(|_: String| format!("bad port {text}"))
}

fn port_of(text: Option<String>) -> Result<i32, ConfigError> {
    let value = text.ok_or_else(|| String::from("missing port"))?;
    let port = parse_port(&value)?;
    Ok(port)
}

fn main() {
    for input in vec![Some(String::from("8080")), Some(String::from("http")), None].iter() {
        println!("{}", match port_of(input.clone()) {
            Ok(port) => format!("port {port}"),
            Err(e) => e.message,
        });
    }
}
```
</details>

Output:

```text
port 8080
config: bad port http
config: missing port
```

*Native only.*

A static `from` converts the propagated error.

| Type | Methods |
|---|---|
| Both | `try`, `unwrap`, `expect`, `unwrapOr`, `unwrapOrElse`, `unwrapOrDefault`, `map`, `andThen`, `orElse` |
| `Option<T>` | `isSome`, `isNone`, `filter`, `okOr`, `or`, `isSomeAnd` |
| `Result<T, E>` | `isOk`, `isErr`, `mapErr`, `ok`, `err`, `unwrapErr`, `expectErr`, `isOkAnd`, `isErrAnd` |

### Exceptions

```typescript
function check(retries: int): int {
  if (retries < 0) throw new RangeError("retries must not be negative");
  return retries;
}

function attempt(retries: int): string {
  try {
    return `ok: ${check(retries)}`;
  } catch (e) {
    if (e instanceof RangeError) return `rejected: ${(e as Error).message}`;
    return String(e);
  } finally {
    console.log("checked", retries);
  }
}

console.log(attempt(3));
console.log(attempt(-1));
```

Generated Rust:

```rust
mod rust_ts {
    pub mod error;
}
use rust_ts::error::RustTsError;

fn check(retries: i32) -> Result<i32, crate::RustTsError> {
    if retries < 0 {
        return Err(crate::RustTsError::new("RangeError", String::from("retries must not be negative")));
    }
    Ok(retries)
}

fn attempt(retries: i32) -> String {
    let attempt_: Result<String, crate::RustTsError> = 'try_1: {
        let e = 'try_2: {
            break 'try_1 Ok(format!("ok: {}", match check(retries) {
                Ok(value) => value,
                Err(error) => break 'try_2 error,
            }));
        };
        if e.name == "RangeError" {
            break 'try_1 Ok(format!("rejected: {}", e.message));
        }
        break 'try_1 Ok(e.to_string());
    };
    println!("checked {retries}");
    match attempt_ {
        Ok(value) => return value,
        Err(error) => error.uncaught(),
    }
}

fn main() {
    println!("{}", attempt(3));
    println!("{}", attempt(-1));
}
```

Output:

```text
checked 3
ok: 3
checked -1
rejected: retries must not be negative
```

*Node.js: same output.*

- `catch` receives `Error`, `TypeError`, `RangeError` and `SyntaxError`, and the failures of `JSON.parse`, `new RegExp`, files, `fetch`, JWT verification and PostgreSQL, with the messages of Node.js.
- The errors of functions, methods and constructors reach the `try`, at any depth and from any module, also through an interface. See [methodErrors.ts](examples/methodErrors.ts).
- Only the functions and methods whose errors can reach a `try` return a `Result` in Rust. Elsewhere the code is unchanged.
- Outside a `try`, `throw` stops the program with a panic. In an Express route or middleware, it goes to the next error handler `app.use((err, req, res, next) => ...)`; without one, it ends the request with the 500 page, and the server goes on ([uncaught.ts](examples/http/uncaught.ts)).
- An error thrown in the callback of `map`, `filter`, `forEach`, `some`, `every`, `find`, `findIndex`, `findLast`, `findLastIndex`, `reduce` or `reduceRight` reaches the `try` too. In Rust the method becomes a loop that stops at the first error. See [callbackErrors.ts](examples/callbackErrors.ts).
- So does an error thrown in a callback given to your own functions, methods and constructors: `total(lines, line => check(line))` or `total(lines, check)`. The parameter then takes a function that returns a `Result`. See [functionCallbacks.ts](examples/functionCallbacks.ts).
- So does an error thrown in an arrow function kept in a `const`: `const check = (n: int): int => ...`. See [arrowErrors.ts](examples/arrowErrors.ts).
- So does an error thrown in a function returned by another one: `const check = between(1, 10); check(12);`. See [returnedErrors.ts](examples/returnedErrors.ts).
- So does an error thrown in a function kept in a field, a list or a `Map`: `rule.check(x)`, `handlers[0](x)`. All the stored functions of the same type then return a `Result`. The stored async functions do the same: `await step.run(x)`. See [storedErrors.ts](examples/storedErrors.ts) and [async/storedErrors.ts](examples/async/storedErrors.ts).
- An error can carry fields, such as a status and a code. An interface that extends `Error` declares them, and they are all optional, because a `catch` receives any error: `interface HttpError extends Error { status?: int; code?: string }`. Create the error with `Object.assign(new Error(message), { status: 404 })`, throw it directly or with `throw fail(404, "no order")`, and read it with `const err = e as HttpError`. A field is a string, a number, a boolean, or an array of them. A declared `code?: string` also receives the code of PostgreSQL (`"23505"`) and of `readFile` (`"ENOENT"`). See [errorFields.ts](examples/errorFields.ts) and [errorStatus.ts](examples/http/errorStatus.ts).
- An error thrown in another callback (`sort`, an iterator chain, `Map.forEach`), in an arrow function that is kept in a `let`, `async` or given another name (`const h = g`), or in a callback that your function calls later or takes as optional (`f?: ...`), cannot yet reach a `try` outside of it. The same limit applies to the methods that Rust calls itself: a declared operator, `next()`, `toString()`, `equals()` and `compareTo()`.

## 9. Pattern matching

`match` returns the value of the first arm that fits. The compiler refuses a missing case and an arm that can never run. In a block arm `{ ... }`, the final `return` gives the value.

### Option, Result, literals and guards

```typescript
function describe(value: Result<Option<int>, string>): string {
  return match(value, {
    Ok: {
      Some: [when(n => n > 100, n => `large ${n}`), n => `small ${n}`],
      None: () => "nothing",
    },
    Err: e => `error: ${e}`,
  });
}

function status(code: int): string {
  return match(code, {
    200: () => "ok",
    404: () => "missing",
    _: () => "other",
  });
}

console.log(describe(Ok(Some(500))), describe(Ok(None)), describe(Err("disk")), status(404));
```

Generated Rust:

```rust
fn describe(value: Result<Option<i32>, String>) -> String {
    match value {
        Ok(Some(n)) if n > 100 => format!("large {n}"),
        Ok(Some(n)) => format!("small {n}"),
        Ok(None) => String::from("nothing"),
        Err(e) => format!("error: {e}"),
    }
}

fn status(code: i32) -> String {
    match code {
        200 => String::from("ok"),
        404 => String::from("missing"),
        _ => String::from("other"),
    }
}

fn main() {
    println!("{} {} {} {}", describe(Ok(Some(500))), describe(Ok(None)), describe(Err(String::from("disk"))), status(404));
}
```

Output:

```text
large 500 nothing error: disk missing
```

*Native only.*

`when(test, arm)` is a guard. A guarded arm does not count towards coverage, so each list ends with an arm without `when`.

### Ranges and alternatives

```typescript
const LIMIT = 9;

function score(n: int): int {
  return match(n, [
    range(-9, -1, x => -x),
    range(1, LIMIT, x => x),
    oneOf([10, 20], x => x * 2),
    otherwise(when(x => x > 100, () => 100)),
    otherwise(() => 0),
  ]);
}

console.log(score(-4), score(7), score(20), score(500), score(50));
```

Generated Rust:

```rust
#[allow(dead_code)]
const LIMIT_STATIC: i32 = 9;

fn score(n: i32) -> i32 {
    match n {
        x @ -9..=-1 => -x,
        x @ 1..=9 => x,
        x @ (10 | 20) => x * 2,
        x if x > 100 => 100,
        _ => 0,
    }
}

fn main() {
    println!("{} {} {} {} {}", score(-4), score(7), score(20), score(500), score(50));
}
```

Output:

```text
4 7 40 100 0
```

*Node.js: same output.*

- `range` includes both bounds and applies to integers, up to 128 bits. `oneOf` accepts integers, strings and booleans.
- `otherwise` is unnecessary when the cases are complete, for example `range(0, 255, ...)` on a `u8`.
- Bounds may be constants declared before the pattern, computed (`const END = START + 9`) or imported from a local module. A pattern names the constant itself: write `const LOWEST = -LIMIT`, not `range(-LIMIT, ...)`.

### Lists, tuples and objects

```typescript
interface Point { x: int; y: int }

function place(point: Point): string {
  return match(point, [
    like({ x: 0, y: 0 }, () => "origin"),
    like({ x: 0 }, ({ y }) => `on the y axis at ${y}`),
    otherwise(({ x, y }) => `at ${x}, ${y}`),
  ]);
}

function command(words: string[]): string {
  return match(words, [
    like(["add", _, _], ([, name, price]) => `${name} costs ${price}`),
    like(["quit", rest], () => "bye"),
    like([], () => "nothing to do"),
    otherwise(all => `unknown: ${all.join(" ")}`),
  ]);
}

console.log(place({ x: 0, y: 4 }), "|", place({ x: 1, y: 2 }));
console.log(command(["add", "tea", "3"]), "|", command(["quit", "now"]), "|", command(["add"]));
```

Generated Rust:

```rust
struct Point {
    x: i32,
    y: i32,
}

fn place(point: &Point) -> String {
    match *point {
        Point { x: 0, y: 0 } => String::from("origin"),
        Point { x: 0, y } => format!("on the y axis at {y}"),
        Point { x, y } => format!("at {x}, {y}"),
    }
}

fn command(words: &Vec<String>) -> String {
    match words[..] {
        [ref matched_text, ref name, ref price] if matched_text == "add" => format!("{name} costs {price}"),
        [ref matched_text, ..] if matched_text == "quit" => String::from("bye"),
        [] => String::from("nothing to do"),
        ref all => format!("unknown: {}", all.join(" ")),
    }
}

fn main() {
    println!("{} | {}", place(&Point { x: 0, y: 4 }), place(&Point { x: 1, y: 2 }));
    println!("{} | {} | {}", command(&vec![String::from("add"), String::from("tea"), String::from("3")]), command(&vec![String::from("quit"), String::from("now")]), command(&vec![String::from("add")]));
}
```

Output:

```text
on the y axis at 4 | at 1, 2
tea costs 3 | bye | unknown: add
```

*Node.js: same output.*

The pattern says what must match, and the parameter of the arm names the parts. `_` accepts any value and `rest` any number of elements, possibly none. Patterns may follow `rest`: `like([_, rest, 9], ([first]) => first)`. A field that the pattern omits is free. `match([a, b], [...])` tests several values without creating an array.

### Discriminated unions

Objects that share a literal field become a Rust enum:

```typescript
type Input =
  | { kind: "click"; x: int; y: int }
  | { kind: "key"; code: int; text?: string }
  | { kind: "close" };

function describe(input: Input): string {
  return match(input, [
    like({ kind: "click" }, when(({ x, y }) => x === y, ({ x }) => `diagonal ${x}`)),
    like({ kind: "click" }, ({ x, y }) => `click ${x},${y}`),
    like({ kind: "key", code: range(48, 57) }, () => "digit"),
    like({ kind: "key", text: undefined }, ({ code }) => `key ${code}`),
    like({ kind: "key" }, () => "text"),
    like({ kind: "close" }, () => "bye"),
  ]);
}

console.log(describe({ kind: "click", x: 3, y: 3 }), describe({ kind: "key", code: 50 }));
console.log(describe({ kind: "key", code: 13 }), describe({ kind: "close" }));
```

Generated Rust:

```rust
#[derive(Debug, Clone, PartialEq)]
enum Input {
    Click { x: i32, y: i32 },
    Key { code: i32, text: Option<String> },
    Close,
}

fn describe(input: &Input) -> String {
    match *input {
        Input::Click { x, y } if x == y => format!("diagonal {x}"),
        Input::Click { x, y } => format!("click {x},{y}"),
        Input::Key { code: 48..=57, .. } => String::from("digit"),
        Input::Key { text: None, code } => format!("key {code}"),
        Input::Key { .. } => String::from("text"),
        Input::Close => String::from("bye"),
    }
}

fn main() {
    println!("{} {}", describe(&Input::Click { x: 3, y: 3 }), describe(&Input::Key { code: 50, text: None }));
    println!("{} {}", describe(&Input::Key { code: 13, text: None }), describe(&Input::Close));
}
```

Output:

```text
diagonal 3 digit
key 13 bye
```

*Node.js: same output.*

Without a tag, or with `kind: oneOf([...])`, a pattern reads the fields that the selected members share. Enum members are also patterns: `like({ level: Level.Error }, ...)`.

`switch` and `if` on the tag narrow the value too:

```typescript
type Step = { kind: "more"; count: int } | { kind: "done"; total: int };

function run(start: int): int {
  let step: Step = { kind: "more", count: start };
  let sum = 0;
  while (step.kind === "more") {
    sum += step.count;
    if (step.count === 0) {
      step = { kind: "done", total: sum };
    } else {
      step = { kind: "more", count: step.count - 1 };
    }
  }
  if (step.kind !== "done") return -1;
  return step.total;
}

console.log(run(4));
```

Generated Rust:

```rust
#[derive(Debug, Clone, PartialEq)]
enum Step {
    More { count: i32 },
    Done { total: i32 },
}

fn run(start: i32) -> i32 {
    let mut step: Step = Step::More { count: start };
    let mut sum = 0;
    while let Step::More { count: count_ } = &mut step {
        sum += *count_;
        if *count_ == 0 {
            step = Step::Done { total: sum };
        } else {
            step = Step::More { count: *count_ - 1 };
        }
    }
    let Step::Done { total } = &step else {
        return -1;
    };
    return *total;
}

fn main() {
    println!("{}", run(4));
}
```

Output:

```text
10
```

*Node.js: same output.*

### Unions of primitive types and `typeof`

```typescript
type Key = string | int;

function label(key: Key): string {
  if (typeof key === "string") return key.toUpperCase();
  return `#${key}`;
}

console.log(label("ada"), label(7));
```

Generated Rust:

```rust
#[derive(Debug, Clone, PartialEq)]
enum Key {
    String(String),
    Number(i32),
}

impl std::fmt::Display for Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Key::String(value) => write!(f, "{value}"),
            Key::Number(value) => write!(f, "{value}"),
        }
    }
}

fn label(key: &Key) -> String {
    match key {
        Key::String(key) => {
            return key.to_uppercase();
        }
        &Key::Number(key) => {
            return format!("#{key}");
        }
    }
}

fn main() {
    println!("{} {}", label(&Key::String(String::from("ada"))), label(&Key::Number(7)));
}
```

Output:

```text
ADA #7
```

*Node.js: same output.*

The union must have a name, and at most one type of each kind: `int | double` is refused, since both are numbers. Elsewhere, `typeof` is decided at compile time, except to test whether an optional value is present. `Array.isArray(x)` follows the same rule.

## 10. Modules and project layout

```typescript
export const SHIPPING = 5;

export interface Line { price: int; count: int }

export function total(lines: Line[]): int {
  return lines.reduce((sum, line) => sum + line.price * line.count, 0);
}
```

```typescript
import { SHIPPING, total as subtotal, type Line } from "./pricing";

const cart: Line[] = [{ price: 12, count: 2 }, { price: 6, count: 1 }];
console.log(subtotal(cart) + SHIPPING);
```

<details>
<summary>Generated Rust</summary>

```rust
use crate::pricing::total as subtotal;
use crate::pricing::Line;

fn main() {
    crate::rust_ts_startup();
    #[allow(non_snake_case)]
    let SHIPPING = crate::pricing::SHIPPING;
    let cart: Vec<Line> = vec![Line { price: 12, count: 2 }, Line { price: 6, count: 1 }];
    println!("{}", subtotal(&cart) + SHIPPING);
}

mod pricing {
    // Generated by rust-ts from pricing.ts. Do not edit by hand.

    pub(crate) const SHIPPING: i32 = 5;

    #[derive(Debug, Clone, PartialEq)]
    pub struct Line {
        pub price: i32,
        pub count: i32,
    }

    pub fn total(lines: &Vec<Line>) -> i32 {
        lines.iter().fold(0, |sum, line| {
            sum + line.price * line.count
        })
    }

    pub(crate) fn rust_ts_init() {
    }
}

fn rust_ts_startup() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        crate::pricing::rust_ts_init();
    });
}
```
</details>

Output:

```text
35
```

*Node.js: same output.*

- Paths start with `./` or `../`. `./pricing` finds `pricing.ts`, then `pricing/index.ts`.
- Named, default, type-only and namespace imports (`import * as shapes`) are supported, with `export { x as y } from`, `export *`, and `namespace` blocks of functions.
- TypeScript packages of `node_modules` are resolved through `exports`. JavaScript files and `.d.ts` files are not compiled.
- Import cycles are refused. A module-level `let` that functions share is refused, except in Express handlers.

### Module constants

A top-level constant read by functions or other modules becomes a Rust `const`, or a `static` created at startup. Modules are evaluated in the order of Node.js. `export default new BookModel()` therefore gives one instance to the whole program. See [constants](examples/constants).

### Folders

```sh
rust-ts build node-app/ -o rust-app/
```

```text
node-app/                 rust-app/
  server.ts                 server.rs        server.exe
  models/products.ts        models/products.rs
  scripts/report.ts         scripts/report.rs  scripts/report.exe
                            rust_ts/express.rs
```

Each file that no other file imports and that executes something is a program. Imported modules keep their own file. Without `-o`, the output folder is `node-app-rust`.

Support code goes to a `rust_ts/` folder, one file per feature used. It is generated again on each build: do not edit it.

### Cargo projects

`rust-ts cargo app.ts` writes `app-cargo/` with a `Cargo.toml` and the needed dependencies. Run it again after changing the TypeScript: your changes to `Cargo.toml` are kept, and a hand-edited `src/main.rs` is never replaced.

## 11. Async programming

```typescript
async function load(id: int): Promise<int> {
  await new Promise(r => setTimeout(r, 10));
  return id * 10;
}

export async function main(): Promise<void> {
  const [a, b] = await Promise.all([load(1), load(2)]);
  const all = await Promise.all([3, 4].map(async id => {
    const value = await load(id);
    return value + 1;
  }));
  console.log(a, b, all.join(" "));
}
```

Generated Rust:

```rust
mod rust_ts {
    pub mod promise;
}
use rust_ts::promise::{rust_ts_join2, rust_ts_join_all};

async fn load(id: i32) -> i32 {
    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    id * 10
}

#[cfg(not(test))]
fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("Tokio runtime");
    runtime.block_on(rust_ts_async_main());
}

#[cfg_attr(test, allow(dead_code))]
pub async fn rust_ts_async_main() {
    let (a, b) = crate::rust_ts_join2(load(1), load(2)).await;
    let all = crate::rust_ts_join_all(vec![3, 4].iter().map(|&id| async move {
        let value = load(id).await;
        value + 1
    }).collect::<Vec<_>>()).await;
    println!("{a} {b} {}", {
        use std::fmt::Write as _;
        let (values, sep) = (&all, " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```

Output:

```text
10 20 31 41
```

*Node.js: same output.*

The runtime is Tokio, on one thread. Declare `Promise<T>` as the return type and await each call. The calls of `Promise.all` overlap, as on the event loop of Node.js.

- Functions, methods, static methods and Express handlers may be async. `await` at the top level is refused: use an async `main`.
- `new Promise<T>((resolve, reject) => { ... })` waits for a value that a callback or a timer gives later. Await it or return it in a statement of its own. Call `resolve` and `reject`, or pass them as functions: `bus.on(resolve)`. Only the first call counts, and `reject` takes an `Error`. A function that returns `new Promise(...)` needs no `async`. See [newPromise.ts](examples/async/newPromise.ts).
- A promise that nobody settles waits forever, where Node.js ends a program that has nothing left to do.
- A promise stored in a variable, `Promise.race`, `Promise.allSettled` and async methods of interfaces are not supported.

#### Errors in `Promise.all`

```typescript
async function load(id: int): Promise<int> {
  await new Promise(r => setTimeout(r, 10));
  if (id < 0) throw new RangeError(`no item ${id}`);
  return id * 10;
}

export async function main(): Promise<void> {
  try {
    const [a, b] = await Promise.all([load(1), load(2)]);
    console.log(a, b);
    const all = await Promise.all([3, -4].map(id => load(id)));
    console.log(all.join(" "));
  } catch (e) {
    console.log(String(e));
  }
}
```

Generated Rust:

```rust
mod rust_ts {
    pub mod error;
    pub mod promise;
}
use rust_ts::error::RustTsError;
use rust_ts::promise::{rust_ts_try_join2, rust_ts_try_join_all};

async fn load(id: i32) -> Result<i32, crate::RustTsError> {
    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    if id < 0 {
        return Err(crate::RustTsError::new("RangeError", format!("no item {id}")));
    }
    Ok(id * 10)
}

#[cfg(not(test))]
fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("Tokio runtime");
    runtime.block_on(rust_ts_async_main());
}

#[cfg_attr(test, allow(dead_code))]
pub async fn rust_ts_async_main() {
    let attempt: Result<(), crate::RustTsError> = 'try_1: {
        let (a, b) = match crate::rust_ts_try_join2(load(1), load(2)).await {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        };
        println!("{a} {b}");
        let all = match crate::rust_ts_try_join_all(vec![3, -4].iter().map(|&id| load(id)).collect::<Vec<_>>()).await {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        };
        println!("{}", {
            use std::fmt::Write as _;
            let (values, sep) = (&all, " ");
            let mut text = String::new();
            for (i, value) in values.iter().enumerate() {
                if i != 0 { text.push_str(sep); }
                write!(text, "{}", value).unwrap();
            }
            text
        });
        Ok(())
    };
    if let Err(e) = attempt {
        println!("{}", e.to_string());
    }
}
```

Output:

```text
10 20
RangeError: no item -4
```

*Node.js: same output.*

- The error goes to the `try` around the `Promise.all`, or to the caller of the function. When several calls fail, the `catch` receives the first error that happened.
- **Difference with Node.js:** the `catch` starts once all the calls are done. Node.js starts it at once, and the other calls go on behind it. In both cases every call runs to its end.
- An argument that can throw (`f(check(n))`) is evaluated before the calls start.
- The arrow function of `map` may return nothing: `await Promise.all(items.map(async item => { await save(item); }))`. It cannot `return` in the middle of its body.

### Timers

```typescript
function startPolling(name: string): void {
  let runs = 0;
  const poll = setInterval(() => {
    runs += 1;
    console.log(`${name} poll ${runs}`);
    if (runs === 2) clearInterval(poll);
  }, 20);
}

startPolling("jobs");
const cancelled = setTimeout(() => console.log("never"), 10);
clearTimeout(cancelled);
```

Output:

```text
jobs poll 1
jobs poll 2
```

*Node.js: same output.*

The program waits for its active timers before it ends. `unref()` and `ref()` behave as in Node.js.

### Generators and streams

```typescript
function* odds(limit: int): Generator<int> {
  for (let i = 0; i < limit; i++) {
    if (i % 2 === 0) continue;
    yield i;
  }
}

for (const value of odds(6)) console.log(value);
```

Generated Rust:

```rust
mod rust_ts {
    pub mod stream;
}
use rust_ts::stream::RustTsGenerator;

fn odds(limit: i32) -> RustTsGenerator<i32> {
    struct GeneratorState { pc: i32, v0: i32, v1: i32 }
    impl Iterator for GeneratorState {
        type Item = i32;
        fn next(&mut self) -> Option<Self::Item> {
            loop { match self.pc {
                2 => { self.pc = if self.v1 < self.v0 { 8 } else { -1 }; }
                3 => { self.v1 = 0; self.pc = 2; }
                4 => { self.v1 += 1; self.pc = 2; }
                8 => { self.pc = if self.v1 % 2 == 0 { 4 } else { 10 }; }
                10 => { self.pc = 4; return Some(self.v1); }
                _ => return None,
            } }
        }
    }
    RustTsGenerator(Box::new(GeneratorState { pc: 3, v0: limit, v1: Default::default() }))
}

fn main() {
    for value in odds(6) {
        println!("{value}");
    }
}
```

Output:

```text
1
3
5
```

*Node.js: same output.*

```typescript
async function* pages(count: int): AsyncGenerator<int> {
  for (let page = 1; page <= count; page++) {
    await new Promise(r => setTimeout(r, 1));
    yield page;
  }
}

export async function main(): Promise<void> {
  let sum = 0;
  for await (const page of pages(10)) {
    if (page > 3) break;
    sum += page;
  }
  console.log(sum);
}
```

Output:

```text
6
```

*Node.js: same output.*

A generator runs only when the loop asks for a value. `yield*` yields the values of another generator, asynchronous or not, or of a collection, and a generator may have type parameters. Leaving a loop early, or calling `it.return()`, runs the `finally` blocks of the generator. When a call propagates an error out of nested async loops, the affected generators close from the inside out. A catch inside the loop keeps that loop open. `const x = yield v` reads the value given to `next(x)`: declare its type with `Generator<T, void, N>`, or `N | undefined` when `next()` may leave it out ([sentValues.ts](examples/sentValues.ts)). For `AsyncGenerator<T, void, N>`, start with `await it.next()`, then send each input with `await it.next(x)`. Use `N | undefined` for loops because `for await` supplies no input. With `yield* child()`, the first call to the child takes no argument. Subsequent calls forward each input until the child finishes. The input types must match, and the child must accept missing inputs if the parent does. An async generator can delegate to either kind of generator.

A yield can appear inside an expression such as `(yield 1) + (yield 2)`. In `Generator<T, R, N>` and `AsyncGenerator<T, R, N>`, the first completed result has `done` set to true and carries the final value of type `R`. Later calls return an undefined value. Iteration only visits yielded values.

Synchronous and asynchronous generator methods can update fields such as `this.n` directly. The receiver and its generators share the fields those methods write. Other fields are copied when the generator is created.

An instance method such as `async *steps(): AsyncGenerator<int>` creates a stream immediately when you call `meter.steps()`. Advance it with `await it.next()` or a `for await` loop.

Generator expressions support both `function*` and `async function*`. For example, `const once = function* (n: int): Generator<int> { yield n; };` creates a fresh iterator on each call. Local generator expressions can read enclosing parameters and constants. Annotate captured locals whose types cannot be inferred from literals. Writes to captured locals are unsupported.

Use `for await (const [id, name] of pairs())` for tuples or arrays and `for await (let { label: text, count } of rows())` for records. Nested patterns and skipped array elements are supported. Each array index you read must exist.

Call `static *` and `static async *` methods directly on the class. Inside a static generator, the compiler resolves `this.method()` against the declaring class. Using `this` as a standalone value is unsupported.

## 12. Standard APIs and Node.js compatibility

| Area | Supported | Example |
|---|---|---|
| Arguments, paths | `process.argv`, `node:path`: `join`, `resolve`, `basename`, `dirname`, `extname`, `normalize`, `isAbsolute` | [paths.ts](examples/cli/paths.ts) |
| Environment | `process.env`, `dotenv.config()`, `import "dotenv/config"` | [settings.ts](examples/env/settings.ts) |
| Files | `readFile` from `node:fs/promises`, as text or `Buffer` | [words.ts](examples/cli/words.ts) |
| Files, synchronous | `existsSync`, `readFileSync`, `writeFileSync`, `appendFileSync`, `mkdirSync`, `readdirSync`, `statSync`, `unlinkSync`, `rmSync`, `copyFileSync`, `renameSync` from `node:fs`, with the errors of Node.js | [fileSystem.ts](examples/fileSystem.ts) |
| Binary data | `Buffer.from`, `Buffer.concat`, `byteLength`, `toString` in UTF-8, hexadecimal, base64, base64url and latin1 | [bytes.ts](examples/cli/bytes.ts), [base64.ts](examples/base64.ts) |
| Read-only files and memory maps | Native `openReadOnly(path)`, `size()` and borrowed `descriptor()` (Unix fd or Windows HANDLE). Use `using` for cleanup. Inside a documented unsafe block, `mapReadOnly()` exposes `byteLength()` and checked `byteAt(index)`. Keep the file unchanged for the entire mapping lifetime. Open, mapping and bounds errors panic. | [mappedFiles.ts](examples/mappedFiles.ts) |
| Allocation control | Standalone system or counting allocator, fixed-capacity `Arena<T>` with reusable indices, permanent `leakStatic<T>` references for Copy values, and a fixed `@noStd` bump heap with up to 64-byte alignment and no individual reclamation. `--allocations` lists potential sites in generated Rust. | [allocations.ts](examples/allocations.ts), [embeddedHeap.ts](examples/embeddedHeap.ts) |
| Bare-metal targets | A standalone synchronous `@noStd` module with `@entry`, optional `@panicHandler`, exported `@interrupt` hooks and documented unsafe `Volatile<T>` reads and writes. Cross-build with `--target thumbv7em-none-eabi` or `--target riscv32imac-unknown-none-elf`. Supply board startup, memory layout and interrupt dispatch separately. | [embedded.ts](examples/embedded.ts) |
| SIMD and assembly | Portable `f32x4` with `wide`, four lanes, add, subtract and multiply. The `rust:std/arch/x86_64` import exposes SSE operations. On x86-64, `asmU32` accepts literal add, sub and xor instructions. All require a documented unsafe block. | [simd.ts](examples/simd.ts) |
| Blocking sockets | Native `std::net` TCP listen, connect, accept, exact reads and full writes. UDP datagrams with optional sender address. Use `using` to close resources. Read timeouts and I/O errors panic. | [nativeSockets.ts](examples/nativeSockets.ts) |
| libc | Documented unsafe calls to `libc.getpid()` and `libc.isatty(0/1/2)` for open standard streams. | [libc.ts](examples/libc.ts) |
| Signal waits | `await waitForSignal("SIGINT", 5000)` returns true on delivery and false on timeout. Also supports `SIGBREAK` on Windows and `SIGTERM` on Unix. Tokio retains Unix signal handlers after timeout. | [signals.ts](examples/signals.ts) |
| Child processes | `runProcess(program, args?, input?)` runs an executable synchronously with UTF-8 stdin and buffered stdout and stderr. Check `status`, `ok` and `error`. No timeout or streaming API. | [processes.ts](examples/processes.ts) |
| C strings and callbacks | `new CString(text)` owns a UTF-8 buffer. Keep it alive while using `asPtr()`. `CStr.read(ptr)` copies valid NUL-terminated UTF-8. C callbacks require a named C export with a matching signature. `rust-ts bindgen file.h` translates simple prototypes without macro expansion or custom typedefs. | [cStrings.ts](examples/cStrings.ts), [cInterop.h](examples/cInterop.h) |
| C ABI | `@extern("C")` on declared or exported functions, optional `@link("name")` on imports, numeric and raw pointer signatures. Imported calls require a documented unsafe block. Build standalone, declaration-only modules with `--cdylib` or `--staticlib`. | [cInterop.ts](examples/cInterop.ts) |
| Raw pointers | Native standalone `unsafe(() => { ... })` with an immediately preceding `// SAFETY:` explanation. Named arrays support `ptrOf` and `mutPtrOf`. Use `nullPtr<T>()`, `nullMutPtr<T>()`, `isNull()`, element offsets and Copy reads or writes. Numeric `transmute` requires equal fixed widths. | [rawPointers.ts](examples/rawPointers.ts) |
| Chosen derives | JSDoc `@derive(Eq, Hash, Ord, ...)` on data interfaces, classes, enums and unions, with the standard traits. Derive macros of `rust:serde`, `rust:thiserror` and `rust:clap` are imported by name, with `@serde(rename_all = "...")`, `@error("...")` and `@command(name = "...")`. | [derives.ts](examples/derives.ts), [deriveMacros.ts](examples/deriveMacros.ts) |
| Compile-time functions | JSDoc `@const` on a function gives a `const fn`. Module constants that call it are computed by rustc, fixed arrays included, and a `throw` it reaches stops the build. Numbers, booleans, enums, texts, `FixedArray` and plain objects of them only. `@const` on a local constant does the same inside a function. | [compileTime.ts](examples/compileTime.ts), [compileTimeTexts.ts](examples/compileTimeTexts.ts) |
| Native layout | JSDoc `@repr("C")`, integer enum representations, `@packed` for Copy fields and `@align(n)`. Native-only `sizeOf<T>()` and `alignOf<T>()`. Local `new MaybeUninit<T>()` requires one write and one consuming read in a binding or return in the same straight-line block. | [memoryLayout.ts](examples/memoryLayout.ts) |
| Binary packets | `Uint8Array`, `ArrayBuffer` and `DataView` slices over the original buffer, kept in a variable or passed to a function. Signed and unsigned 8/16/32-bit integers, 64-bit integers as `bigint`, and 32/64-bit floats in either byte order | [binaryData.ts](examples/binaryData.ts) |
| JSON | `JSON.parse` into a declared type or `JsonValue`, `res.json` | [config.ts](examples/cli/config.ts) |
| HTTP client | `fetch(url)`: GET, `status`, `ok`, `url`, `text()`, `json()` | [fetch.ts](examples/cli/fetch.ts) |
| System | `node:os`, `__dirname`, `import.meta.dirname` | [builtins.ts](examples/cli/builtins.ts) |
| Cryptography | `createHash` (SHA-2), `randomUUID`, `bcrypt`, `jsonwebtoken` with HS256 | [auth.ts](examples/auth.ts) |
| Math | rounding, `min`, `max`, `pow`, `sqrt`, trigonometry, constants, `random` | [math.ts](examples/math.ts) |
| Dates | ISO parsing, local and UTC getters, setters, `toISOString` | [dates.ts](examples/dates.ts) |
| Dates in a language | `toLocaleDateString`, `toLocaleTimeString` and `toLocaleString` in `fr-FR`, `fr-CA`, `en-US`, `en-GB`, `en-CA` and `sv-SE`, with `timeZone` | [dateTexts.ts](examples/dateTexts.ts) |
| Addresses | `new URL(text, base)` with its parts and their changes, `url.searchParams`, `URL.canParse`, `URLSearchParams` built from a text, an object, a list of pairs or a `Map` | [urls.ts](examples/urls.ts) |
| Numbers as text | `toFixed`, `toLocaleString` and `Intl.NumberFormat` in the same languages: decimals, percentages and currencies | [numberTexts.ts](examples/numberTexts.ts) |
| Default order | `xs.sort()` and `xs.toSorted()` without a function: the order of the texts of the elements, also for numbers | [defaultSort.ts](examples/defaultSort.ts) |
| Accents | `text.normalize(form)` with `"NFC"`, `"NFD"`, `"NFKC"` or `"NFKD"`, written in the call | [accents.ts](examples/accents.ts) |
| HTML templates | `handlebars`: `compile`, `registerHelper`, `registerPartial`, `escapeExpression`, `SafeString`, and the built-in helpers `if`, `unless`, `each`, `with` and `lookup` | [handlebars.ts](examples/handlebars.ts) |
| CSV | `papaparse`: `unparse` from objects, records or arrays, `parse<T>` into an interface, a `Record` or an array, `BYTE_ORDER_MARK` | [csvExport.ts](examples/csvExport.ts) |
| Excel | `exceljs`: workbooks, sheets, rows, columns and cells, formulas, links, rich texts, styles, merged cells, filters, views, data validation, conditional formats, page setup, `writeBuffer`, `writeFile`, `readFile`, `load`, the values of the cells | [excelExport.ts](examples/excelExport.ts), [excelImport.ts](examples/excelImport.ts) |
| Dictionary order | `a.localeCompare(b)`, with a language, `sensitivity` and `numeric` | [dictionary.ts](examples/dictionary.ts) |
| Totals and bases | `reduce` with a first value of `0` for ints, longs and doubles; `n.toString(16)` | [totals.ts](examples/totals.ts) |
| Regular expressions | literals, `new RegExp`, `test`, `exec`, `match`, `replace`, `split`, `search` | [regex.ts](examples/regex.ts) |
| Timers | `setTimeout`, `setInterval`, `clear...`, `unref`, `ref` | [timers.ts](examples/timers.ts) |
| PDF files and pictures | `puppeteer` on the installed Chrome or Edge: `launch`, `newPage`, `setContent`, `goto`, `pdf` with its page size, margins, header and footer, `screenshot`, `setViewport`, `emulateMediaType`. Functions given to the page (`evaluate`) are refused | [invoicePdf.ts](examples/invoicePdf.ts) |
| Word files | `docx`: `Document`, `Paragraph`, `TextRun`, tables with merged cells, headers, footers, page numbers, lists, styles, images, links, notes and a table of contents, written by `Packer.toBuffer`. The names and the types of the options are checked when the program is compiled; comments, tracked text changes, equations and charts are refused | [salesReport.ts](examples/salesReport.ts) |

`JSON.stringify` writes strings, numbers, booleans, dates, arrays, tuples, records, local interfaces and object literals, as Node.js does: `JSON.stringify(user)`, or `JSON.stringify(user, null, 2)` with an indentation. An optional field that is `undefined` is left out. A `Map`, a class, a union and a replacer function are refused. See [jsonText.ts](examples/jsonText.ts).

A Handlebars template is read at run time, so it can come from a file. `const page = Handlebars.compile(source)` can be shared by the routes of a server. A helper is an arrow function or a top-level function with typed parameters: a value of another type in the template is an error that `try` catches, where Node.js goes on with it. An optional parameter that the template does not give is `undefined`, where the npm package passes its `options` object. Block helpers (`options.fn`), partial blocks and dates in the data are refused.

`Papa.parse<T>` reads the rows into the type of the program. The fields must agree with the options: a number or a boolean needs `dynamicTyping`, and a text refuses it, so name the columns, as in `dynamicTyping: { price: true }`. A value of another type is an error that `try` catches, such as `data[2].price: expected a number, not "abc"`, where papaparse keeps the text. `Papa.unparse` needs `columns` when a field is optional, because papaparse takes the columns from the first row.

A workbook of `exceljs` is read with `await book.xlsx.readFile(path)` or `await book.xlsx.load(buffer)`. The type of `cell.value` is known when the program runs: `typeof value === "string"`, `value instanceof Date` and `value === null` prove it, and the code after the test has the type, as in TypeScript. `value as double` checks the cell, and throws an error when it holds something else. `null` is accepted only in a file that imports `exceljs`. A workbook that is read can be changed and saved, and it keeps its images, its notes, its tables, its charts, its pivot tables and the protection of its sheets, but drawn shapes, slicers and the newer charts of Excel, such as waterfalls, are lost for now. `book.addImage({ filename, extension })` gives the number of an image, from a file, a `buffer` or a `base64` text, and `sheet.addImage(number, place)` shows it in a range or at a place with a size in pixels. `cell.note` is a text or `{ texts }`, and is `undefined` for a cell without note. `await sheet.protect(password, options)` locks the cells, but does not encrypt the file. See [excelParts.ts](examples/excelParts.ts). `insertRow`, `insertRows`, `spliceRows`, `spliceColumns` and `duplicateRow` move the rows and the columns with what their cells hold: styles, notes, validation rules, merged ranges and names. Formulas, images, filters and conditional formats stay where they are, as in exceljs. `book.definedNames.add(place, name)` and `cell.name` name cells for the formulas. See [excelRows.ts](examples/excelRows.ts). `sheet.addTable({ name, ref, columns, rows })` makes a table with filters, stripes and a totals row that Excel computes. `table.addRow`, `removeRows`, and the changes of `ref`, `headerRow` and `totalsRow` are written in the sheet by `table.commit()`. `sheet.getTable(name)` can be `undefined`, also finds a table of a file that was read, and `sheet.removeTable(name)` leaves the cells. A name that Excel refuses is refused when compiling. See [excelTables.ts](examples/excelTables.ts). `sheet.addChart({ type, title, categories, series, range })` is an addition of rust-ts, as exceljs has no charts: a `column`, `bar`, `line`, `pie`, `doughnut`, `area` or `scatter` chart that Excel draws from the cells. Its other options are `stacked`, `legend`, `labels`, `categoryTitle` and `valueTitle`. Add `node_modules/rust-ts/prelude/exceljs.d.ts` to `include` in tsconfig.json to have its types. Under Node.js, the prelude prints a warning and the workbook is written without charts. See [excelCharts.ts](examples/excelCharts.ts). `summary.addPivotTable({ source, rows, columns, filters, values, at })` is an addition too: the first row of `source` holds the names of the fields, and each value has a `field`, a `metric` (`sum` by default), and can have a `name` and a `numFmt`. Call it when the source is filled: the totals are written in the cells, which must be empty, and Excel computes them again when it opens the file. See [excelPivots.ts](examples/excelPivots.ts). `sheet.addRow` takes an array, an object, an interface or a `Record`, and the fields go to the columns with the same `key`. An unknown option is refused when compiling, where exceljs ignores it. The errors of exceljs, such as two sheets with the same name, have the same messages and `try` catches them. `await book.xlsx.write(res);` sends the file as the reply of a route, and `await book.xlsx.writeBuffer()` gives it to `res.send`; a function that returns it has the type `Promise<ExcelJS.Buffer>`. A `NaN` or infinite number is written as `#NUM!`.

File writing and request options of `fetch` are not available yet.

### Math, dates and regular expressions

```typescript
function pages(total: int, limit: int): int {
  return Math.ceil(total / limit);
}

function frenchDate(iso: string): string {
  return iso.replace(/(\d{4})-(\d{2})-(\d{2})/, "$3/$2/$1");
}

const dayMs: double = 24 * 3600 * 1000;
const day = new Date("2026-12-28T10:00:00Z");
const next = new Date(day.getTime() + dayMs);

console.log(pages(41, 20), Math.max(...[4, 8, 2]), Math.round(19.996 * 100) / 100);
console.log(next.toISOString(), frenchDate("2026-12-28"));
```

Generated Rust:

```rust
use std::sync::LazyLock;

mod rust_ts {
    pub mod math;
    pub mod double;
    pub mod date;
    pub mod regex;
}
use rust_ts::math::rust_ts_math_round;
use rust_ts::double::rust_ts_double;
use rust_ts::date::RustTsDate;
use rust_ts::regex::RustTsRegExp;

// /(\d{4})-(\d{2})-(\d{2})/
static REGEX_1: LazyLock<crate::RustTsRegExp> = LazyLock::new(|| crate::RustTsRegExp::new(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", false));

fn pages(total: i32, limit: i32) -> i32 {
    (total as f64 / limit as f64).ceil() as i32
}

fn french_date(iso: &str) -> String {
    REGEX_1.replace(iso, "$3/$2/$1")
}

fn main() {
    let day_ms: f64 = 24.0 * 3600.0 * 1000.0;
    let day = crate::RustTsDate::parse("2026-12-28T10:00:00Z");
    let next = crate::RustTsDate::from_time(day.get_time() + day_ms);
    println!("{} {} {}", pages(41, 20), vec![4, 8, 2].iter().copied().max().expect("Math.max of an empty array"), crate::rust_ts_double(crate::rust_ts_math_round(19.996 * 100.0) / 100.0));
    println!("{} {}", next.to_iso_string(), french_date("2026-12-28"));
}
```

Output:

```text
3 8 20
2026-12-29T10:00:00.000Z 28/12/2026
```

*Node.js: same output.*

- A division of integers inside a rounding function is a real division, as in JavaScript.
- A `Date` is copied, not shared: setters apply to a local variable declared with `let`. Print dates with `toISOString()`, or for a reader with `d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })`.
- `toLocaleDateString`, `toLocaleTimeString` and `toLocaleString` need a language, and their options are literals written in the call. Only the language and `timeZone` can be variables. A language outside the six supported ones is refused by the compiler, or is a `RangeError` when it is known only at run time (Node.js accepts it). An unknown time zone is a `RangeError` too.
- A `timeZone` other than `"UTC"` uses the chrono-tz crate, so the program goes through Cargo. The order of the parts comes from the `Intl` of the Node.js that runs the compiler.
- `x.toLocaleString(language, options)` and `new Intl.NumberFormat(language, options).format(x)` follow the same rules for numbers: only the language and `currency` can be variables. An invalid currency code is a `RangeError`. When the currency is a variable, write both `minimumFractionDigits` and `maximumFractionDigits`, or neither.
- `x.toFixed(2)` rounds the exact value of the double, and `toLocaleString` its shortest text, as in JavaScript: `1.005` gives `1.00` and `1.01`. `toPrecision`, `toExponential` and `formatToParts` are refused.
- `a.localeCompare(b)` gives the order of Node.js for Latin, Greek and Cyrillic letters, accents, punctuation and currencies; other characters follow their codes. Without a language, it uses the order that French and English share, where Node.js uses the language of the machine. The languages are those of dates, and the options are `sensitivity` (`base`, `accent`, `variant`) and `numeric`, written in the call.
- `n.toString(16)` writes an int or a double in a base from 2 to 36. A base known only at run time can throw a `RangeError`.
- In `prices.reduce((sum, p) => sum + p, 0)`, the `0` takes the type that the callback gives back. An int multiplied by a double still needs a cast: `sum + line.price * (line.count as double)`.
- Regular expressions run in linear time with the `regex` crate. Lookaheads, lookbehinds and backreferences are refused, and so are `matchAll` and `test` with the `g` flag.

### Files and JSON

```typescript
import { readFile } from "node:fs/promises";

interface Config { name: string; retries: int; note?: string }

export async function main(): Promise<void> {
  try {
    const config: Config = JSON.parse(await readFile("config.json", "utf8"));
    console.log(config.name, config.retries, config.note ?? "no note");
  } catch (e) {
    console.error("cannot load the configuration:", String(e));
  }
}
```

Generated Rust:

```rust
mod rust_ts {
    pub mod error;
}
use rust_ts::error::{RustTsError, rust_ts_json_parse, rust_ts_read_file};

#[allow(dead_code)]
#[derive(serde::Deserialize)]
struct Config {
    name: String,
    retries: i32,
    #[allow(dead_code)]
    note: Option<String>,
}

#[cfg(not(test))]
fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("Tokio runtime");
    runtime.block_on(rust_ts_async_main());
}

#[cfg_attr(test, allow(dead_code))]
pub async fn rust_ts_async_main() {
    let attempt: Result<(), crate::RustTsError> = 'try_1: {
        let config: Config = match crate::rust_ts_json_parse::<Config>(&match crate::rust_ts_read_file("config.json").await.map(|bytes| String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())) {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        }) {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        };
        println!("{} {} {}", config.name, config.retries, match config.note { Some(value) => value, None => String::from("no note") });
        Ok(())
    };
    if let Err(e) = attempt {
        eprintln!("cannot load the configuration: {}", e.to_string());
    }
}
```

The program checks the JSON against the declared type. A missing field or a wrong type is a `TypeError`, where Node.js would accept the value.

## 13. Native web applications

An Express application compiles to an [Axum](https://github.com/tokio-rs/axum) server. The same file runs under Node.js with the real Express.

```typescript
import express, { type NextFunction, type Request, type Response } from "express";

interface User { id: int; name: string }

const users: User[] = [{ id: 1, name: "Ada" }];

function requireKey(req: Request, res: Response, next: NextFunction): void {
  if (req.get("X-Api-Key") !== "demo") {
    res.status(401).json({ error: "Missing key" });
    return;
  }
  next();
}

const app = express();
app.use(express.json());

app.get("/users/:id", (req, res) => {
  const user = users.find(u => `${u.id}` === req.params.id);
  if (!user) return res.status(404).json({ error: "Not found" });
  return res.json(user);
});

app.post("/users", requireKey, (req, res) => {
  const user: User = req.body;
  users.push(user);
  return res.status(201).json(user);
});

app.listen(3000, () => console.log("Server on :3000"));
```

<details>
<summary>Generated Rust</summary>

```rust
use axum::Router;
use axum::extract::Path;
use axum::middleware::from_fn;
use axum::routing::get;
use axum::routing::post;
use std::sync::LazyLock;
use std::sync::Mutex;
use std::sync::PoisonError;

mod rust_ts {
    pub mod express;
}
use rust_ts::express::{ExpressBody, ExpressIncoming, ExpressResponse, express_json, express_listen, express_not_found, express_route};

#[derive(Clone)]
#[allow(dead_code)]
#[derive(serde::Deserialize, serde::Serialize)]
struct User {
    id: i32,
    name: String,
}

static USERS: LazyLock<Mutex<Vec<User>>> = LazyLock::new(|| Mutex::new(vec![User { id: 1, name: String::from("Ada") }]));

async fn get_users_id(Path(id): Path<String>) -> ExpressResponse {
    let users_guard = USERS.lock().unwrap_or_else(PoisonError::into_inner);
    let users = &*users_guard;
    let mut res = ExpressResponse::new();
    let Some(user) = users.iter().find(|&u| {
        u.id.to_string() == id
    }).cloned() else {
        res.status(404).json(&serde_json::json!({ "error": "Not found" }));
        return res;
    };
    res.json(&user);
    res
}

async fn post_users(incoming: ExpressIncoming, body: ExpressBody) -> ExpressResponse {
    let mut users_guard = USERS.lock().unwrap_or_else(PoisonError::into_inner);
    let users = &mut *users_guard;
    let mut res = ExpressResponse::new();
    if !require_key(&incoming, &mut res) {
        return res;
    }
    let user: User = match body.decode::<User>() {
        Some(value) => value,
        None => return ExpressResponse::error(400),
    };
    users.push(user.clone());
    res.status(201).json(&user);
    res
}

fn main() {
    let app = Router::new()
        .route("/users/{id}", express_route(get(get_users_id), "GET,HEAD"))
        .route("/users", express_route(post(post_users), "POST"))
        .fallback(express_not_found)
        .layer(from_fn(express_json));
    express_listen(app, 3000, || println!("Server on :3000"));
}

fn require_key(incoming: &ExpressIncoming, res: &mut crate::ExpressResponse) -> bool {
    if incoming.get("x-api-key").as_deref() != Some("demo") {
        res.status(401).json(&serde_json::json!({ "error": "Missing key" }));
        return false;
    }
    true
}
```
</details>

```sh
rust-ts run server.ts
curl http://localhost:3000/users/1
```

| Feature | Supported | Example |
|---|---|---|
| Routes | `get`, `post`, `put`, `patch`, `delete`, `:parameters`, `*` | [users.ts](examples/http/users.ts) |
| Routers, controllers | mounted routers, instance and static methods, several files | [shop](examples/http/shop) |
| Request | `params`, `query`, `body`, `headers`, `get`, `path`, `url`, `method`, typed extra fields | [request.ts](examples/http/request.ts) |
| Response | `status`, `json`, `send`, `set`, `setHeader`, `end`, `sendFile`, `headersSent` | [headers.ts](examples/http/headers.ts) |
| Statuses alone | `sendStatus` | [statuses.ts](examples/http/statuses.ts) |
| Redirections | `redirect`, `location`, in routes and middleware | [redirects.ts](examples/http/redirects.ts) |
| Cookies | `cookie` with its options, `clearCookie`, `append` for a repeated header | [cookies.ts](examples/http/cookies.ts) |
| Files to save | `type`, `attachment`, `download` with a name and options | [downloads.ts](examples/http/downloads.ts) |
| End of a file | The callback of `sendFile` and `download`: runs once the file is sent or the client left, or gets the error and replies | [temporaryFiles.ts](examples/http/temporaryFiles.ts) |
| Middleware | on the application, a router or a route, factories, imported, error handlers with four parameters | [layers.ts](examples/http/layers.ts), [office](examples/http/office) |
| Request context | `AsyncLocalStorage` | [context.ts](examples/http/context.ts) |
| Static files | `express.static`, ranges, conditional requests, options | [files.ts](examples/http/files.ts) |
| Forms, uploads | `express.urlencoded`, `multer` in memory | [forms.ts](examples/http/forms.ts), [uploads.ts](examples/http/uploads.ts) |
| Cookies of the request | `cookie-parser`: `req.cookies`, `req.signedCookies`, signed cookies, objects | [sessions.ts](examples/http/sessions.ts) |
| Packages | `cors`, `morgan`, `helmet`, `express-rate-limit` | [security.ts](examples/http/security.ts), [limits.ts](examples/http/limits.ts) |

Shared variables that a handler modifies are placed behind a lock, which is released before each `await`.

Differences from Express to know before a migration:

- Routes distinguish case and the final slash: `/HELLO` and `/hello/` do not match `/hello`.
- A body that does not fit the declared type gives a 400 response.
- `res.json` and `res.send` do not compute an `ETag`.
- An index out of range, an unset `x!` and the error of a function kept in a field, an array or a `Map` give the 500 page without running the error handler.
- The error handler of a middleware cannot read shared variables. That of a route in an imported file only uses its parameters and global objects.
- `res.render`, `res.format`, `res.jsonp` and `req.ip` are not supported. Other npm middleware cannot be compiled.

## 14. PostgreSQL, WebSockets and Socket.IO

### PostgreSQL with pg

The `pg` package compiles to [SQLx](https://github.com/launchbadge/sqlx). This program needs a database:

```typescript
import pg from "pg";

interface User { id: int; name: string; email?: string }

async function rename(pool: pg.Pool, id: int, name: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE users SET name = $1 WHERE id = $2", [name, id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "" });
  await rename(pool, 1, "Grace");
  const result = await pool.query("SELECT id, name, email FROM users WHERE id > $1", [0]);
  for (const user of result.rows as User[]) console.log(user.id, user.name, user.email ?? "-");
  await pool.end();
}
```

<details>
<summary>Generated Rust</summary>

```rust
mod rust_ts {
    pub mod error;
    pub mod env;
    pub mod postgres;
}
use rust_ts::error::RustTsError;
use rust_ts::env::rust_ts_env;
use rust_ts::postgres::{RustTsPgResult, rust_ts_pg_connect, rust_ts_pg_pool};

#[allow(dead_code)]
#[derive(sqlx::FromRow)]
struct User {
    id: i32,
    name: String,
    #[allow(dead_code)]
    email: Option<String>,
}

async fn rename(pool: &sqlx::PgPool, id: i32, name: String) {
    let mut client = crate::rust_ts_pg_connect(pool).await;
    let attempt: Result<(), crate::RustTsError> = 'try_1: {
        let attempt: Result<(), crate::RustTsError> = 'try_2: {
            match crate::RustTsPgResult::try_count(sqlx::raw_sql("BEGIN").execute(client.as_mut()).await) {
                Ok(value) => value,
                Err(error) => break 'try_2 Err(error),
            };
            match crate::RustTsPgResult::try_count(sqlx::query("UPDATE users SET name = $1 WHERE id = $2").bind(&*name).bind(id).execute(client.as_mut()).await) {
                Ok(value) => value,
                Err(error) => break 'try_2 Err(error),
            };
            match crate::RustTsPgResult::try_count(sqlx::raw_sql("COMMIT").execute(client.as_mut()).await) {
                Ok(value) => value,
                Err(error) => break 'try_2 Err(error),
            };
            Ok(())
        };
        if let Err(e) = attempt {
            match crate::RustTsPgResult::try_count(sqlx::raw_sql("ROLLBACK").execute(client.as_mut()).await) {
                Ok(value) => value,
                Err(error) => break 'try_1 Err(error),
            };
            break 'try_1 Err(e);
        }
        Ok(())
    };
    drop(client);
    if let Err(error) = attempt {
        error.uncaught();
    }
}

#[cfg(not(test))]
fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("Tokio runtime");
    runtime.block_on(rust_ts_async_main());
}

#[cfg_attr(test, allow(dead_code))]
pub async fn rust_ts_async_main() {
    let pool = crate::rust_ts_pg_pool(&(match crate::rust_ts_env("DATABASE_URL") { Some(value) => value, None => String::from("") }));
    rename(&pool, 1, String::from("Grace")).await;
    let result = crate::RustTsPgResult::rows(sqlx::query("SELECT id, name, email FROM users WHERE id > $1").bind(0).fetch_all(&pool).await);
    for user in (result.decode::<User>()).iter() {
        println!("{} {} {}", user.id, user.name, match user.email.clone() { Some(value) => value, None => String::from("-") });
    }
    pool.close().await;
}
```
</details>

- Rows are decoded by column name into an interface. Use an optional field for a nullable column.
- Pools, transactions, arrays, dates, dynamic SQL with typed parameters and `res.json(result.rows)` are supported. Always pass values as `$1`, `$2`, never inside the SQL text.
- Prefer `TIMESTAMPTZ` columns for dates sent by the program. In native code a `long` field receives a number for `BIGINT`, where pg gives a string.

See [users.ts](examples/db/users.ts), [pool.ts](examples/db/pool.ts), [filters.ts](examples/db/filters.ts) and [events.ts](examples/db/events.ts).

### WebSockets with ws

```typescript
import express from "express";
import { WebSocketServer } from "ws";

const app = express();
const server = app.listen(3000);
const wss = new WebSocketServer({ server, path: "/chat" });

wss.on("connection", (ws) => {
  ws.send(`welcome, ${wss.clients.size} online`);
  ws.on("message", (data, isBinary) => {
    ws.send(data, { binary: isBinary });
  });
  ws.on("close", (code) => console.log(`close ${code}`));
});
```

The server must be attached to Express in this form, with the connection handler as the last statement. `send`, `close`, `readyState`, `wss.clients` and the `message`, `close` and `error` events are supported. Async listeners, `ping`, `pong` and WebSocket clients are not. See [chat.ts](examples/http/chat.ts).

### Socket.IO

A Socket.IO 4 server attached to Express supports `emit`, rooms, broadcasts, one connection middleware and the PostgreSQL adapter, which relays messages between Rust and Node.js servers. Acknowledgements and custom namespaces are not supported. See [socket.ts](examples/http/socket.ts) and [socketCluster.ts](examples/http/socketCluster.ts).

## 15. Native Rust integration

### Rust libraries

```typescript
import { Duration } from "rust:std/time";
import { Uuid } from "rust:uuid";

const delay: Duration = Duration.fromMillis(1250);
console.log(delay.asMillis(), delay.asSecsF64(), Uuid.nil().isNil());
```

Generated Rust:

```rust
mod rust_ts {
    pub mod double;
}
use rust_ts::double::rust_ts_double;

fn main() {
    let delay: std::time::Duration = std::time::Duration::from_millis(1250);
    println!("{} {} {}", delay.as_millis(), crate::rust_ts_double(delay.as_secs_f64()), ::uuid::Uuid::nil().is_nil());
}
```

Output:

```text
1250 1.25 true
```

*Native only.*

`Duration` and `Uuid` are the only two bindings for now.

### Your own Rust modules

A module may have a hand-written Rust twin. Node.js runs `stats.ts`, and rust-ts uses `stats.rs` from the same folder instead:

```typescript
export function median(values: double[]): double {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}
```

```rust
pub fn median(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    sorted[sorted.len() / 2]
}
```

```typescript
import { median } from "./stats";

console.log(median([4.5, 1.5, 3.5]));
```

Output:

```text
3.5
```

*Node.js: same output.*

Each exported function needs a `pub fn` with the same name in snake case and matching types: numbers, booleans, strings, arrays, optional values and interfaces. The compiler passes each argument as the Rust signature asks. The Rust code cannot use external crates yet. See [twin](examples/twin).

### Threads

```typescript
function sum(values: int[]): long {
  let total: long = 0;
  for (const value of values) total += value as long;
  return total;
}

const done = new Mutex<int>(0);
const parts = [[1, 2], [3, 4], [5]];
let handles: JoinHandle<long>[] = [];
for (const part of parts) {
  handles.push(spawn(() => {
    done.update(n => n + 1);
    return sum(part);
  }));
}
let total: long = 0;
for (const handle of handles) total += handle.join();
console.log(total, done.get());
```

Generated Rust:

```rust
use std::sync::Arc;
use std::sync::Mutex;
use std::thread;

fn sum(values: &Vec<i32>) -> i64 {
    let mut total: i64 = 0;
    for value in values.iter().copied() {
        total += value as i64;
    }
    total
}

fn main() {
    let done = Arc::new(Mutex::new(0));
    let parts = vec![vec![1, 2], vec![3, 4], vec![5]];
    let mut handles: Vec<thread::JoinHandle<i64>> = vec![];
    for part in parts.iter() {
        handles.push(thread::spawn({
            let done = done.clone();
            let part = part.clone();
            move || {
                {
                    let mut guard = done.lock().unwrap();
                    let n = *guard;
                    *guard = n + 1;
                }
                sum(&part)
            }
        }));
    }
    let mut total: i64 = 0;
    for handle in handles {
        total += handle.join().unwrap();
    }
    println!("{total} {}", { let snapshot = *done.lock().unwrap(); snapshot });
}
```

Output:

```text
15 3
```

*Native only.*

Captured values move into the thread, or are cloned if they are read again later. A thread cannot modify a captured variable.

| Type | Methods | Rust |
|---|---|---|
| `Mutex<T>` | `get`, `set`, `update`, `lock` | `Arc<Mutex<T>>` |
| `RwLock<T>` | `get`, `set`, `update`, `read`, `write` | `Arc<RwLock<T>>` |
| `AtomicI32`, `AtomicI64`, `AtomicUsize`, `AtomicBool` | `load`, `store`, `swap`, `compareExchange` and integer fetch operations | `Arc<Atomic...>`, default `SeqCst` with explicit ordering literals |
| `SpinLock<T>` | `get`, `set`, `update`, `lock` for short critical sections | `Arc<spin::Mutex<T>>` |
| `UnsafeCell<T>` | Thread-local Copy values with `read` and `write` inside a documented unsafe block | `core::cell::UnsafeCell<T>` |
| `channel<T>()` | `send`, `close`; `recv`, `tryRecv`, `for...of` | `mpsc::channel` |

```typescript
const [tx, rx] = channel<int>();
for (let id = 1; id <= 3; id++) {
  spawn(() => tx.send(id * 10));
}
tx.close();  // otherwise the loop below would never end
let total = 0;
for (const value of rx) total += value;
console.log(total);
```

Output:

```text
60
```

*Native only.*

Locks and atomics can be direct fields. Channel endpoints and thread handles remain local. See [atomicOrders.ts](examples/atomicOrders.ts). Loads and failed comparisons accept Relaxed, Acquire and SeqCst. Stores accept Relaxed, Release and SeqCst. Read-modify-write operations also accept AcqRel. `atomicFence(order)` excludes Relaxed. An omitted failure order follows the success order with Release reduced to Relaxed and AcqRel to Acquire.

### Shared ownership

`Rc` gives several owners to one value, `Weak` refers to it without keeping it alive, and `RefCell` allows changes behind it:

```typescript
const notes = new Rc(new RefCell<string[]>(["first"]));
const alias = notes;
alias.value.borrowMut(list => { list.push("second"); });
console.log(notes.value.borrow(list => list.length), notes.strongCount(), notes.ptrEq(alias));

const weak: Weak<RefCell<string[]>> = notes.downgrade();
console.log(weak.upgrade().isSome());
```

Generated Rust:

```rust
use std::cell::RefCell;
use std::rc::Rc;
use std::rc::Weak;

fn main() {
    let notes = Rc::new(RefCell::new(vec![String::from("first")]));
    let alias = notes.clone();
    {
        let mut guard = (*alias).borrow_mut();
        let list = &mut *guard;
        list.push(String::from("second"));
    }
    println!("{} {} {}", {
        let guard = (*notes).borrow();
        let list = &*guard;
        list.len() as i32
    }, (Rc::strong_count(&notes) as i32), Rc::ptr_eq(&notes, &alias));
    let weak: Weak<RefCell<Vec<String>>> = Rc::downgrade(&notes);
    println!("{}", weak.upgrade().is_some());
}
```

Output:

```text
2 2 true
true
```

*Native only.*

Use `Arc` between threads, with a `Mutex` or an `RwLock` inside to change the value. See [sharedOwnership.ts](examples/sharedOwnership.ts) for a tree with parent links.

## 16. Resource management

A class with a `[Symbol.dispose]` method implements Rust's `Drop`:

```typescript
class Guard {
  name: string;
  constructor(name: string) { this.name = name; }
  [Symbol.dispose](): void { console.log("close", this.name); }
}

function work(): void {
  using outer = new Guard("outer");
  using inner = new Guard("inner");
  drop(inner);
  console.log("working with", outer.name);
}

work();
```

Generated Rust:

```rust
struct Guard {
    name: String,
}

impl Guard {
    fn new(name: String) -> Self {
        Self { name }
    }
}

impl std::ops::Drop for Guard {
    fn drop(&mut self) {
        println!("close {}", self.name);
    }
}

fn work() {
    #[allow(unused_variables)]
    let outer = Guard::new(String::from("outer"));
    #[allow(unused_variables)]
    let inner = Guard::new(String::from("inner"));
    std::mem::drop(inner);
    println!("working with {}", outer.name);
}

fn main() {
    work();
}
```

Output:

```text
close inner
working with outer
close outer
```

*Native only.*

- Resources are released at the end of their block, in reverse order, including after `return`, `break` or an exception.
- `drop(x)` releases a value at once. Reading it afterwards is refused. Under Node.js, the prelude provides it for a resource declared with `const`; a `using` would be released twice.
- The destructor applies to every instance of the class, even one declared with `const`.
- `for (using r of open())` releases each value of a generator or an iterator class at the end of its iteration.
- `await using x = ...` awaits `async [Symbol.asyncDispose]()` on every exit path ([resources.ts](examples/resources.ts)).

## 17. Advanced abstractions

### Operators on classes

A class implements an operator interface, and your code calls its methods. Rust receives real operators:

```typescript
class Vec2 implements Add<Vec2, Vec2>, Mul<double, Vec2> {
  x: double;
  y: double;

  constructor(x: double, y: double) {
    this.x = x;
    this.y = y;
  }

  add(other: Vec2): Vec2 { return new Vec2(this.x + other.x, this.y + other.y); }
  mul(k: double): Vec2 { return new Vec2(this.x * k, this.y * k); }
}

function middle(a: Vec2, b: Vec2): Vec2 {
  return a.add(b).mul(0.5);
}

const m = middle(new Vec2(0.0, 1.0), new Vec2(3.0, 4.0));
console.log(m.x, m.y);
```

<details>
<summary>Generated Rust</summary>

```rust
mod rust_ts {
    pub mod double;
}
use rust_ts::double::rust_ts_double;

struct Vec2 {
    x: f64,
    y: f64,
}

impl Vec2 {
    fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    fn add(&self, other: &Vec2) -> Vec2 {
        Vec2::new(self.x + other.x, self.y + other.y)
    }

    fn mul(&self, k: f64) -> Vec2 {
        Vec2::new(self.x * k, self.y * k)
    }
}

impl std::ops::Add<&Vec2> for &Vec2 {
    type Output = Vec2;
    fn add(self, rhs: &Vec2) -> Self::Output {
        Vec2::add(self, rhs)
    }
}

impl std::ops::Mul<f64> for &Vec2 {
    type Output = Vec2;
    fn mul(self, rhs: f64) -> Self::Output {
        Vec2::mul(self, rhs)
    }
}

fn middle(a: &Vec2, b: &Vec2) -> Vec2 {
    &(a + b) * 0.5
}

fn main() {
    let m = middle(&Vec2::new(0.0, 1.0), &Vec2::new(3.0, 4.0));
    println!("{} {}", crate::rust_ts_double(m.x), crate::rust_ts_double(m.y));
}
```
</details>

Output:

```text
1.5 2.5
```

*Node.js: same output.*

The interfaces are `Add`, `Sub`, `Mul`, `Div`, `Rem`, `Neg` and `Index` (`get` and `set` become `t[i]`, and `t.set(i, t.get(i) + 1)` becomes `t[i] += 1`). `get` may also read a `Map` field: `return this.map.get(key)!;`. `AddAssign`, `SubAssign`, `MulAssign`, `DivAssign` and `RemAssign` turn `a.addAssign(b)` into `a += &b`.

An operator interface is also a bound: `function total<T extends Add<T, T>>(xs: T[], zero: T): T` becomes `where for<'a> &'a T: std::ops::Add<&'a T, Output = T>`. The operand is `T`, another class (`T extends Add<Vat, T>`), another type parameter or a number. See [operatorBounds.ts](examples/operatorBounds.ts).

The bounds also work on classes, interfaces, generators and generic methods of interfaces ([operatorClasses.ts](examples/operatorClasses.ts)):

| TypeScript | Rust |
|---|---|
| `class Ledger<T extends Add<T, T>>` | `impl<T> Ledger<T> where for<'a> &'a T: std::ops::Add<&'a T, Output = T>` |
| `T extends Index<int, V>`, `t.get(i)` | `T: std::ops::Index<i32, Output = V>`, `t[i]` |
| `T extends IndexMut<int, V>`, `t.set(i, v)` | `T: std::ops::IndexMut<i32, Output = V>`, `t[i] = v` |

A class that implements `Index` with `set` can be given to an `IndexMut` bound. The key of an `Index` bound is an integer or a string.

### Iterators written by hand

```typescript
class Countdown implements IterableIterator<int> {
  n: int;
  constructor(start: int) { this.n = start; }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  [Symbol.iterator]() { return this; }
}

console.log([...new Countdown(3)].join(" "));
```

Generated Rust:

```rust
struct Countdown {
    n: i32,
}

impl Countdown {
    fn new(start: i32) -> Self {
        Self { n: start }
    }
}

impl Iterator for Countdown {
    type Item = i32;

    fn next(&mut self) -> Option<i32> {
        if self.n == 0 {
            return None;
        }
        self.n -= 1;
        Some(self.n + 1)
    }
}

fn main() {
    println!("{}", {
        use std::fmt::Write as _;
        let (values, sep) = (&Countdown::new(3).collect::<Vec<_>>(), " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```

Output:

```text
3 2 1
```

*Node.js: same output.*

### Default methods

An abstract class without fields is a trait with default methods:

```typescript
abstract class Score {
  abstract points(): int;
  twice(): int { return this.points() * 2; }
}

class Player extends Score {
  points(): int { return 5; }
}

console.log(new Player().twice());
```

Generated Rust:

```rust
trait Score {
    fn points(&self) -> i32;
    fn twice(&self) -> i32 {
        self.points() * 2
    }
}

struct Player;

impl Player {
    fn new() -> Self {
        Self
    }
}

impl Score for Player {
    fn points(&self) -> i32 {
        5
    }
}

impl Default for Player {
    fn default() -> Self {
        Self::new()
    }
}

fn main() {
    println!("{}", Player::new().twice());
}
```

Output:

```text
10
```

*Node.js: same output.*

### Blanket implementations

```typescript
interface Show { show(): string }
interface Print { print(): void }

/** @blanket Print */
function print<T extends Show>(value: T): void {
  console.log(value.show());
}

class Status implements Show {
  show(): string { return "ready"; }
}

print(new Status());
```

<details>
<summary>Generated Rust</summary>

```rust
trait Show {
    fn show(&self) -> String;
}

trait Print {
    fn print(&self);
}

/** @blanket Print */
fn print<T: Show>(value: &T) {
    println!("{}", value.show());
}

struct Status;

impl Status {
    fn new() -> Self {
        Self
    }
}

impl Show for Status {
    fn show(&self) -> String {
        String::from("ready")
    }
}

impl Default for Status {
    fn default() -> Self {
        Self::new()
    }
}

fn main() {
    <Status as Print>::print(&Status::new());
}

impl<T: Show> Print for T {
    fn print(&self) {
        print(self)
    }
}
```
</details>

Output:

```text
ready
```

*Node.js: same output.*

Every class that implements `Show` also receives `Print` in Rust.

The interfaces can be generic, with the parameters of the target written before the receiver: `function pair<T, S extends Source<T>>(source: S): T[]` gives `impl<T, S: Source<T>> Pairs<T> for S`. An operator can be a bound (`T extends Priced & Add<Vat, T>`), and a body that copies the value adds `Clone` to the implementation. See [genericImpls.ts](examples/genericImpls.ts).

### Associated types

The JSDoc tag `@associatedType` turns a type parameter of an interface into an associated type. `ReturnType<S["read"]>` names it in a function that accepts any source:

```typescript
/** @associatedType Item */
interface Source<Item> {
  read(): Item;
}

class Counter implements Source<int> {
  private count: int = 0;
  read(): int {
    this.count += 1;
    return this.count;
  }
}

function total<S extends Source<int>>(source: S, times: int): int {
  let sum = 0;
  for (let i = 0; i < times; i++) sum += source.read();
  return sum;
}

function take<S extends Source<unknown>>(source: S, count: int): ReturnType<S["read"]>[] {
  let items: ReturnType<S["read"]>[] = [];
  for (let i = 0; i < count; i++) items.push(source.read() as ReturnType<S["read"]>);
  return items;
}

let counter = new Counter();
console.log(total(counter, 3), take(counter, 2).join(" "));
```

<details>
<summary>Generated Rust</summary>

```rust
/** @associatedType Item */
trait Source {
    type Item;
    fn read(&mut self) -> Self::Item;
}

struct Counter {
    count: i32,
}

impl Counter {
    fn new() -> Self {
        Self { count: 0 }
    }
}

impl Source for Counter {
    type Item = i32;
    fn read(&mut self) -> i32 {
        self.count += 1;
        self.count
    }
}

impl Default for Counter {
    fn default() -> Self {
        Self::new()
    }
}

fn total<S: Source<Item = i32>>(source: &mut S, times: i32) -> i32 {
    let mut sum = 0;
    for _ in 0..times {
        sum += source.read();
    }
    sum
}

fn take<S: Source>(source: &mut S, count: i32) -> Vec<S::Item> {
    let mut items: Vec<S::Item> = vec![];
    for _ in 0..count {
        items.push(source.read());
    }
    items
}

fn main() {
    let mut counter = Counter::new();
    println!("{} {}", total::<Counter>(&mut counter, 3), {
        use std::fmt::Write as _;
        let (values, sep) = (&take::<Counter>(&mut counter, 2), " ");
        let mut text = String::new();
        for (i, value) in values.iter().enumerate() {
            if i != 0 { text.push_str(sep); }
            write!(text, "{}", value).unwrap();
        }
        text
    });
}
```
</details>

Output:

```text
6 4 5
```

*Node.js: same output.*

### Lending values

`@lends Item` makes the method return a reference to the data of the object instead of a copy (a generic associated type in Rust):

```typescript
/**
 * @associatedType Item
 * @lends Item
 */
interface Reader<Item> {
  next(): Item | undefined;
}

class Rows implements Reader<string[]> {
  private rows: string[][];
  private position: int = 0;

  constructor(rows: string[][]) {
    this.rows = rows;
  }

  next(): string[] | undefined {
    if (this.position >= this.rows.length) return undefined;
    this.position += 1;
    return this.rows[this.position - 1];
  }
}

function widest<R extends Reader<string[]>>(reader: R): int {
  let best = 0;
  let row = reader.next();
  while (row !== undefined) {
    best = Math.max(best, row.length);
    row = reader.next();
  }
  return best;
}

console.log(widest(new Rows([["a"], ["b", "c"]])));
```

<details>
<summary>Generated Rust</summary>

```rust
/**
 * @associatedType Item
 * @lends Item
 */
trait Reader {
    type Item<'a> where Self: 'a;
    fn next(&mut self) -> Option<Self::Item<'_>>;
}

struct Rows {
    rows: Vec<Vec<String>>,
    position: i32,
}

impl Rows {
    fn new(rows: Vec<Vec<String>>) -> Self {
        Self { rows, position: 0 }
    }
}

impl Reader for Rows {
    type Item<'a> = &'a Vec<String>;
    fn next(&mut self) -> Option<&Vec<String>> {
        if self.position >= (self.rows.len() as i32) {
            return None;
        }
        self.position += 1;
        Some(&self.rows[(self.position - 1) as usize])
    }
}

fn widest<R: for<'a> Reader<Item<'a> = &'a Vec<String>>>(reader: &mut R) -> i32 {
    let mut best = 0;
    while let Some(row) = reader.next() {
        best = best.max(row.len() as i32);
    }
    best
}

fn main() {
    println!("{}", widest::<Rows>(&mut Rows::new(vec![vec![String::from("a")], vec![String::from("b"), String::from("c")]])));
}
```
</details>

Output:

```text
2
```

*Node.js: same output.*

A lent value is valid until the next call on the object. The compiler refuses a later read, and copies the value where you store it.

### Containers chosen by a class

`Kind` declares a type constructor, and `Apply<F, T>` applies it:

```typescript
interface ListOf extends Kind {
  readonly type: this["T"][];
}

interface Family<F extends Kind> {
  make<T>(value: T): Apply<F, T>;
  size<T>(items: Apply<F, T>): int;
}

class Lists implements Family<ListOf> {
  make<T>(value: T): T[] { return [value]; }
  size<T>(items: T[]): int { return items.length; }
}

function total<F extends Kind, M extends Family<F>>(family: M): int {
  return family.size(family.make(1)) + family.size(family.make("a"));
}

console.log(total<ListOf, Lists>(new Lists()));
```

<details>
<summary>Generated Rust</summary>

```rust
type ListOf<T> = Vec<T>;

trait Family {
    type F<T>;
    fn make<T>(&self, value: T) -> Self::F<T>;
    fn size<T>(&self, items: &Self::F<T>) -> i32;
}

struct Lists;

impl Lists {
    fn new() -> Self {
        Self
    }
}

impl Family for Lists {
    type F<T> = ListOf<T>;
    fn make<T>(&self, value: T) -> Vec<T> {
        vec![value]
    }
    fn size<T>(&self, items: &Vec<T>) -> i32 {
        items.len() as i32
    }
}

impl Default for Lists {
    fn default() -> Self {
        Self::new()
    }
}

fn total<M: Family>(family: &M) -> i32 {
    family.size::<i32>(&family.make::<i32>(1)) + family.size::<String>(&family.make::<String>(String::from("a")))
}

fn main() {
    println!("{}", total::<Lists>(&Lists::new()));
}
```
</details>

Output:

```text
2
```

*Node.js: same output.*

A class can take a kind too, when another parameter knows it: `class Shelf<F extends Kind, C extends Container<F>>` becomes `struct Shelf<C: Container>`. An abstract class can have generic methods. See [genericImpls.ts](examples/genericImpls.ts).

An interface with a `Kind` parameter, or with both type parameters and a generic method, is a constraint only: it cannot be the type of a value.

## 18. Contracts, tests and WebAssembly

### Contracts

```typescript
function divide(a: int, b: int): int {
  requires(a >= 0);
  requires(b > 0);
  ensures((result: int) => result >= 0 && result <= a);
  return a / b;
}

console.log(divide(17, 5));
```

Generated Rust:

```rust
fn divide(a: i32, b: i32) -> i32 {
    assert!(a >= 0, "{}", "precondition violated: a >= 0");
    assert!(b > 0, "{}", "precondition violated: b > 0");
    let __rust_ts_result = (|| -> i32 {
        a / b
    })();
    assert!(__rust_ts_result >= 0 && __rust_ts_result <= a, "{}", "postcondition violated: result >= 0 && result <= a");
    __rust_ts_result
}

fn main() {
    println!("{}", divide(17, 5));
}
```

Output:

```text
3
```

*Native only.*

`requires` is checked on entry and `ensures` on each return, in release builds too. A violation stops the program and names the condition. Conditions must be pure: the compiler refuses writes, output and `Math.random()`, also in the functions they call.

`rust-ts verify app.ts` asks Z3 to prove the contracts, the preconditions of each call, and the absence of overflow and division by zero. Each obligation is `proved`, `counterexample` or `unproved`. It covers pure functions on integers and booleans, in a single file; loops, strings, floats and `Result` are outside its scope. See [verify.ts](examples/verify.ts), which contains obligations refuted on purpose.

### Built-in tests

```typescript
export function add(a: int, b: int): int {
  return a + b;
}
```

```typescript
import { add } from "./add";

test("addition", () => {
  const result = add(2, 3);
  assert(result === 5, `Unexpected result ${result}`);
});
```

```sh
rust-ts test                                # search the current folder
rust-ts test checks.ts -- --list            # list the tests
rust-ts test checks.ts -- addition          # filter by name
```

Test bodies are synchronous. Overflow checks are enabled. The exit code is not zero if a test or a build fails, or if no test is found.

### WebAssembly

```typescript
export function addNumbers(a: int, b: int): int { return a + b; }
export function half(x: double): double { return x / 2.0; }
```

```sh
rustup target add wasm32-unknown-unknown
rust-ts build lib.ts --wasm -o math.wasm    # also writes math.mjs
```

```js
import { readFile } from "node:fs/promises";
import { instantiate } from "./math.mjs";

const math = await instantiate(await readFile(new URL("./math.wasm", import.meta.url)));
console.log(math.addNumbers(2, 3), math.half(7));
```

Exports are synchronous functions of numbers and booleans, in a single file without `main` or Cargo dependency. A `long` is a JavaScript `BigInt`.

## 19. Performance and migration

The generated Rust uses slices, moves values at their last use, fuses iterator chains and avoids intermediate arrays. The project aims to stay within 5% of hand-written Rust. `npm run bench` checks it on seven programs (integers, doubles, arrays, text, `Map`, objects and JSON): each one is compared with the same program written by hand, and with Node.js. On the machine of [bench/RESULTS.md](bench/RESULTS.md), all of them are within 2%. `npm run bench:http` loads an Express server in the same way, against one written by hand with Axum: the five routes serve 95% to 98% of its requests per second ([results](bench/http/RESULTS.md)). Databases, WebSockets and uploads are not measured, so measure your own workload with a release build, and compare the outputs before the timings.

Some forms give faster Rust:

- `for (let i = 0; i < xs.length; i++)` uses a `usize` counter when `i` only serves as an index, or starts an inner loop (`let j = i + 1`).
- A loop whose only statement combines numbers of several arrays at the same index, such as `row[j] += factor * b[k][j]`, checks the bounds once and visits the arrays together.
- `Math.floor(n / 2)` with an `int` and a constant is an integer division.
- `m.set(k, (m.get(k) ?? 0) + n)` looks the key up once.
- `` text += `...` `` writes directly into the text.
- `for (const word of text.split(" "))` reads the words in place when the loop does not change `text`.

To compile an existing TypeScript project:

1. Start with a module that has few dependencies, and run `rust-ts` on it. Each refusal gives a location, and often a replacement.
2. Replace `null` by `undefined`, `any` by a declared type, and decimal `number` by `double`.
3. Declare with `let` the arrays and objects that you modify.
4. Look for objects shared through several variables: they become copies. Use an identifier, or `Rc`.
5. Compare the outputs under Node.js and natively, then move to the modules that import it.

CommonJS (`require`, `module.exports`) and JavaScript sources are not compiled. Convert them to TypeScript modules first.

### Differences from Node.js

| Subject | Node.js | rust-ts |
|---|---|---|
| `number` | 64-bit float | 32-bit integer; `double` for floats |
| `b = a` on an object | shares the object | copies the value |
| A change of an object held in two places (`let l = [...PLANS]; l[0].price = 12;`) | both show it | compile error when the other place, or a module constant, would keep the old object: copy it on purpose with `{ ...p }` or `structuredClone`. See [constantCopies.ts](examples/constantCopies.ts) |
| `xs[i]` out of range | `undefined` | stops the program |
| Object keys of a `Map` | by identity | by `equals` |
| `parseInt(text)` | number or NaN | `Result`; use `Number.parseInt` for the JavaScript behavior |
| `params.get(name)` of a missing parameter | `null` | `None`, printed and sent in JSON as `null`; `=== undefined` is refused, use `??` or `== undefined` |
| Printing an array of doubles, or a double in a generic function `<T>` | `[ 1e+21, 2 ]` | `[1e21, 2.0]`: the digits of Rust |
| JSON of another shape | accepted | `TypeError`, or a 400 response |

## 20. Limitations and feature index

### Not available yet

| Area | Missing |
|---|---|
| Language | inheritance between concrete classes, `super.method()`, static texts, arrays and objects that change, top-level `await`, `null`, `any`, unions of literals (`"a" \| "b"`) |
| Arrays and strings | `substr` |
| Node.js | writing files with `node:fs/promises`, streams, `fetch` options, most npm packages |
| Async | stored promises, `Promise.race`, `Promise.allSettled` |
| Traits and macros | values of a generic interface (`Repo<T>`) that has a generic method, Cargo features of an imported derive crate, `break` or an export in a function with any number of arguments, other uses of `macro_rules!` |
| Systems programming | escaping or partially initialized `MaybeUninit`, non-Copy pointer reads and writes, C macro expansion and custom typedefs, streaming child processes, sending signals and raw sockets, SIMD beyond f32x4, board-specific startup and vector tables, user-defined allocator implementations |

The [roadmap](next_steps.md) follows each of these points.

### Where to find each feature

| Feature | Section | Example |
|---|---|---|
| Integers and conversions | [3](#3-types-and-arithmetic) | [integers.ts](examples/integers.ts), [conversions.ts](examples/conversions.ts), [quantities.ts](examples/quantities.ts) |
| Closures, top-level arrows | [4](#4-functions-and-control-flow) | [iterators.ts](examples/iterators.ts), [arrowFunctions.ts](examples/arrowFunctions.ts) |
| Views and borrowed returns | [5](#5-ownership-borrowing-and-mutation) | [views.ts](examples/views.ts), [borrowedReturns.ts](examples/borrowedReturns.ts), [lentParts.ts](examples/lentParts.ts) |
| Changes through another name | [5](#5-ownership-borrowing-and-mutation) | [writtenReturns.ts](examples/writtenReturns.ts), [changedElements.ts](examples/changedElements.ts), [elementMoves.ts](examples/elementMoves.ts) |
| Any number of arguments | [5](#5-ownership-borrowing-and-mutation) | [variadics.ts](examples/variadics.ts) |
| Array methods, spreads | [6](#6-arrays-and-collections) | [arrayMethods.ts](examples/arrayMethods.ts), [arraySpread.ts](examples/arraySpread.ts) |
| String methods | [3](#3-types-and-arithmetic) | [textMethods.ts](examples/textMethods.ts) |
| Lazy iterators | [6](#6-arrays-and-collections) | [lazyIterators.ts](examples/lazyIterators.ts) |
| Records | [6](#6-arrays-and-collections) | [records.ts](examples/records.ts) |
| Destructuring, object rest | [6](#6-arrays-and-collections), [7](#7-objects-interfaces-classes-and-generics) | [destructuring.ts](examples/destructuring.ts), [restProperties.ts](examples/restProperties.ts) |
| Generics | [7](#7-objects-interfaces-classes-and-generics) | [genericMethods.ts](examples/genericMethods.ts), [genericTraits.ts](examples/genericTraits.ts), [multipleBounds.ts](examples/multipleBounds.ts) |
| Optional values | [8](#8-optional-values-and-errors) | [optional.ts](examples/optional.ts), [optionalChain.ts](examples/optionalChain.ts), [truthiness.ts](examples/truthiness.ts), [optionalFields.ts](examples/optionalFields.ts), [cachedValues.ts](examples/cachedValues.ts) |
| Option and Result | [8](#8-optional-values-and-errors) | [optionResult.ts](examples/optionResult.ts) |
| Pattern matching | [9](#9-pattern-matching) | [matchGuards.ts](examples/matchGuards.ts), [matchLists.ts](examples/matchLists.ts), [likePatterns.ts](examples/likePatterns.ts), [unionPatterns.ts](examples/unionPatterns.ts) |
| Union narrowing | [9](#9-pattern-matching) | [unionGuards.ts](examples/unionGuards.ts), [unionUpdates.ts](examples/unionUpdates.ts) |
| Modules | [10](#10-modules-and-project-layout) | [modules](examples/modules), [barrel](examples/barrel), [packages](examples/packages) |
| Async, streams | [11](#11-async-programming) | [promises.ts](examples/promises.ts), [asyncStreams.ts](examples/asyncStreams.ts) |
| Threads, channels | [15](#15-native-rust-integration) | [threads.ts](examples/threads.ts), [channels.ts](examples/channels.ts) |
| Resources | [16](#16-resource-management) | [dispose.ts](examples/dispose.ts) |
| Operators, iterators, generators | [17](#17-advanced-abstractions) | [operators.ts](examples/operators.ts), [classIterators.ts](examples/classIterators.ts), [generators.ts](examples/generators.ts), [iterables.ts](examples/iterables.ts) |
| Traits | [17](#17-advanced-abstractions) | [defaultMethods.ts](examples/defaultMethods.ts), [anyStore.ts](examples/anyStore.ts), [anyRepo.ts](examples/anyRepo.ts), [blankets.ts](examples/blankets.ts), [associatedBounds.ts](examples/associatedBounds.ts), [projections.ts](examples/projections.ts), [lending.ts](examples/lending.ts), [kinds.ts](examples/kinds.ts), [genericImpls.ts](examples/genericImpls.ts) |
| Derives, compile-time functions | [12](#12-standard-apis-and-nodejs-compatibility) | [derives.ts](examples/derives.ts), [deriveMacros.ts](examples/deriveMacros.ts), [crateDerives.ts](examples/crateDerives.ts), [compileTime.ts](examples/compileTime.ts), [compileTimeTexts.ts](examples/compileTimeTexts.ts) |
| Contracts, WebAssembly | [18](#18-contracts-tests-and-webassembly) | [contracts.ts](examples/contracts.ts), [wasm.ts](examples/wasm.ts) |
