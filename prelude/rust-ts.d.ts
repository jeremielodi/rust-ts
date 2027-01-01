// rust-ts declarations for the editor: they let VS Code (TypeScript) recognize
// the types and functions specific to rust-ts, without errors or squiggles.
// This file is never compiled: only the rust-ts compiler reads your .ts files.

interface Response {
  readonly status: number;
  readonly ok: boolean;
  readonly url: string;
  text(): Promise<string>;
  /** The body decoded as JSON into the declared type: `const data: Doc = await response.json();` */
  json(): Promise<any>;
}
declare function fetch(url: string): Promise<Response>;
/** A deep copy of a value. The object of a class is refused: it would lose its methods. */
declare function structuredClone<T>(value: T): T;
/** Consume an owned local and release it immediately. */
declare function drop<T>(value: T): void;

interface Array<T> {
  /**
   * A view of the elements from `start` to `end` (excluded; negative indices count from the end):
   * writes to the view change the array, and its length is fixed. rust-ts compiles it to a slice
   * (`&[T]`, or `&mut [T]` when the view is written to). Under Node.js, load the helper:
   * `node --import tsx --import rust-ts/prelude/node.mjs app.ts`.
   */
  subarray(start?: int, end?: int): T[];
}

// Operators (P8-3). A class that implements one of these interfaces keeps its method calls, which
// Node.js runs as they are, and rust-ts compiles them to Rust operators: `a.add(b)` becomes
// `&a + &b` through impl std::ops::Add. The methods only read `this` and their operand.
/** `a.add(b)` → `&a + &b`. */
interface Add<Rhs, Output> { add(rhs: Rhs): Output; }
/** `a.sub(b)` → `&a - &b`. */
interface Sub<Rhs, Output> { sub(rhs: Rhs): Output; }
/** `a.mul(b)` → `&a * &b`. */
interface Mul<Rhs, Output> { mul(rhs: Rhs): Output; }
/** `a.div(b)` → `&a / &b`. */
interface Div<Rhs, Output> { div(rhs: Rhs): Output; }
/** `a.rem(b)` → `&a % &b`. */
interface Rem<Rhs, Output> { rem(rhs: Rhs): Output; }
/** `a.neg()` → `-&a`. */
interface Neg<Output> { neg(): Output; }
/** `a.addAssign(b)` → `a += &b`. */
interface AddAssign<Rhs> { addAssign(rhs: Rhs): void; }
/** `a.subAssign(b)` → `a -= &b`. */
interface SubAssign<Rhs> { subAssign(rhs: Rhs): void; }
/** `a.mulAssign(b)` → `a *= &b`. */
interface MulAssign<Rhs> { mulAssign(rhs: Rhs): void; }
/** `a.divAssign(b)` → `a /= &b`. */
interface DivAssign<Rhs> { divAssign(rhs: Rhs): void; }
/** `a.remAssign(b)` → `a %= &b`. */
interface RemAssign<Rhs> { remAssign(rhs: Rhs): void; }
/**
 * `t.get(i)` → `t[i]` (impl std::ops::Index) and `t.set(i, v)` → `t[i] = v` (impl IndexMut).
 * get returns an element of an array field (`return this.items[i];`) and set writes it, or get reads
 * a Map (`return this.map.get(key)!;`), and set stays a method.
 */
interface Index<Key, Value> { get(index: Key): Value; set?(index: Key, value: Value): void; }
/** An `Index` that is also written: `T extends IndexMut<int, V>` accepts any class that implements `Index` with `set`. */
interface IndexMut<Key, Value> extends Index<Key, Value> { set(index: Key, value: Value): void; }

/**
 * An array whose length never changes: `[T; N]` in Rust, stored on the stack or in its owner.
 * `const row: FixedArray<int, 4> = [1, 2, 3, 4];`. The size may be a type parameter:
 * `function sum<N extends number>(xs: FixedArray<int, N>): int`.
 */
interface FixedArray<T, N extends number> extends Array<T> { readonly length: N; }

/** Empty growable array. Rust reserves space for at least capacity elements. */
declare function withCapacity<T>(capacity: number): T[];

// Kinds (P8-5c2). A type constructor given to an interface: Rust's generic associated types.
/**
 * A type that waits for its argument, `this["T"]`:
 * `interface ListOf extends Kind { readonly type: this["T"][]; }` → `type ListOf<T> = Vec<T>;`.
 */
interface Kind { readonly T: unknown; readonly type: unknown; }
/**
 * The type of a kind for one argument: `Apply<ListOf, int>` is `int[]`. In
 * `interface Family<F extends Kind> { make<T>(value: T): Apply<F, T>; }`, it is `Self::F<T>`.
 */
type Apply<F extends Kind, T> = (F & { readonly T: T })["type"];

declare const process: { readonly argv: string[]; readonly env: { [name: string]: string | undefined };
  /** Ends the program now, with this code (process.exitCode or 0 without an argument). */
  exit(code?: int): never;
  /** The code that the program ends with, once it has nothing left to do. */
  exitCode: int };
declare module "rust:uuid" {
  export class Uuid {
    private constructor();
    static newV4(): Uuid;
    static nil(): Uuid;
    isNil(): boolean;
    toString(): string;
  }
}

declare class Arena<T> {
  constructor(capacity: usize);
  alloc(value: T): usize;
  read(index: usize): T;
  len(): usize;
  reset(): void;
}
interface StaticRef<T> { read(): T }
declare function leakStatic<T>(value: T): StaticRef<T>;
declare function allocationCount(): usize;

declare class Volatile<T> {
  constructor(address: usize | MutPtr<T>);
  read(): T;
  write(value: T): void;
}
declare class f32x4 {
  private constructor();
  static of(a: f32, b: f32, c: f32, d: f32): f32x4;
  static splat(value: f32): f32x4;
  add(other: f32x4): f32x4;
  sub(other: f32x4): f32x4;
  mul(other: f32x4): f32x4;
  lane(index: 0 | 1 | 2 | 3): f32;
}
declare module "rust:std/arch/x86_64" {
  export class X86_64 {
    private constructor();
    static addPs(a: f32x4, b: f32x4): f32x4;
    static subPs(a: f32x4, b: f32x4): f32x4;
    static mulPs(a: f32x4, b: f32x4): f32x4;
  }
}
declare function asmU32(op: "add" | "sub" | "xor", left: u32, right: u32): u32;

declare module "rust:serde" {
  export const Serialize: unique symbol;
  export const Deserialize: unique symbol;
}
declare module "rust:thiserror" { export const Error: unique symbol; }
declare module "rust:clap" { export const Parser: unique symbol; }
/** Any value that can be printed: function show<A extends Display[]>(...args: A). */
interface Display { toString(): string; }

/** The derive macros of any crate, with its version: import { Builder } from "rust:derive_builder@0.20"; */
declare module "rust:*";
declare module "rust:std/time" {
  export class Duration {
    private constructor();
    static fromSecs(value: number): Duration;
    static fromMillis(value: number): Duration;
    static fromMicros(value: number): Duration;
    static fromNanos(value: number): Duration;
    asSecs(): u64;
    asSecsF64(): double;
    asMillis(): u128;
    asMicros(): u128;
    asNanos(): u128;
    isZero(): boolean;
  }
}

declare module "dotenv" {
  export interface DotenvConfigOptions { path?: string; override?: boolean; quiet?: boolean; debug?: boolean; encoding?: string }
  /** Adds the variables of the .env file to process.env. */
  export function config(options?: DotenvConfigOptions): void;
  const dotenv: { config: typeof config };
  export default dotenv;
}
declare module "dotenv/config" {}
declare module "node:path" {
  export function basename(path: string): string;
  export function dirname(path: string): string;
  export function extname(path: string): string;
  export function isAbsolute(path: string): boolean;
  export function normalize(path: string): string;
  export function resolve(...parts: string[]): string;
  export function join(...parts: string[]): string;
}
declare module "path" { export * from "node:path"; }
declare const __dirname: string;
interface ImportMeta { readonly dirname: string; }
declare module "node:os" {
  export const EOL: string;
  export function platform(): string;
  export function arch(): string;
  export function type(): string;
  export function endianness(): "BE" | "LE";
  export function homedir(): string;
  export function tmpdir(): string;
  export function availableParallelism(): number;
  const os: { EOL: typeof EOL; platform: typeof platform; arch: typeof arch; type: typeof type;
    endianness: typeof endianness; homedir: typeof homedir; tmpdir: typeof tmpdir;
    availableParallelism: typeof availableParallelism };
  export default os;
}
declare module "os" { export * from "node:os"; export { default } from "node:os"; }
declare module "node:crypto" {
  export interface Hash {
    update(data: string | Buffer, encoding?: "utf8" | "utf-8"): Hash;
    digest(): Buffer;
    digest(encoding: "hex" | "base64" | "base64url"): string;
  }
  export function createHash(algorithm: string): Hash;
  export function randomUUID(): string;
  const crypto: { createHash: typeof createHash; randomUUID: typeof randomUUID };
  export default crypto;
}
declare module "crypto" { export * from "node:crypto"; export { default } from "node:crypto"; }
declare class Buffer {
  private constructor();
  readonly length: number;
  [index: number]: number;
  static from(value: string, encoding?: "utf8" | "utf-8" | "hex" | "base64" | "base64url" | "latin1" | "binary"): Buffer;
  static from(value: number[] | Buffer): Buffer;
  static byteLength(value: string | Buffer, encoding?: "utf8" | "utf-8"): number;
  static concat(list: Buffer[]): Buffer;
  toString(encoding?: "utf8" | "utf-8" | "hex" | "base64" | "base64url" | "latin1" | "binary"): string;
}
declare module "node:buffer" {
  export type Buffer = globalThis.Buffer;
  export const Buffer: typeof globalThis.Buffer;
}
declare module "buffer" { export * from "node:buffer"; }
/** The file functions that rust-ts compiles (synchronous, as in Node.js). */
declare module "node:fs" {
  interface Stats { size: long; mtimeMs: double; isFile(): boolean; isDirectory(): boolean }
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string): Buffer;
  export function readFileSync(path: string, encoding: "utf8" | "utf-8" | { encoding: "utf8" | "utf-8" }): string;
  export function writeFileSync(path: string, data: string | Buffer, encoding?: "utf8" | "utf-8"): void;
  export function appendFileSync(path: string, data: string | Buffer, encoding?: "utf8" | "utf-8"): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): Stats;
  export function unlinkSync(path: string): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function copyFileSync(from: string, to: string): void;
  export function renameSync(from: string, to: string): void;
  const fs: {
    existsSync: typeof existsSync; readFileSync: typeof readFileSync; writeFileSync: typeof writeFileSync; appendFileSync: typeof appendFileSync;
    mkdirSync: typeof mkdirSync; readdirSync: typeof readdirSync; statSync: typeof statSync; unlinkSync: typeof unlinkSync; rmSync: typeof rmSync;
    copyFileSync: typeof copyFileSync; renameSync: typeof renameSync;
  };
  export default fs;
}
declare module "fs" { export * from "node:fs"; export { default } from "node:fs"; }
declare module "node:fs/promises" {
  export function readFile(path: string): Promise<Buffer>;
  export function readFile(path: string, encoding: "utf8" | "utf-8"): Promise<string>;
}
declare module "fs/promises" { export * from "node:fs/promises"; }

/** Declare a native test at the top level of a rust-ts source file. */
declare function test(name: string, body: () => void): void;
/** Fail the current test or program if the condition is false. */
declare function assert(condition: boolean, message?: string): void;

// ---------- Threads ----------

/** A running thread. → Rust `thread::JoinHandle<T>` */
interface JoinHandle<T> {
  /** Waits for the thread and gives its result (a panic in the thread is propagated). → `.join().unwrap()` */
  join(): T;
}

/**
 * Runs `body` on a new thread. → `thread::spawn(move || ...)`
 * Captured values are moved into the thread, or cloned when they are used again afterwards.
 * A thread cannot modify a captured variable: share it with a `Mutex`.
 */
declare function spawn<T>(body: () => T): JoinHandle<T>;

/** A value shared between threads, one thread at a time. → Rust `Arc<Mutex<T>>` */
declare class Mutex<T> {
  constructor(value: T);
  /** A copy of the value. */
  get(): T;
  /** Replaces the value. */
  set(value: T): void;
  /** Replaces the value with `f(value)`, atomically: `counter.update(n => n + 1)`. */
  update(f: (value: T) => T): void;
  /** Works on the value in place while it is locked: `list.lock(items => items.push(1))`. */
  lock<R>(f: (value: T) => R): R;
}

/** A value shared between threads: many readers at once, or one writer. → Rust `Arc<RwLock<T>>` */
declare class RwLock<T> {
  constructor(value: T);
  /** A copy of the value (shared lock). */
  get(): T;
  /** Replaces the value (exclusive lock). */
  set(value: T): void;
  /** Replaces the value with `f(value)` under the exclusive lock. */
  update(f: (value: T) => T): void;
  /** Reads the value under a shared lock: other readers may run at the same time. → `.read().unwrap()` */
  read<R>(f: (value: T) => R): R;
  /** Works on the value in place under the exclusive lock. → `.write().unwrap()` */
  write<R>(f: (value: T) => R): R;
}

/** The sending side of a channel. Each thread gets its own copy. → Rust `mpsc::Sender<T>` */
interface Sender<T> {
  /** Sends a message; aborts the program if the receiver is gone. → `.send(v).unwrap()` */
  send(value: T): void;
  /** Closes this sender. The receiver's loop ends when every sender is closed. → `drop(tx)` */
  close(): void;
}

/** The receiving side of a channel, owned by one thread. → Rust `mpsc::Receiver<T>` */
interface Receiver<T> {
  /** Waits for the next message; None once every sender is closed. → `.recv().ok()` */
  recv(): Option<T>;
  /** The next message if one is waiting, without blocking. → `.try_recv().ok()` */
  tryRecv(): Option<T>;
  /** `for (const m of rx)`: every message, until every sender is closed. */
  [Symbol.iterator](): Iterator<T>;
}

// ---------- Shared ownership ----------

/** A value with several owners in one thread; copies share it. → Rust `Rc<T>` */
declare class Rc<T> {
  constructor(value: T);
  /** The shared value, read-only: put a RefCell inside to change it. → `*rc` */
  readonly value: T;
  /** A reference that does not keep the value alive. → `Rc::downgrade(&rc)` */
  downgrade(): Weak<T>;
  /** How many Rc share the value. → `Rc::strong_count(&rc)` */
  strongCount(): int;
  /** Whether both share the same value (the identity of JavaScript's ===). → `Rc::ptr_eq` */
  ptrEq(other: Rc<T>): boolean;
}

/** A value with several owners in several threads. → Rust `Arc<T>` */
declare class Arc<T> {
  constructor(value: T);
  /** The shared value, read-only: use a Mutex or a RwLock to change it. */
  readonly value: T;
  strongCount(): int;
  ptrEq(other: Arc<T>): boolean;
}

/** A reference to the value of an Rc that does not keep it alive. → Rust `rc::Weak<T>` */
declare class Weak<T> {
  /** A reference to nothing yet (`upgrade` gives None). → `Weak::new()` */
  constructor();
  /** The Rc if the value is still alive. → `.upgrade()` */
  upgrade(): Option<Rc<T>>;
}

/** A value that can change behind a shared reference, checked at run time. → Rust `RefCell<T>` */
declare class RefCell<T> {
  constructor(value: T);
  /** A copy of the value. */
  get(): T;
  /** Replaces the value. */
  set(value: T): void;
  /** Replaces the value with `f(value)`. */
  update(f: (value: T) => T): void;
  /** Reads the value. → `.borrow()` */
  borrow<R>(f: (value: T) => R): R;
  /** Works on the value in place. → `.borrow_mut()` */
  borrowMut<R>(f: (value: T) => R): R;
}

/** A channel between threads: `const [tx, rx] = channel<int>()`. → `mpsc::channel::<T>()` */
declare function channel<T>(): [Sender<T>, Receiver<T>];

type LoadOrder = "Relaxed" | "Acquire" | "SeqCst";
type StoreOrder = "Relaxed" | "Release" | "SeqCst";
type MemoryOrder = LoadOrder | StoreOrder | "AcqRel";
declare function atomicFence(order: Exclude<MemoryOrder, "Relaxed">): void;
declare class UnsafeCell<T> {
  constructor(value: T);
  read(): T;
  write(value: T): void;
}
declare class SpinLock<T> {
  constructor(value: T);
  get(): T;
  set(value: T): void;
  update(fn: (value: T) => T): void;
  lock<R>(fn: (value: T) => R): R;
}
/** An integer shared between threads without a lock (SeqCst by default). → Rust `Arc<AtomicI32>` */
declare class AtomicI32 {
  constructor(value: i32);
  load(order?: LoadOrder): i32;
  store(value: i32, order?: StoreOrder): void;
  /** Stores `value` and gives the previous value. */
  swap(value: i32, order?: MemoryOrder): i32;
  /** Stores `next` if the value is `current`: Ok(previous), otherwise Err(actual value). */
  compareExchange(current: i32, next: i32, success?: MemoryOrder, failure?: LoadOrder): Result<i32, i32>;
  /** Adds and gives the previous value (wraps around on overflow). */
  fetchAdd(value: i32, order?: MemoryOrder): i32;
  fetchSub(value: i32, order?: MemoryOrder): i32;
  fetchMax(value: i32, order?: MemoryOrder): i32;
  fetchMin(value: i32, order?: MemoryOrder): i32;
}
/** → Rust `Arc<AtomicI64>` */
declare class AtomicI64 {
  constructor(value: i64);
  load(order?: LoadOrder): i64;
  store(value: i64, order?: StoreOrder): void;
  swap(value: i64, order?: MemoryOrder): i64;
  compareExchange(current: i64, next: i64, success?: MemoryOrder, failure?: LoadOrder): Result<i64, i64>;
  fetchAdd(value: i64, order?: MemoryOrder): i64;
  fetchSub(value: i64, order?: MemoryOrder): i64;
  fetchMax(value: i64, order?: MemoryOrder): i64;
  fetchMin(value: i64, order?: MemoryOrder): i64;
}
/** → Rust `Arc<AtomicUsize>` */
declare class AtomicUsize {
  constructor(value: usize);
  load(order?: LoadOrder): usize;
  store(value: usize, order?: StoreOrder): void;
  swap(value: usize, order?: MemoryOrder): usize;
  compareExchange(current: usize, next: usize, success?: MemoryOrder, failure?: LoadOrder): Result<usize, usize>;
  fetchAdd(value: usize, order?: MemoryOrder): usize;
  fetchSub(value: usize, order?: MemoryOrder): usize;
  fetchMax(value: usize, order?: MemoryOrder): usize;
  fetchMin(value: usize, order?: MemoryOrder): usize;
}
/** A boolean shared between threads without a lock. → Rust `Arc<AtomicBool>` */
declare class AtomicBool {
  constructor(value: boolean);
  load(order?: LoadOrder): boolean;
  store(value: boolean, order?: StoreOrder): void;
  swap(value: boolean, order?: MemoryOrder): boolean;
  compareExchange(current: boolean, next: boolean, success?: MemoryOrder, failure?: LoadOrder): Result<boolean, boolean>;
}

// ---------- Numeric types (number → int by default) ----------

/** 32-bit integer (Rust `i32`). This is also what `number` means. */
type int = number;
/** 64-bit integer (Rust `i64`). */
type long = number;
/** 16-bit integer (Rust `i16`). */
type short = number;
/** Unsigned byte (Rust `u8`). */
type byte = number;
/** 64-bit float (Rust `f64`). */
type double = number;
/** 32-bit float (Rust `f32`). */
type float = number;

type i8 = number;
type i16 = number;
type i32 = number;
type i64 = number;
type i128 = number;
type isize = number;
type u8 = number;
type u16 = number;
type u32 = number;
type u64 = number;
type u128 = number;
type usize = number;
/** Size in bytes on the native target, including padding. */
/** Owns a NUL-terminated UTF-8 buffer. Interior NUL bytes are rejected. */
declare class CString {
  constructor(text: string);
  asPtr(): Ptr<i8>;
}
declare class CStr {
  private constructor();
  static read(pointer: Ptr<i8>): string;
}
/** Explain bounds, alignment, initialization and aliasing in a preceding // SAFETY: comment. */
declare function unsafe(body: () => void): void;
interface Ptr<T> {
  read(): T;
  offset(elements: int): Ptr<T>;
  isNull(): boolean;
}
interface MutPtr<T> extends Ptr<T> {
  write(value: T): void;
  offset(elements: int): MutPtr<T>;
}
declare function ptrOf<T>(values: T[]): Ptr<T>;
declare function mutPtrOf<T>(values: T[]): MutPtr<T>;
declare function nullPtr<T>(): Ptr<T>;
declare function nullMutPtr<T>(): MutPtr<T>;
declare function transmute<From extends number, To extends number>(value: From): To;
interface TcpListener {
  localAddress(): string;
  accept(): TcpStream;
  [Symbol.dispose](): void;
}
interface TcpStream {
  localAddress(): string;
  peerAddress(): string;
  setReadTimeout(ms: int): void;
  writeAll(bytes: Uint8Array): void;
  readExact(count: int): Uint8Array;
  [Symbol.dispose](): void;
}
interface UdpSocket {
  localAddress(): string;
  setReadTimeout(ms: int): void;
  sendTo(bytes: Uint8Array, address: string): usize;
  receive(): Uint8Array;
  receiveFrom(): [Uint8Array, string];
  [Symbol.dispose](): void;
}
declare function tcpListen(address: string): TcpListener;
declare function tcpConnect(address: string): TcpStream;
declare function udpBind(address: string): UdpSocket;
declare const libc: {
  getpid(): i32;
  isatty(fd: 0 | 1 | 2): i32;
};

interface ReadOnlyFile {
  /** Borrowed Unix fd or Windows HANDLE. Never close it separately. */
  descriptor(): usize;
  size(): u64;
  /** The file must stay unchanged for the lifetime of the mapping. */
  mapReadOnly(): MappedBytes;
  [Symbol.dispose](): void;
}
interface MappedBytes {
  byteLength(): usize;
  byteAt(index: usize): u8;
  [Symbol.dispose](): void;
}
declare function openReadOnly(path: string): ReadOnlyFile;

interface ProcessOutput {
  readonly status: int;
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string;
}
declare function waitForSignal(signal: "SIGINT" | "SIGTERM" | "SIGBREAK", timeoutMs: int): Promise<boolean>;
declare function runProcess(program: string, args?: string[], input?: string): ProcessOutput;

declare function sizeOf<T>(): usize;
declare class MaybeUninit<T> {
  write(value: T): void;
  assumeInit(): T;
}
/** Required alignment in bytes on the native target. */
declare function alignOf<T>(): usize;
type f32 = number;
type f64 = number;

/** Native integer operations. The compiler checks the receiver's signedness and width. */
interface Number {
  wrappingAdd(other: number): number;
  wrappingSub(other: number): number;
  wrappingMul(other: number): number;
  wrappingDiv(other: number): number;
  wrappingRem(other: number): number;
  wrappingDivEuclid(other: number): number;
  wrappingRemEuclid(other: number): number;
  wrappingPow(count: number): number;
  wrappingShl(count: number): number;
  wrappingShr(count: number): number;
  wrappingNeg(): number;
  wrappingAbs(): number;
  checkedAdd(other: number): Option<number>;
  checkedSub(other: number): Option<number>;
  checkedMul(other: number): Option<number>;
  checkedDiv(other: number): Option<number>;
  checkedRem(other: number): Option<number>;
  checkedDivEuclid(other: number): Option<number>;
  checkedRemEuclid(other: number): Option<number>;
  checkedPow(count: number): Option<number>;
  checkedShl(count: number): Option<number>;
  checkedShr(count: number): Option<number>;
  checkedNeg(): Option<number>;
  checkedAbs(): Option<number>;
  saturatingAdd(other: number): number;
  saturatingSub(other: number): number;
  saturatingMul(other: number): number;
  saturatingDiv(other: number): number;
  saturatingPow(count: number): number;
  saturatingNeg(): number;
  saturatingAbs(): number;
  overflowingAdd(other: number): [number, boolean];
  overflowingSub(other: number): [number, boolean];
  overflowingMul(other: number): [number, boolean];
  overflowingDiv(other: number): [number, boolean];
  overflowingRem(other: number): [number, boolean];
  overflowingDivEuclid(other: number): [number, boolean];
  overflowingRemEuclid(other: number): [number, boolean];
  overflowingPow(count: number): [number, boolean];
  overflowingShl(count: number): [number, boolean];
  overflowingShr(count: number): [number, boolean];
  overflowingNeg(): [number, boolean];
  overflowingAbs(): [number, boolean];
  pow(count: number): number;
  rotateLeft(count: number): number;
  rotateRight(count: number): number;
  countOnes(): u32;
  countZeros(): u32;
  leadingZeros(): u32;
  trailingZeros(): u32;
  leadingOnes(): u32;
  trailingOnes(): u32;
  reverseBits(): number;
  isPowerOfTwo(): boolean;
  nextPowerOfTwo(): number;
  checkedNextPowerOfTwo(): Option<number>;
  swapBytes(): number;
  toLe(): number;
  toBe(): number;
  toLeBytes(): u8[];
  toBeBytes(): u8[];
  toNeBytes(): u8[];
}

interface RustIntegerType {
  readonly MIN: number;
  readonly MAX: number;
  readonly BITS: u32;
  fromLeBytes(bytes: u8[]): number;
  fromBeBytes(bytes: u8[]): number;
  fromNeBytes(bytes: u8[]): number;
}
declare const i8: RustIntegerType;
declare const i16: RustIntegerType;
declare const i32: RustIntegerType;
declare const i64: RustIntegerType;
declare const i128: RustIntegerType;
declare const isize: RustIntegerType;
declare const u8: RustIntegerType;
declare const u16: RustIntegerType;
declare const u32: RustIntegerType;
declare const u64: RustIntegerType;
declare const u128: RustIntegerType;
declare const usize: RustIntegerType;
declare const int: RustIntegerType;
declare const long: RustIntegerType;
declare const short: RustIntegerType;
declare const byte: RustIntegerType;

/** Checked integer conversion. Out-of-range values produce Err. */
declare function tryInto<T extends number>(value: number): Result<T, string>;
/** Strict integer parsing, defaulting to a signed 32-bit result. */
declare function parseInt<T extends number = int>(value: string, radix?: int): Result<T, string>;
interface String {
  /** Unicode scalar values, including supplementary characters. */
  chars(): string[];
}

// ---------- Option / Result (instead of null and exceptions) ----------

declare const __option: unique symbol;
declare const __result: unique symbol;

/** A value that is present (`Some(x)`) or absent (`None`). → Rust `Option<T>` */
interface Option<T> {
  readonly [__option]: T;
  /** Propagates absence: on `None`, the function returns `None` immediately. → `x?` */
  try(): T;
  /** The value, or abort the program on `None`. → `.unwrap()` */
  unwrap(): T;
  /** The value, or `fallback` on `None`. → `.unwrap_or(fallback)` */
  unwrapOr(fallback: T): T;
  /** The value, or abort the program with this message. → `.expect(msg)` */
  expect(message: string): T;
  isSome(): boolean;
  isNone(): boolean;
  /** Transforms the value, keeps None. → `.map(|x| ...)` */
  map<U>(f: (value: T) => U): Option<U>;
  /** Chains an operation that may give None. → `.and_then(|x| ...)` */
  andThen<U>(f: (value: T) => Option<U>): Option<U>;
  /** Keeps the value only when the test passes. → `.filter(|x| ...)` */
  filter(test: (value: T) => boolean): Option<T>;
  /** Some(v) becomes Ok(v) and None becomes Err(error). → `.ok_or(error)` */
  okOr<E>(error: E): Result<T, E>;
  /** The value, or the result of `f` on None. → `.unwrap_or_else(|| ...)` */
  unwrapOrElse(f: () => T): T;
  /** The value, or the default value of its type (0, "", false...). → `.unwrap_or_default()` */
  unwrapOrDefault(): T;
  /** This option if it holds a value, otherwise `other`. → `.or(other)` */
  or(other: Option<T>): Option<T>;
  /** This option if it holds a value, otherwise the result of `f`. → `.or_else(|| ...)` */
  orElse(f: () => Option<T>): Option<T>;
  /** Whether a value is present and passes the test. → `.as_ref().is_some_and(|x| ...)` */
  isSomeAnd(test: (value: T) => boolean): boolean;
}

/** Success (`Ok(v)`) or failure (`Err(e)`). → Rust `Result<T, E>` */
interface Result<T, E> {
  readonly [__result]: [T, E];
  /** Propagates the error: on `Err`, the function returns that error immediately. → `x?` */
  try(): T;
  /** The value, or abort the program on `Err`. → `.unwrap()` */
  unwrap(): T;
  /** The value, or `fallback` on `Err`. → `.unwrap_or(fallback)` */
  unwrapOr(fallback: T): T;
  /** The value, or abort the program with this message. → `.expect(msg)` */
  expect(message: string): T;
  isOk(): boolean;
  isErr(): boolean;
  /** Transforms the value, keeps the error. → `.map(|v| ...)` */
  map<U>(f: (value: T) => U): Result<U, E>;
  /** Transforms the error, keeps the value. → `.map_err(|e| ...)` */
  mapErr<F>(f: (error: E) => F): Result<T, F>;
  /** Chains an operation that may fail with the same error type. → `.and_then(|v| ...)` */
  andThen<U>(f: (value: T) => Result<U, E>): Result<U, E>;
  /** Recovers from the error with another Result. → `.or_else(|e| ...)` */
  orElse<F>(f: (error: E) => Result<T, F>): Result<T, F>;
  /** Ok(v) becomes Some(v), Err becomes None. → `.ok()` */
  ok(): Option<T>;
  /** Err(e) becomes Some(e), Ok becomes None. → `.err()` */
  err(): Option<E>;
  /** The value, or the result of `f` on the error. → `.unwrap_or_else(|e| ...)` */
  unwrapOrElse(f: (error: E) => T): T;
  /** The value, or the default value of its type. → `.unwrap_or_default()` */
  unwrapOrDefault(): T;
  /** The error, or abort the program on Ok. → `.unwrap_err()` */
  unwrapErr(): E;
  /** The error, or abort the program with this message on Ok. → `.expect_err(msg)` */
  expectErr(message: string): E;
  /** Whether this is Ok with a value that passes the test. → `.as_ref().is_ok_and(|v| ...)` */
  isOkAnd(test: (value: T) => boolean): boolean;
  /** Whether this is Err with an error that passes the test. → `.as_ref().is_err_and(|e| ...)` */
  isErrAnd(test: (error: E) => boolean): boolean;
}

declare function Some<T>(value: T): Option<T>;
declare const None: Option<never>;
declare function Ok<T>(value: T): Result<T, never>;
declare function Err<E>(error: E): Result<never, E>;

/**
 * Pattern matching. → Rust `match`
 * ```ts
 * match(divide(10, 2), {
 *   Ok: (v) => console.log(v),
 *   Err: (e) => console.log("error:", e),
 * });
 * ```
 * `_` covers every other case. In a block arm `{ ... }`, the final `return` gives the arm's value.
 */
/**
 * With guards (`when`) and nested arms (`Ok: { Some: ..., None: ... }`): one signature for every value,
 * declared first, since TypeScript types the arrow functions, and the `when` calls, with the first one it tries.
 * → Rust `Ok(Some(x)) if test => ...` (arm types below)
 */
interface MatchCase<V, R> {
  test(value: V): boolean;
  arm(value: V): R;
}
/** Inside `like`: an integer between two bounds, both included. */
declare function range(first: number, last: number): any;
/** Inside `like`: one of these values. */
declare function oneOf<const V extends number | string | boolean>(values: readonly V[]): V;
declare function range<R>(first: number, last: number, arm: ((value: number) => R) | Guarded<number, R>): MatchCase<number, R>;
declare function oneOf<V extends number | string | boolean, R>(values: readonly V[], arm: ((value: V) => R) | Guarded<V, R>): MatchCase<V, R>;
declare function otherwise<V, R>(arm: ((value: V) => R) | Guarded<V, R>): MatchCase<V, R>;
/** In the pattern of `like`: any value. */
declare const _: any;
/** In the pattern of `like`: zero or more elements between the prefix and suffix, e.g. [1, rest, 9]. */
declare const rest: any;
/**
 * An arm of a match list for a list, a tuple or an object. The pattern says what must match, the
 * parameter names the parts: `like([_, rest], ([first, ...others]) => ...)`, `like({ x: 0 }, ({ y }) => ...)`.
 */
declare function like<V, const P, R>(pattern: P, arm: ((value: Fitting<V, P>) => R) | Guarded<Fitting<V, P>, R>): MatchCase<V, R>;
/** The members of the union V that the pattern P can match: `{ kind: "circle" }` leaves the circles. */
type Fitting<V, P> = V extends unknown ? P extends readonly unknown[] ? V : P extends object ? (true extends { [K in keyof P]: K extends keyof V ? Never<P[K], V[K]> : true }[keyof P] ? never : V) : V : never;
type Never<A, B> = 0 extends 1 & A ? false : [A & B] extends [never] ? true : false;
declare function match<V, R>(value: V, arms: MatchArms<V, R> | MatchCase<V, R>[]): R;
declare function match<T, R>(value: Option<T>, arms: { Some?: (value: T) => R; None?: () => R; _?: () => R }): R;
/** Optional interface fields are represented as Option in generated Rust. */
declare function match<T, R>(value: T & (undefined extends T ? unknown : never), arms: { Some: (value: Exclude<T, undefined>) => R; None: () => R }): R;
declare function match<T, E, R>(value: Result<T, E>, arms: { Ok?: (value: T) => R; Err?: (error: E) => R; _?: () => R }): R;
declare function match<R>(value: number | string | boolean, arms: { [literal: string]: () => R } & { _?: (value: never) => R }): R;

// ---------- Guards and nested patterns ----------

declare const __guarded: unique symbol;
/** An arm that applies only when its test holds: built by `when`. */
interface Guarded<T, R> {
  readonly [__guarded]: (value: T) => R;
}
/**
 * An arm with a test. → Rust guard `x if test => ...`
 * ```ts
 * match(score, {
 *   Some: [when(s => s >= 90, () => "A"), s => "other " + s],
 *   None: () => "absent",
 * });
 * ```
 * In a list of arms, Rust tries them in order; the last one has no `when`.
 */
declare function when<T, R>(test: (value: T) => boolean, arm: (value: T) => R): Guarded<T, R>;

/** An arm that receives a value: an arrow function, or a list of arms ending without `when`. */
type ValueArm<T, R> = ((value: T) => R) | (Guarded<T, R> | ((value: T) => R))[];
/** An arm that receives no value (None, a literal). */
type EmptyArm<R> = (() => R) | (Guarded<unknown, R> | (() => R))[];
/** The arms of a value inside Some, Ok or Err: an arm, or nested arms when it is an Option or a Result. */
type NestedArm<T, R> = ValueArm<T, R> | NestedArms<T, R> | Record<string, EmptyArm<R>>;
type OptionValue<V> = V extends Option<infer T> ? T : never;
type ResultValue<V> = V extends Result<infer T, unknown> ? T : never;
type ResultError<V> = V extends Result<unknown, infer E> ? E : never;
/**
 * The arms of a value, by the cases of its type. The conditional types stay in the type arguments:
 * at the top, TypeScript would not resolve them in time to type the `when` calls.
 */
interface NestedArms<V, R> {
  Some?: NestedArm<OptionValue<V>, R>;
  None?: EmptyArm<R>;
  Ok?: NestedArm<ResultValue<V>, R>;
  Err?: NestedArm<ResultError<V>, R>;
  _?: ValueArm<V, R>;
}
/** The arms of match: also an optional field (`Some` gets the value without undefined) and literals. */
interface MatchArms<V, R> extends NestedArms<V, R> {
  [literal: string]: NestedArm<never, R> | EmptyArm<R> | undefined;
  Some?: NestedArm<OptionValue<V> | (V extends Option<unknown> | Result<unknown, unknown> ? never : Exclude<V, undefined>), R>;
}

// ---------- Groups ----------

/** Of TypeScript's lib.es2024: `Object.groupBy(users, u => u.city)["Goma"]` is a list, or undefined. */
interface ObjectConstructor {
  groupBy<K extends PropertyKey, T>(items: Iterable<T>, keySelector: (item: T, index: number) => K): Partial<Record<K, T[]>>;
}
interface MapConstructor {
  groupBy<K, T>(items: Iterable<T>, keySelector: (item: T, index: number) => K): Map<K, T[]>;
}

// ---------- Lazy iterators ----------

/**
 * The iterator helpers of ES2025 (Node.js 22 and later), with the signatures of TypeScript's
 * lib.esnext.iterator, so that `xs.values()`, `m.keys()` and `s.values()` can be chained:
 * ```ts
 * const firstSquares = xs.values().filter(x => x > 0).map(x => x * x).take(3).toArray();
 * ```
 * → one Rust iterator chain: `xs.iter().copied().filter(|&x| x > 0).map(|x| x * x).take(3).collect()`.
 * Nothing runs before the last call (toArray, reduce, forEach, some, every, find) or a for...of loop.
 */
interface IteratorObject<T, TReturn, TNext> {
  /** → `.map(|x| ...)` */
  map<U>(callbackfn: (value: T, index: number) => U): IteratorObject<U, undefined, unknown>;
  /** → `.filter(|x| ...)` */
  filter<S extends T>(predicate: (value: T, index: number) => value is S): IteratorObject<S, undefined, unknown>;
  filter(predicate: (value: T, index: number) => unknown): IteratorObject<T, undefined, unknown>;
  /** The first `limit` elements. → `.take(limit)` */
  take(limit: number): IteratorObject<T, undefined, unknown>;
  /** Skips `count` elements. → `.skip(count)` */
  drop(count: number): IteratorObject<T, undefined, unknown>;
  /** The elements of the array each element gives. → `.flat_map(|x| ...)` */
  flatMap<U>(callback: (value: T, index: number) => Iterator<U, unknown, undefined> | Iterable<U, unknown, undefined>): IteratorObject<U, undefined, unknown>;
  /** → `.fold(initial, |acc, x| ...)` */
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number) => T): T;
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number) => T, initialValue: T): T;
  reduce<U>(callbackfn: (previousValue: U, currentValue: T, currentIndex: number) => U, initialValue: U): U;
  /** → `.collect::<Vec<_>>()` */
  toArray(): T[];
  /** → `.for_each(|x| ...)` */
  forEach(callbackfn: (value: T, index: number) => void): void;
  /** → `.any(|x| ...)` */
  some(predicate: (value: T, index: number) => unknown): boolean;
  /** → `.all(|x| ...)` */
  every(predicate: (value: T, index: number) => unknown): boolean;
  /** → `.find(|x| ...)` */
  find<S extends T>(predicate: (value: T, index: number) => value is S): S | undefined;
  find(predicate: (value: T, index: number) => unknown): T | undefined;
}

// ---------- Console ----------

/** Must hold on entry, including optimized builds. */
declare function requires(condition: boolean): void;
/** Checked on the returned value when Rust debug assertions are enabled. */
declare function ensures<T = number>(check: (result: T) => boolean): void;

/** Only these `console` methods are supported by rust-ts. */
declare const console: {
  /** → `println!` */
  log(...values: unknown[]): void;
  /** → `println!` */
  info(...values: unknown[]): void;
  /** → `println!` */
  debug(...values: unknown[]): void;
  /** → `eprintln!` */
  error(...values: unknown[]): void;
  /** → `eprintln!` */
  warn(...values: unknown[]): void;
};

// ---------- URL ----------

/** The parameters of a query. `get` gives undefined where JavaScript gives null: test it, or use `??`. */
interface URLSearchParams {
  readonly size: number;
  get(name: string): string | undefined;
  getAll(name: string): string[];
  has(name: string, value?: string): boolean;
  append(name: string, value: string): void;
  set(name: string, value: string): void;
  delete(name: string, value?: string): void;
  /** Sorts the parameters by name. */
  sort(): void;
  keys(): IterableIterator<string>;
  values(): IterableIterator<string>;
  entries(): IterableIterator<[string, string]>;
  forEach(callback: (value: string, name: string) => void): void;
  toString(): string;
  [Symbol.iterator](): IterableIterator<[string, string]>;
}
interface URLSearchParamsConstructor {
  new(init?: string | Record<string, string> | Iterable<[string, string]> | URLSearchParams): URLSearchParams;
}
declare const URLSearchParams: URLSearchParamsConstructor;
/** A URL, as the WHATWG standard reads it. `new URL(text)` throws a TypeError when the text is invalid. */
interface URL {
  href: string;
  readonly origin: string;
  protocol: string;
  username: string;
  password: string;
  host: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  /** Changing them changes the URL: `url.searchParams.set("page", "2")`. */
  readonly searchParams: URLSearchParams;
  hash: string;
  toString(): string;
  toJSON(): string;
}
interface URLConstructor {
  new(url: string | URL, base?: string | URL): URL;
  canParse(url: string | URL, base?: string | URL): boolean;
}
declare const URL: URLConstructor;
type RustTsURL = URL;
type RustTsURLSearchParams = URLSearchParams;
declare module "node:url" {
  export interface URL extends RustTsURL {}
  export const URL: URLConstructor;
  export interface URLSearchParams extends RustTsURLSearchParams {}
  export const URLSearchParams: URLSearchParamsConstructor;
}
declare module "url" { export * from "node:url"; }
