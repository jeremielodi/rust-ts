# Benchmark results

Written by `npm run bench -- --save`. Times are in milliseconds, for the fastest round.
The ratio compares rust-ts with the hand-written Rust program: below 1, rust-ts is faster.

2026-12-29, rustc 1.100.1, Node.js 24.15.0, Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz, win32.

| Program | rust-ts | Rust | Ratio | Node.js |
|---|---:|---:|---:|---:|
| [arrays](arrays.ts) | 301 | 296 | 1.02 | 2138 |
| [json](json.ts) | 286 | 291 | 0.98 | 397 |
| [maps](maps.ts) | 222 | 218 | 1.02 | 508 |
| [nbody](nbody.ts) | 146 | 149 | 0.98 | 462 |
| [numbers](numbers.ts) | 146 | 144 | 1.01 | 432 |
| [objects](objects.ts) | 245 | 243 | 1.01 | 396 |
| [text](text.ts) | 271 | 268 | 1.01 | 286 |
