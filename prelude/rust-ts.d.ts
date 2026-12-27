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

declare const process: { readonly argv: string[]; readonly env: { [name: string]: string | undefined } };
declare module "rust:uuid" {
  export class Uuid {
    private constructor();
    static newV4(): Uuid;
    static nil(): Uuid;
    isNil(): boolean;
    toString(): string;
  }
}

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
declare class Buffer {
  private constructor();
  readonly length: number;
  [index: number]: number;
  static from(value: string, encoding?: "utf8" | "utf-8" | "hex"): Buffer;
  static from(value: number[] | Buffer): Buffer;
  static byteLength(value: string | Buffer, encoding?: "utf8" | "utf-8"): number;
  toString(encoding?: "utf8" | "utf-8" | "hex"): string;
}
declare module "node:buffer" {
  export type Buffer = globalThis.Buffer;
  export const Buffer: typeof globalThis.Buffer;
}
declare module "buffer" { export * from "node:buffer"; }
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
type f32 = number;
type f64 = number;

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
declare function match<T, R>(value: Option<T>, arms: { Some?: (value: T) => R; None?: () => R; _?: () => R }): R;
/** Optional interface fields are represented as Option in generated Rust. */
declare function match<T, R>(value: T & (undefined extends T ? unknown : never), arms: { Some: (value: Exclude<T, undefined>) => R; None: () => R }): R;
declare function match<T, E, R>(value: Result<T, E>, arms: { Ok?: (value: T) => R; Err?: (error: E) => R; _?: () => R }): R;
declare function match<R>(value: number | string | boolean, arms: { [literal: string]: () => R } & { _?: (value: never) => R }): R;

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
