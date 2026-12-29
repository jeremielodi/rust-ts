# HTTP benchmark results

Written by `npm run bench:http -- --save`: 8 connections, the load on the same machine as the servers.
Each server has its requests per second, and the time under which 99% of the responses arrive, in microseconds.
The ratio compares the requests per second of rust-ts with those of the server written by hand with Axum: above 1, rust-ts is faster.
Node.js runs JavaScript on one core, and the two others use all of them.

2026-12-29, Node.js 24.15.0, Intel(R) Core(TM) i7-10750H CPU @ 2.60GHz, win32.

| Route | rust-ts | 99% | Axum | 99% | Ratio | Node.js | 99% |
|---|---:|---:|---:|---:|---:|---:|---:|
| text | 57628 | 305 | 62142 | 244 | 0.96 | 10882 | 2702 |
| one object | 36922 | 381 | 38164 | 368 | 0.96 | 8620 | 1892 |
| 100 objects | 34024 | 416 | 34364 | 406 | 0.98 | 5778 | 6703 |
| JSON body | 37150 | 390 | 38920 | 382 | 0.95 | 6668 | 4157 |
| async file | 11896 | 1034 | 11786 | 1014 | 0.98 | 4718 | 3094 |
