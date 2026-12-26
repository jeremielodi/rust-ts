# rust-ts — Next steps

As of 2026-12-26, **steps 1–13, steps 15–27 and the Oxc migration are complete** (step 14 is deferred). v0.3 is complete: it reads typed UTF-8 JSON and binary files and fetches HTTP resources (text and typed JSON). v0.4 is complete: Express applications (routes, JSON bodies, cors, morgan, shared state) compile to Axum and answer like Node.js. The v0.5 database item is complete: `pg` pools, parameterized queries, transactions and typed rows compile to SQLx. Runtime helpers are emitted as separate modules in `rust_ts/`. Async Express handlers can await pg queries. try/catch/finally catches thrown errors and the errors of JSON.parse, readFile, fetch and pg. WebSocket servers of the `ws` package, attached to the Express server, compile to Axum WebSockets. P1a is done: Express routers mounted with `app.use`, handlers given by reference (functions, controller methods), and routers and controllers in other modules. P1b is done: route, application and router middleware, `next()` and `req.user`, also in imported modules. P1c is done: `T | undefined` is an Option, and handlers and middleware read the query string, headers, path and method. P1d is done: response headers and raw bodies, static files (`express.static`, `res.sendFile`), the catch-all route and form bodies (`express.urlencoded`). P1e is done: `helmet`, `express-rate-limit` (memory store) and `multer` (memory storage). P2-1a is done: async methods of classes. P2-1b is done: module constants (config values and model singletons) readable from every function, method, handler and module, created in Node.js order. P2-2a is done: object spread in struct literals and JSON replies, with conditional spreads. P2-2b is done: destructuring with default values, nested patterns, destructured parameters and callbacks, `req.params` and `req.query`. P2-2c is done: array spread, `concat`, `push` with several values, rest elements and rest parameters. Math is done: rounding as in JavaScript, max and min of values and arrays, the other functions and constants, and `Math.random`. A whole Node.js folder compiles to a Rust folder with the same tree (`rust-ts build node-app/ -o rust-app/`). P2-3a is done: optional chaining (`u?.address?.city`, `rows[0]?.total`, `cb?.(x)`) with `??` and comparisons. P2-3b is done: optional values in conditions with the truthiness of JavaScript and the narrowing of TypeScript, printed as `undefined`, and left out of JSON replies. P2-4a is done: `Promise.all` of calls and of `items.map(async ...)`, run together on one task, and waits with `setTimeout`. P2-4b is done: `setTimeout` / `setInterval` callbacks on Tokio tasks, `clearTimeout` / `clearInterval`, `unref`, and a program that waits for its timers. The last test run passed 1202 Vitest tests across 63 files; the 4 native pg tests were skipped, as Docker was not running. **Next: the rest of P2 of the [priority gaps](#priority-gaps-found-in-a-real-nodejs-backend) found in a real Node.js backend, before anything else.**

Local modules now support explicit TypeScript namespaces containing functions, including named exports and import aliases. Files without namespaces keep automatic module names. See [the mixed example](examples/modules/namespaces.ts).

## Priority: gaps found in a real Node.js backend

**Decision (2026-12-22, by the user): these gaps come first. rust-ts is not considered good enough until they are covered.** They were found by surveying a real Express + pg backend (a procurement application: 222 JavaScript files, about 56,000 lines, Express 4, pg, Socket.io). Usage counts in that backend are given in parentheses. Each item needs an implementation, Vitest tests and, where behavior is observable, a comparison with Node.js, like the earlier steps. Keep the order unless the user changes it.

- [x] Folder layout (2026-12-26, decisions by the user: a whole Node.js folder compiles to a Rust folder with the same tree; the per-file commands and `examples/` stay as they are): `rust-ts [build | run] node-app/ -o rust-app/` (`<folder>-rust` by default). `src/folders.ts` finds the programs (the files that no other file imports and that run something), compiles each with its modules in their own files (`#[path = "http/users.rs"] mod users;`, from `compileModules(..., modulePath)`; namespaces stay inline; modules of packages in `packages/`), shares the files of the modules of several programs (merging their serde derives; the program that gets a derive builds with serde, the new `serde` Cargo feature) and refuses a module that compiles differently otherwise. `build` writes the executables next to the programs; `run` runs the only program. Also fixed: an import was added for a type named only in a string (`"Product not found"`), which warned as unused (`examples/layout/node-app`, `tests/folders.test.ts`: programs, tree, `#[path]`, shared derives, refusals, both programs compared with Node.js).
- [ ] Follow-ups of the folder layout: `rust-ts cargo node-app/` (one Cargo project with a `[[bin]]` per program); module names follow the file names (`routes/products.ts` and `models/products.ts` give `products` and `products_2`), they could follow the path; `rust-ts test` on the Rust folder; a module that two programs compile differently (a Map iterated by one only) could be written once per program.

### P1 — Real Express application structure

Decisions (2026-12-22, by the user): `req.user` is typed with the standard Express augmentation (`declare global { namespace Express { interface Request { user?: AuthUser } } }`); `req.query` values are read with casts (`req.query.search as string | undefined`, `String(...)`, `Number(...)`), `Option<String>` natively (first value). Order: P1a Router, mounting and handlers by reference (functions, controller classes, async methods as needed); P1b middleware, `next()` and `req.user`; P1c `req.query`, headers, path, method; P1d response headers, `sendFile`, `static`, catch-all, `urlencoded`; P1e helmet, rate limit, multer.

- [x] `express.Router()` (or `Router()`), mounted with `app.use("/api", router)` or `app.use(router)`: its routes are added in Express order under the mount path (`src/codegen/expressRouter.ts`, `examples/http/router.ts`, `tests/router.test.ts`). Typed `Request`/`Response` parameters.
- [x] Handlers given by reference: functions of the file, instance and static methods of controller classes (methods may be `async`; `this` is refused, as Express calls them without their object). Each route gets its own copy; unused declarations are removed and their comments move to the handler.
- [x] Routers, controllers and handlers in other modules (2026-12-22, decisions by the user: default and named exports; handlers stay in the Rust module of their file, `products::list`; module-level variables used by handlers become statics of that module). `export default router`, `export const router = express.Router()`, `export default new UsersController()`, `export const users = new ...`, exported classes (static methods) and functions; imported by default or by name (`src/codegen/expressModules.ts`, `examples/http/shop/`, `tests/expressModules.test.ts`). Errors point into the module's file.
- [ ] Follow-ups of P1a: nested routers; parameters in a mount path; `const handler = async (req, res) => ...` given by name; trailing slash and case-insensitive matching (`/api/`, `/API`), which Express accepts; interfaces imported from another module in `res.json` / `req.body` (only local interfaces are serialized, as for JSON.parse); re-exports (`export { router }`), `export default class`, packages of controllers.
- [x] P1b-1: route middleware (`app.get("/x", authenticate, requireRole("admin"), handler)`, also in router routes): functions `(req, res, next)`, arrows written in place and factories called with literal arguments, sync or async. Each becomes a function returning `bool` (true at `next()`), called in order at the start of the handler, which returns its reply when one stops. `next()` at the end or `return next()` anywhere; `return;`, `return res...` and falling off the end stop the request (`src/codegen/expressMiddleware.ts`, `examples/http/middleware.ts`, `tests/middleware.test.ts`, compared with Node.js).
- [x] Request data set by a middleware and read by handlers: `req.user` (311 reads). Declared once with the Express augmentation, in the entry file or (P1b-3) in any imported module, all fields optional; it becomes `struct ExpressRequest`, created empty for each request and passed as `&`/`&mut`. `x!.field` (non-null assertion before a field access) becomes `x.as_ref().expect(...)` (`as_mut` when written).
- [x] P1b-2: application and router middleware: `app.use(authenticate)`, `app.use("/api", authenticate, router)`, `app.use("/admin", a, b)`, `router.use(authenticate)`. Each becomes an Axum `from_fn` layer, in Express order with `express.json()`, `cors()` and `morgan()`, that checks its mount path (`express_under`, case-insensitive like Express) and so also runs for unknown paths, methods without a route and OPTIONS. The layer fills the ExpressRequest and hands it to the handler through the request extensions (`ExpressLocals<ExpressRequest>` extractor; the struct derives `Clone` and `Default`). A layer must be declared before the routes it covers (`src/codegen/expressLayers.ts`, `examples/http/layers.ts`, `tests/layers.test.ts`, compared with Node.js).
- [x] P1b-3: middleware and the augmentation in imported modules (`import { authenticate } from "./middleware/auth"`), middleware of routes whose handler is in a module, `router.use` in a module. The augmentation is declared once, in any file reached by imports (`import "./types";`). ExpressRequest stays in that file's Rust module, and the others import it only when their code names it (`ctx.lazyUses`). Imported middleware stay in their module (`crate::auth::authenticate`); the module of the handler that calls one gets the import. Exported middleware that no route uses are dropped (`src/codegen/expressImports.ts`, `examples/http/office/`, `tests/middlewareModules.test.ts`, compared with Node.js).
- [ ] Follow-ups of P1b: `router.use("/path", ...)`; app middleware declared after routes under its path; `next(error)` and error middleware `(err, req, res, next)`; middleware using shared variables, `req.params`, `req.body`; factory arguments other than literals; rest parameters in factories (`hasAnyPermission(...names)`); `const authenticate = async (req, res, next) => ...` given by name; `if (!req.user)` (Option truthiness); a panic in a handler (`req.user!` unset) closes the connection where Node.js answers 500; middleware parameters render as `&mut crate::ExpressResponse` (valid, but `ExpressResponse` would read better in the entry file).
- [ ] Pre-existing: a field of a local interface that the program never reads gives a rustc `dead_code` warning (TypeScript reports nothing). Seen while writing `examples/http/layers.ts`; decide between `#[allow(dead_code)]` on such fields and a rust-ts diagnostic.
- [x] P1c-1 (2026-12-22, decision by the user: `T | undefined` is `Option<T>` wherever a type is written; `req.query` destructuring waits for P2): `string | undefined` types for variables, parameters, fields and return types. A value where an Option is expected becomes `Some(value)`, `undefined` and `return;` become `None` (also in ternaries and optional fields); a `T | undefined` parameter is passed by value. `x === undefined` / `!== undefined` → `is_none()` / `is_some()`. Narrowing of local variables: `if (x !== undefined)` (also `else if`) → `if let Some(x) = x`, and `if (x === undefined) { return; }` → `let Some(x) = x else { ... };` (`src/codegen/optional.ts`, `examples/optional.ts`, `tests/optional.test.ts`, compared with Node.js).
- [ ] Follow-ups of P1c-1: truthiness of optional values (`if (x)`, `x || ""`, where `""` and `0` are falsy too); `T | null`; `x?: T | undefined` (an Option of an Option today); narrowing in `&&` conditions (`x !== undefined && x.length > 0`) and of fields (`if (c.email !== undefined)`); the existing `if (!x)` let-else is wrong for `Option<string>` and `Option<int>` (Node also stops on `""` and `0`).
- [x] P1c-2: `req.query.x as string | undefined` (154) and `req.query.x === "csv"`, `req.headers.authorization` / `req.headers["x-id"]` / `req.get()` (5), `req.path`, `req.url`, `req.originalUrl`, `req.method`, in handlers, route middleware and layers. They read an `ExpressIncoming` (method, URI, headers, mount path): an extractor in handlers, built by layers, borrowed by middleware. Query values are decoded like the qs parser (first value of a repeated key); headers are joined like Node.js; `req.path` is relative to the mount path. Also `if (x === undefined || !x.startsWith(...)) { return; }` → `let Some(x) = x.filter(...) else`, string `startsWith` / `endsWith` / `includes`, and `x === "csv"` on an optional string (`src/codegen/expressRequest.ts`, `examples/http/request.ts`, `tests/request.test.ts`, compared with Node.js).
- [ ] Follow-ups of P1c-2: `const { status, page = 1 } = req.query` (with P2 destructuring); `String(req.query.x)` / `Number(req.query.page)` (P2 conversions); bracket keys (`a[b]=1`) and repeated keys as arrays; `req.ip`, `req.cookies`, `req.baseUrl`, `req.hostname`; header values that are not Latin-1 text; the position argument of `startsWith` / `includes`.
- [x] P1d-1 (2026-12-22, decisions by the user: `express.static` and `res.sendFile` reproduce `send` fully, single ranges included; urlencoded bodies decode into interfaces of string and optional string fields; split into P1d-1 headers, P1d-2 files, P1d-3 urlencoded): response headers and raw bodies. `res.set(name, value)` / `res.header` (with the Express charset rule), `res.set({ ... })`, `res.setHeader` (83), `res.end()` / `res.end(buffer)` / `res.end(text)`, `res.send(buffer)`, and the Content-Type rules of `res.send` / `res.json` when a type is already set. Invalid header characters answer 500 like Node.js. `encodeURIComponent` (`src/codegen/expressReply.ts`, `src/codegen/uri.ts`, `examples/http/headers.ts`, `tests/headers.test.ts`, compared with Node.js).
- [ ] Follow-ups of P1d-1: `res.redirect`, `res.cookie`, `res.type`, `res.sendStatus`, `res.download`, `res.append`; `String(number)` for header values (a template works); a HEAD request on a route that answers with `res.end` gets a Content-Length natively, Node.js sends none; `Buffer.from("text")` copies through a `String` (`String::from(..).as_bytes().to_vec()`), a byte literal would avoid it.
- [x] P1d-2: `app.use(express.static(dir))` and `app.use("/assets", express.static(dir))`, `res.sendFile(absolutePath)` and `res.sendFile(name, { root })`, with the behavior of send 0.19 and serve-static 1.16: the MIME table of mime 1.6 (generated by `scripts/mime-types.mjs`), Accept-Ranges, Cache-Control, Last-Modified, weak ETag (mtime rounded like Node.js), 304 / 412 for conditional requests, a single range (206) or 416, index.html, the 301 of a directory, dotfiles at the end of the path ignored, `..` refused (403), fall-through to the next middleware and routes; the GET routes declared before express.static answer first; the errors Express logs are logged. The catch-all route `app.get("*", ...)` (or `"/*"`): `/{*path}` and `/`, the GET of the paths without GET, 400 for a bad escape; a GET route after it is refused (`src/codegen/expressStatic.ts`, `src/codegen/expressSend.ts`, `src/codegen/expressCatchAll.ts`, `examples/http/files.ts` with `examples/http/public/`, `tests/files.test.ts`, compared with Node.js).
- [ ] Follow-ups of P1d-2: `__dirname` / `import.meta.dirname` in paths (the real backend writes `path.resolve(__dirname, "../client/dist")`; today paths are relative to the current directory or built with `resolve`); the options of express.static (`maxAge`, `index`, `dotfiles`, `fallthrough`, `setHeaders`...) and of res.sendFile, and its callback; streaming large files (they are read whole today); a catch-all in a router mounted on a path, and `app.all`; `res.sendFile` in middleware; a HEAD 304 gets `Content-Length: 0` natively.
- [x] P1d-3: `app.use(express.urlencoded())`, `({ extended: true })` and `({ extended: false })`: form bodies read like body-parser 1.20 (UTF-8 only, 100kb, 1000 parameters, 413 / 415), decoded like qs or querystring, into the req.body that express.json() also fills (one route takes both). Fields are strings: a repeated key (array), a bracket key (object) or a missing required field answer 400 (`src/codegen/expressForm.ts`, `examples/http/forms.ts`, `tests/forms.test.ts`, compared with Node.js in both modes).
- [ ] Follow-ups of P1d-3: the other options (`limit`, `parameterLimit`, `type`...); gzip and deflate bodies (415 natively, also for express.json); the errors of the body parsers are not logged natively (Node.js logs them); number fields read from forms (`Number(req.body.qty)`, with P2 conversions).
- [ ] Pre-existing, seen in P1d: Express gives res.json and res.send replies (and OPTIONS) a weak ETag of their body (SHA-1) and answers 304 when it matches; the native server sends none. Routing is case-sensitive and strict about the trailing slash natively (`/data.json/` reaches the catch-all, not `/data.json`).
- [x] P1e-1 (2026-12-22, decisions by the user: order helmet, rate limit, multer; the versions of the real backend, installed as devDependencies: helmet 7, express-rate-limit 6, multer 2): `app.use(helmet())` and `app.use(helmet({ ... }))`. The compiler reads the options as helmet 7.2 reads them (defaults, each header on or off, policies, legacy names, CSP directives with `useDefaults`, `reportOnly` and `dangerouslyDisableDefaultSrc`), with helmet's errors as compile errors and its warnings printed when the server starts. The layer sets the headers that the reply lacks, after the handler (the handler's headers and the CSP of the error pages win, as in Express), and removes X-Powered-By (`src/codegen/expressHelmet.ts`, `examples/http/security.ts`, `tests/helmet.test.ts`: headers, errors and warnings compared with helmet itself for 40 option sets, and the server compared with Node.js).
- [ ] Follow-ups of P1e-1: options computed at runtime (a boolean from `process.env`, as the real backend does for HTTPS) and `null` to drop a default directive (rust-ts has no null; `useDefaults: false` with the wanted directives works); nonce functions in directives; the spread of `getDefaultDirectives()` (refused with a hint: helmet adds them anyway); `helmet.frameguard()` and the other middleware alone; helmet in a route or under a path; non-ASCII directive values (Node.js sends them as Latin-1).
- [x] P1e-2 (2026-12-23, decision by the user: memory store keyed by client IP, literal options; functions and stores later): `const limiter = rateLimit({ ... })` and `rateLimit({ ... })` written in place, given to `app.use(...)`, `app.use("/api", limiter, router)`, `router.use(...)` and the routes. Each limiter is a static started with the server, as express-rate-limit 6.11 creates its MemoryStore: one fixed window for every client, the hits of each client IP address, the legacy, draft-6 and draft-7 headers, `Retry-After`, `statusCode` and a text or JSON `message` past `max`, `max: 0` that only counts. The options are read as rateLimit() reads them (`headers` alias, `standardHeaders: true`, `validate`, the deprecated `draft_polli_ratelimit_headers`), and its first-request checks (X-Forwarded-For without trust proxy, `max: 0`) print its messages. Also: option literals can compute numbers and join strings (`15 * 60 * 1000`, shared with helmet in `src/codegen/literalOptions.ts`); `ExpressIncoming` carries the client address (`express_serve` gives the connection info); the headers that an `app.use` middleware sets before `next()` stay on the reply (`express_carry`, `src/codegen/expressCarry.ts`, a gap of P1b); the layers runtime no longer emits `ExpressLocals` for layers that only check their path (rustc warned) (`src/codegen/expressRateLimit.ts`, `examples/http/limits.ts`, `tests/rateLimit.test.ts`: options compared with what rateLimit() resolves for 16 option sets, 26 refused ones, and the server compared with Node.js: counts, headers, replies, window reset and messages).
- [ ] Follow-ups of P1e-2: the functions of the real backend (`keyGenerator`, `max(req)`, `skip`, `handler`), other stores (its PostgreSQL store), `skipFailedRequests` / `skipSuccessfulRequests`, limiters declared in an imported module, a limiter in a route whose handler is in another module, `trust proxy` and `req.ip`.
- [x] P1e-3 (2026-12-23, decisions by the user: `memoryStorage`, `.single` / `.array` / `.fields`, `req.file` / `req.files` with `fieldname`, `originalname`, `mimetype`, `size`, `buffer`, text fields in `req.body`, `limits`; `fileFilter` and the error-callback wrapper later, no `diskStorage`): `const upload = multer({ storage: multer.memoryStorage(), limits, preservePath, defParamCharset })` (or `multer()`, also written in a route) becomes a static `ExpressMulter`, and `upload.single(name)`, `upload.array(name, maxCount?)` and `upload.fields([{ name, maxCount? }])` a step of the routes that take them (application and router routes, with other middleware, in Express order). The step reads the multipart/form-data body as it arrives (the `ExpressMultipart` extractor, the last parameter of the handler) with a port of multer 2.5 and busboy 1.6: the multipart check of type-is, the Content-Type and Content-Disposition parsers (quoted strings and their escapes, `filename*` and its charset, `defParamCharset` defaulting to `latin1`), the part-header parser (16 KB, 2000 pairs, folded lines), the boundary search over pieces of any size, the limits of busboy and multer (sizes of field names and values, nesting depth, array index) checked in the same order, append-field's paths into `req.body`, `Unexpected file field` and `maxCount`, the first error winning, the body drained before Express's production 500 page and the error printed on stderr (`MulterError: File too large`). `req.file` is an `Option<ExpressFile>` (`Express.Multer.File`); `req.files` is read with a cast that keeps `undefined` (`Express.Multer.File[] | undefined`, or `{ [fieldname: string]: Express.Multer.File[] } | undefined`, whose fields are read with `files["x"] ?? []` or `files.x ?? []`); the text fields fill the typed `req.body`; a file serializes as JSON.stringify does (`buffer: { type: "Buffer", data }`). Also: the parser reads `Express.X.Y` type references and a single index signature (`{ [k: string]: T }`) for the cast; a multer middleware given to `app.use` is refused with a hint (`src/codegen/expressMulter.ts`, `src/codegen/expressMulterRuntime.ts`, `examples/http/uploads.ts`, `tests/multer.test.ts`: options and refused uses, the generated code, and the server compared with Node.js for about 75 requests: files, names, charsets, malformed forms, append-field paths, every limit and the order of the errors).
- [ ] Follow-ups of P1e-3: `fileFilter` and the error callback (`upload.single("x")(req, res, (err) => ...)`); `dest` and `diskStorage`; `upload.none()` and `upload.any()`; multer instances declared in an imported module, and multer in a route whose handler is in another module; `req.file` / `req.files` read by middleware; `Object.entries(files)` and the other uses of the object of `upload.fields`; busboy's other charsets; `req.file?.size` (with P2 optional chaining). `files["x"]` copies the files of the field (`.cloned()`, as Map `get` does for values that are not Copy): a borrow would avoid copying their buffers. Known differences: an array index above 100,000 in a field name answers `Field name array index too large` (JavaScript makes a sparse array); lone UTF-16 surrogates in names decoded as `utf16le` become U+FFFD; the integer-like keys of objects in `req.body` keep the order of the form, where JavaScript puts them first (invisible until dynamic JSON values exist, P3).

### P2 — Language features used everywhere

- [x] P2-1a (2026-12-26, decisions by the user: P2 in the order of this list; async methods first, module constants next; the example runs without a database): async methods of classes (100 classes in the real backend). An instance or static `async` method becomes an `async fn` of the impl with the usual receiver (`&self`, `&mut self`, none); `await obj.m()`, `await this.m()` and `await Type.m()` become `.await` calls, from async functions, async methods, `main` and route handlers (also controller handlers calling static helpers); generic classes included. A call without await, `await` on a method that is not async, and an async method implementing an interface method are compile errors (`src/codegen/asyncMethods.ts`, `examples/async/library.ts` with `examples/async/run.mjs`, `tests/asyncMethods.test.ts`: generated code, refusals, the example and an Express application compared with Node.js).
- [x] P2-1b (2026-12-26, decisions by the user: created at startup, in the order in which Node.js evaluates the modules, as LazyLock statics forced at startup; modified module state refused for now): module constants. The real backend declares its pool in a config module and its models as `module.exports = new SomeModel()` singletons used by the controllers. A top-level `const` read by functions, methods, constructors, handlers, other constants or other modules becomes a `static NAME: LazyLock<T>` (a Rust `const` for number, boolean and string literals), `pub(crate)` when exported; `export default new BookModel()` gives `BOOK_MODEL`. Each body that reads one starts with `let x = &*X;` (Copy values `*X`, literals `X`). Each static is forced (or looked up, when the code after reads it) at its declaration position in `rust_ts_init` or `main`, so the modules are created in Node.js order; the main of an entry with a user `main` forces the constants beside it first. An importer of a model also gets the types reachable through its class, and an Express application may send the imported data interfaces with `res.json` (they derive Serialize). Shared statics of an application whose initializer reads constants, and functions that read a shared variable, are supported. Refused: a top-level `let` read by a function, a shared variable modified by the handlers and read by another function, a constant whose type is incomplete (annotate it). Variables only the top-level code reads stay locals of main (`src/codegen/moduleConstants.ts`, `examples/constants/`, `examples/http/library/`, `tests/moduleConstants.test.ts`: generated code, refusals, the two examples compared with Node.js).
- [ ] Follow-ups of P2-1b: modified module state (a `Mutex` static, as the handler statics); the shared statics of the handlers are still created lazily, not at startup; the error hint of an assignment to a module constant ("declare it with let") leads to the refused case; `.join(&separator)` for a `&str` constant could be `.join(separator)`; `export const` with a destructuring pattern; `req.body` of an imported interface (Deserialize); shared literals of an application are still `LazyLock<String>` rather than `const`; interfaces imported by an application derive Serialize even when no handler sends them.
- [ ] Follow-ups of P2-1a: async methods in traits (`dyn` needs boxed futures), errors of methods reaching a caller try (also sync), async arrows and callbacks.
- [x] P2-2a (2026-12-26, decisions by the user: only where the interface is known; conditional spreads give optional fields; object rest refused for now; P2-2 split into object spread, destructuring, array spread): object spread (499 spreads in the real backend). `{ ...a, b }` becomes a struct literal whose fields come from the last part that gives them: the struct update syntax for a value of the same type that is moved (`User { name, ..u }`), field-by-field copies otherwise (cloning only the kept fields of a borrowed value), into the same or another interface (each field of the value must exist in the target). An optional field missing from a later spread keeps the earlier value (`.or(...)` / `.unwrap_or(...)`). `...(cond && { a })`, `...(cond ? { a } : {})` and `...(cond ? { a } : { b })` become `if` expressions (`...(x !== undefined && { x })` gives the Option through); the value of a call is bound first, and the values before it keep the source order. Without an expected type, `{ ...user, id: 2 }` has the type of `user`. In res.json, a `json!` literal with the keys of the value, or a block that inserts the keys in order (a key given again keeps its first place; `if let Some(x) = &x` for a tested optional value). Refused: spreads of classes, optional values, arrays, generic interfaces and unions, conditions that are not booleans, and a field that a later spread replaces (TS2783) (`src/codegen/objectSpread.ts`, the `ObjectSpreadExpr` node, `examples/spread.ts`, `examples/http/spread.ts`, `tests/objectSpread.test.ts`: generated code, refusals, both examples compared with Node.js).
- [ ] Follow-ups of P2-2a: object rest (`const { storedFiles, ...out } = data`, needs a generated struct); spreads into unions, generic interfaces and recursive interfaces; optional fields in JSON replies (`skip_serializing_if`), so that `{ ...row }` with optional fields can be sent; a spread with truthiness (`...(x && { x })`); the literal options of the packages now refuse a spread with their generic message ("expected helmet() or helmet({ ... })") rather than "object spread is not supported yet"; the ownership pass sees a spread value as read once, so a value read again after the spread (even a Copy field) is cloned field by field.
- [x] P2-2b (2026-12-26, decisions by the user: a destructured parameter is named and destructured by a `let` at the start of the body; `req.params` and `req.query` cast to an interface of optional strings): destructuring (546 destructurings in the real backend). `src/destructuring.ts` lowers the patterns right after parsing: a default becomes a marked `??` (`options.page.unwrap_or(1)`, dropped on a field that is never missing; `list.get(0).copied().unwrap_or(0)` past the end of an array), a nested pattern reads its field under the name of its key, the value of a call is named first, a destructured parameter of a function, method or callback is named after its type (`order`, or `item` / `pair` without one) with a `let` at the start of its body (also with a default value), and `for...of` items with defaults or nested patterns are destructured in the loop body. New names avoid the names of their function. `const { id, author: name } = req.params` reads the path parameters and `const { q, page = "1" } = req.query as BookQuery` the query string (the interface must have optional string fields). The bindings that the rest of the block never reads are left out of the patterns. `const { id, name }: Row = req.body` already worked (`src/codegen/patterns.ts`, `examples/destructuring.ts`, `examples/http/search.ts`, `tests/destructuringPatterns.test.ts`: generated code, refusals, both examples compared with Node.js).
- [ ] Follow-ups of P2-2b: defaults on nested patterns; patterns in the init of a `for (;;)` loop; inline object types (`{ x }: { x: int }`); a query interface imported from another module is not checked and its struct may warn as never built; an unused destructured callback parameter (`({ id }) => 1`); a value read again after the pattern makes the ownership pass clone the fields read by the defaults (`record.label.clone()`); `const { q } = req.query` without a cast.
- [x] P2-2c (2026-12-26, decisions by the user: also concat, rest parameters and push with several values; Math in a step of its own): array spread and rest. `[...a, x, ...b]` becomes a block that starts with the first array (moved at its last use, copied otherwise) or with the values before the first spread, then pushes the values and extends with the arrays (`extend(a)` at the last use, `extend_from_slice(&a)` otherwise); arrays that all stay in use are joined in one allocation (`[a.as_slice(), b.as_slice()].concat()`). Sets and Map keys and values are copied in insertion order (they become ordered collections, as with `Array.from`). `a.concat(b, [x])` is the same array as `[...a, ...b, x]` (it used to pass through as invalid Rust). `list.push(...more)` and `list.push(a, b)` extend the list (statements only). `const [first, ...rest] = list` gives `list.get(n..).unwrap_or_default().to_vec()` (empty when the list is shorter). A rest parameter of a function or method (`...xs: int[]`) is a `&Vec<T>`: the remaining arguments are gathered (`sum(&vec![1, 2, 3])`), a lone array spread is passed as it is. Comments between the elements are kept (`src/codegen/arraySpread.ts`, the `SpreadExpr` node, `examples/arraySpread.ts`, `examples/http/tags.ts`, `tests/arraySpread.test.ts`: generated code, refusals, both examples compared with Node.js).
- [ ] Follow-ups of P2-2c: rest parameters in arrow functions and callbacks; `f(...args)` to a function without a rest parameter (a tuple or a fixed-length array); the length returned by `push` with several values; a rest parameter typed `string[]` could be a `&[String]` slice; `const [first, ...rest] = list` panics on an empty list without a default, as P2-2b array patterns do.
- [x] Math (2026-12-26, decisions by the user: rounding keeps the type of its argument and converts where an int is expected; a division of integers inside a rounding is a real division with an integer result; an empty int[] in Math.max(...xs) stops the program; Math.random from a generator without dependency) (Math.max 79, round 56, min 45, ceil 29, floor 19, abs 18, random 1 in the real backend). `src/codegen/math.ts`: `Math.floor` / `ceil` / `trunc` are the f64 methods, `Math.round` is `rust_ts_math_round` (halves up, as JavaScript), and a double result becomes an int where an int is expected (`as i32`); `Math.ceil(total / limit)` with integers gives `(total as f64 / limit as f64).ceil() as i32`; an integer argument stays as it is. `Math.max` / `min` chain the values with a variable first (`limit.max(1).min(200)`, `1_i32.max(2)`), fold arrays (`fold(f64::NEG_INFINITY, f64::max)`, `.max().expect("Math.max of an empty array")` for integers) and refuse mixed integers and doubles. Also `abs`, `sign` (`rust_ts_math_sign` for doubles, `signum` for integers), `sqrt`, `cbrt`, `exp`, `expm1`, `log`, `log2`, `log10`, `log1p`, trigonometric and hyperbolic functions, `atan2`, `hypot`, `pow` (`n.pow(2)` for an integer with a literal exponent, `powf` otherwise) and the constants (`std::f64::consts`). `Math.random` is xorshift64* seeded per thread from the std `RandomState` (`rust_ts/math.rs`, emitted only with the functions the program uses). A file that declares its own `Math` keeps it (`examples/math.ts`, `examples/http/quotes.ts`, `tests/math.test.ts`: generated code, refusals, random numbers in [0, 1), both examples compared with Node.js).
- [ ] Follow-ups of Math: a double from Math compared or combined with an int variable (`Math.round(x) === count`) is refused as a mix of types, write `Math.round(x) as int`; an integer division deeper in a rounding (`Math.round(a / b * 100)`) stays an integer division; `Math.max` with NaN gives the other value (Rust) instead of NaN; infinities print `inf` instead of `Infinity` with console.log; the `**` operator; `Math.abs(i32::MIN)` overflows.
- [x] P2-3a (2026-12-26, decisions by the user: `rows[0]?.x` reads past the end as undefined, like JavaScript; split into P2-3a chains and P2-3b conditions, printing and JSON; `??=` left out) optional chaining (972 `?.` in the real backend: 493 `v?.f`, 152 `v.f?.f`, 47 `?.[`, 21 `?.(`). `src/optionalChain.ts` lowers each chain right after parsing: every `?.` link becomes an `OptionalExpr` (the value, a binding named after it, the rest of the chain reading the binding, and the same chain without this `?.` for a value that is never undefined). `src/codegen/optionalChain.ts`: a place is borrowed (`u.as_ref().map(|u| u.name.clone())`), a Copy value and the value of a call are taken as they are, `list.find(...)?.x` borrows the element found (no `.cloned()`), nested links become `and_then`, `rows[0]?.total` reads `rows.get(0)`, `a?.city === "Lyon"` becomes `is_some_and(|a| a.city == "Lyon")` (`!==` its negation), `cb?.(1);` and `logger?.info(x);` become `if let Some(cb) = ...`, and an omitted optional callback is `None::<fn(i32) -> ()>` (it used to be an untyped `None` that rustc rejected). Works with `??`, in callbacks, methods (`this.last?.name`), after `await`, on `req.user?.id` and on query strings (`examples/optionalChain.ts`, `examples/http/profiles.ts`, `tests/optionalChain.test.ts`: lowering, generated code, both examples compared with Node.js).
- [x] P2-3b (2026-12-26, decisions by the user: truthiness for optional values only, a value that is not optional must stay a boolean; every Option prints as JavaScript, also one written `Option<T>` with `Some(1)`) optional values in conditions, printing and JSON. `src/codegen/truthiness.ts`: in `if`, `while`, ternaries, `!`, `&&` and `||`, an Option is true as in JavaScript (an object or array present: `is_some()`; a string: `as_deref().is_some_and(|s| !s.is_empty())`; a number: not 0 and not NaN; a boolean: `== Some(true)`). The tested variable is narrowed where TypeScript narrows it and where the code reads it: `if (x)` and `x ? a : b` give `if let Some(x) = ...` (with `.filter` for strings and numbers, and for the other tests of `x && cond`), `if (!x || cond) return;` gives `let Some(x) = x.filter(...) else`, `const s = f(); if (!s) return;` drops the empty string and 0 (`values.find(...)` of numbers too), and the operands after `x &&`, `x !== undefined &&`, `!x ||` and `x === undefined ||` read the value (`is_some_and`, `is_none_or`); the last two also outside conditions (`return n !== undefined && n > 2`, which used to give invalid Rust). `src/codegen/optionalOutput.ts`: console.log and templates print `undefined` or the value through `rust_ts_shown` (`rust_ts/optional.rs`, no allocation); serialized structs get `#[serde(skip_serializing_if = "Option::is_none")]` on their optional fields, an object literal of `res.json` inserts an optional value only when present (key order kept), and optional array elements are null. Every existing example compiles to the same Rust (`examples/truthiness.ts`, `examples/http/accounts.ts`, `tests/truthiness.test.ts`: generated code, errors, both examples compared with Node.js).
- [ ] Follow-ups of P2-3b: narrowing a field or `req.user` (`if (req.user) { req.user.id }`, `if (!this.last) return;`), today only local variables and parameters are narrowed; `x || fallback` and `x && value` as values; `while (x) { x = x - 1; }` (the body cannot read the value it writes); an optional value in an object spread or an array literal of `res.json`; `JSON.stringify` outside Express. Reading a field of an optional field without narrowing (`u.last.name`) gives invalid Rust instead of a rust-ts error (this predates P2-3b).
- [ ] Follow-ups of P2-3a: `x ??= value`; `?.` after a non-null assertion (`a?.b!.c`); a function-typed field (`notify?: (name: string) => void`) renders as `Option<impl Fn>` in a struct, which rustc rejects; `x ?? "text"` gives a `match` where `unwrap_or_else` would read better; `u?.name === other` with an optional `other` copies the name.
- [x] P2-4a (2026-12-26, decisions by the user: split into P2-4a Promise.all and waits, P2-4b timer callbacks and `new Promise`; the promises run together on one task, as on the event loop of Node.js; the joins are rust-ts runtime code, without a dependency; a program will wait for its pending timers, as Node.js) `Promise.all` (75 in the real backend, almost all `const [a, b] = await Promise.all([f(), g()])`, 4 `items.map(async ...)`) and waits (`await new Promise(r => setTimeout(r, ms))`). `src/promises.ts` marks the calls of the array as awaited, allows an async arrow in the `map` of `Promise.all` only (an arrow that returns a call is awaited too), and reads the wait in its forms (`resolve`, braces, `() => resolve()`). `src/codegen/promises.ts`: `Promise.all([f(), g()])` gives a tuple from `crate::rust_ts_join2(f(), g()).await` (the future itself, or an async block when the call handles its errors), `Promise.all(items.map(async (item) => ...))` gives `crate::rust_ts_join_all(items.iter().map(|item| async move { ... }).collect::<Vec<_>>()).await` with the outer variables lent as references (`let started = &started;`), and the wait is `tokio::time::sleep` (Cargo feature `time`). The joins (`rust_ts/promise.rs`) poll the futures in place (`pin!` for tuples, one box per item for arrays) and keep the order of the results. Refused with a message: `Promise.all` not awaited, a promise in a variable, an empty array, a call whose errors would reach a try or the caller, other forms of `new Promise`, a wait that is not awaited (`examples/promises.ts`, `examples/http/dashboard.ts`, `tests/promises.test.ts`: parsing, generated code, errors, both examples compared with Node.js, also the order of the waits).
- [x] P2-4b (2026-12-26, decisions by the user: a callback gets copies of the constants and of the variables never modified, and may modify a variable that only it uses from then on, other cases are refused; Tokio everywhere, also for sync programs with timers; the runs of an async `setInterval` overlap, as in Node.js; general `new Promise` later) `setTimeout` / `setInterval` with callbacks (24 in the real backend), `clearTimeout` / `clearInterval`, `.unref()` / `.ref()`. `src/codegen/timers.ts`: a timer is `crate::RustTsTimer::new().timeout(duration, move |timer| ...)` (or `interval`, `timeout_async`, `interval_async`), a Tokio task registered in `rust_ts/timers.rs` (Cargo feature `timers`); `main` starts Tokio when any module of the program uses timers and ends with `crate::rust_ts_timers_settle().await`, which waits for the timers that are not unref'd. The callback receives its own timer (`clearInterval(poll)` in the callback becomes `poll.clear()`, the variable is then `_poll`); `NodeJS.Timeout` is `RustTsTimer` (Copy), and a `T | undefined` timer is cleared with `crate::rust_ts_clear_timer(t)`. Captured values are copied in a block before the timer (`let name = name.to_string();`), module constants are not; an async interval clones them per run. The callback is an arrow without parameters, sync or async, or the name of a function without parameters. The delay is at least 1 ms, as Node.js. Refused with a message: a modified variable read after the timer or by another callback, a timer in a loop that modifies a captured variable, a variable modified by an async interval, arguments after the delay, a callback with parameters (`examples/timers.ts`, `examples/http/reminders.ts`, `tests/timers.test.ts`: generated code, copies, errors, a timer of an imported module, both examples compared with Node.js).
- [ ] Follow-ups of P2-4b: `new Promise((resolve, reject) => ...)` in general (9 in the real backend); arguments after the delay; state shared and modified by several callbacks or by the code after the timer (needs `Rc<Cell>` / `Arc<Mutex>`); `let t: NodeJS.Timeout | undefined; t = setTimeout(...)` assigned later; an interval of a sync callback drifts like Tokio's `MissedTickBehavior::Delay`, not exactly like Node.js; a sync callback that calls an async function without `await` (write the callback `async`).
- [ ] Follow-ups of P2-4a: errors of the calls of `Promise.all` reaching a try or the caller (most handlers of the real backend wrap `Promise.all` in a try); `Promise.allSettled` / `race` / `any`; promises kept in variables (`const p = f(); ...; await p`); `Promise.all` of the async methods of `&mut self` (two futures cannot borrow `self` mutably); a sleep helper `function sleep(ms): Promise<void> { return new Promise(...) }` (write it `async` with `await new Promise(...)`); a variable modified by the futures of a map.
- [ ] `Date` (311): `new Date()`, `Date.now()`, `toISOString()`, dates in SQL parameters and JSON replies.
- [ ] Regular expressions (271): `.test`, `.match`, `.replace(/.../g, ...)`.
- [ ] `process.env` (148), with `dotenv`.
- [ ] `Object.keys` / `entries` / `values` / `assign` (233), `Number()` / `parseInt` / `parseFloat` on strings (492), `typeof` checks (84).

### P3 — Dynamic SQL and untyped rows

- [ ] SQL text built step by step (`sql += " AND name ILIKE $" + n`, or the same in a template string) with a parameter array filled by `params.push(...)`. Today the SQL text must be a literal and the parameters an array literal.
- [ ] Rows returned without a declared type (`SELECT d.*` sent with `res.json`): dynamic JSON values (`serde_json::Value`).
- [ ] `new pg.Pool({ user, host, database, password, port, max, ... })`, `pool.on("error", ...)`, `types.setTypeParser`, a transaction helper class around `pool.connect()`.

### P4 — Authentication and utilities

- [ ] `jsonwebtoken` (`sign` / `verify`, HS256, expiry), `bcrypt` (hash / compare), `crypto.randomUUID()` and `uuid` v4: map to the Rust crates `jsonwebtoken`, `bcrypt` and `uuid`.
- [ ] `AsyncLocalStorage` (request context for multi-tenant filtering).

### P5 — Socket.io

- [ ] `socket.io` on the Express server: `io.on("connection")`, `socket.on(event, ...)`, rooms (`socket.join`, `socket.leave`, `io.to(room).emit`), `io.use` authentication middleware, the Socket.io protocol over WebSocket (the `ws` work is its transport). The PostgreSQL adapter (multi-process emits) comes after.

### P6 — JavaScript sources and migration

- [ ] The backend is CommonJS JavaScript without types (`require` 1,152, `module.exports` 255). Decide between converting to TypeScript first and inferring types, as part of `rust-ts migrate` (v0.6).
- [ ] Packages with no reasonable native equivalent (`puppeteer`, `exceljs`, `handlebars`, `pdfkit`, `nodemailer`, `minio`, AI SDKs, Camunda client) stay on Node.js: design a progressive migration where some routes run natively and the rest stay on Node.js.

## Known gaps and follow-up work

Keep a feature here until both implementation and regression tests cover it.

- [ ] Binary data — Base64 and Base64URL, `Buffer.alloc`, `Buffer.concat`, shared views (`subarray` and Buffer slice semantics), offsets, numeric reads and writes, and aliased imports from `node:buffer`. Check mutations through shared views against Node.
- [ ] Files — write and append, streaming, encodings beyond UTF-8, options objects, file handles and recoverable Node error codes. Current read failures terminate the program.
- [ ] JSON — imported schemas, dynamic JSON values, revivers and `JSON.stringify`. Parsing errors are recoverable in a try (V8 messages); a schema mismatch is a TypeError natively, while Node.js accepts the value.
- [ ] Async — stored promises, combinators including `Promise.all`, async methods, callbacks and tests, top-level await and rejection handlers. Compare scheduling and errors with Node.
- [ ] Errors — errors thrown in callbacks, methods and constructors, or by imported functions, cannot reach a try outside them yet (diagnosed, except imported functions, whose errors still end the program). `break`/`continue` in a try with finally, custom error classes, `e.stack`, `e.cause` and `console.log(e)` are not supported.
- [ ] Modules — default and wildcard imports, re-exports, aliases for imported types, nested and merged namespaces, cyclic initialization, module-level state, JavaScript packages and CommonJS.
- [ ] CLI and paths — environment variables, full argv semantics, path variants and overloads, drive-relative Windows paths and an isolated CI run without Node installed.
- [ ] Language — object spread, reference identity for object keys, broader type aliases and literal unions. Track unsupported syntax in `examples/comprehensive.ts`, starting with unary `void`. TypeScript validation alone does not imply native support.
- [ ] Tooling — typed AST coverage for methods and built-ins, verification beyond synchronous single-file programs, and build caching for Cargo-backed binaries (dependencies already share `~/.cache/rust-ts/cargo-v1/target`; the executables themselves are rebuilt).

The [Node.js roadmap](#nodejs-compatibility-roadmap) tracks HTTP clients and servers, databases, WebSockets and migration tools. Step 14 remains deferred.

### Generated Rust review backlog

- [x] Move partitions into workers with `into_iter()` on the last use of an owned nested vector. Borrowed and reused sources keep `iter()`. Covered by native tests in `tests/threads.test.ts`.
- [x] Compare same-type integer operands directly for simple subtraction comparators. Test both directions at i32 limits and preserve floating-point handling for unordered results.
- [x] Infer struct derives from usage, including nested fields. Keep exported and union payload types conservative.
- [x] Test equal object keys, preserving the initial key on replacement and appending on reinsertion. Equality follows the class contract.
- [x] Lower single-expression full array traversals of Copy elements to iterators when the counter only indexes that array.
- [x] Cover cast boundaries and checked integer conversions. Run contracts and verify examples in debug and release.
- [x] Measure string-key copies in ordered collections. For 32 Map and 32 Set insertions, 64 key copies remain, replacements need zero. Removing 17 keys per collection now compacts with zero additional copies instead of 30. The native test counts zero allocator calls during those removals with lookup keys prepared in advance.

## Proposed order for the next steps

Step 14 (runtime benchmarks) is deferred at the user's request (2026-12-21). Step 15 is done. **Decision (2026-12-21): steps 16–26 cover the core Rust features still missing, and all of them come before the [Node.js compatibility roadmap](#nodejs-compatibility-roadmap).** Step 27 (faster development builds) was added on 2026-12-21 at the user's request; it also comes before Node.js. Lifetimes written in the source, macros, `unsafe` and const generics stay out of scope, because they contradict the no-complex-Rust-syntax rule.

| Step | Scope | Completion check |
| --- | --- | --- |
| 12 | Map and Set | Compile and run a word counter and a duplicate detector. See the checklist below. |
| 13 | Enums and switch | Match enum variants in Rust, test default branches and diagnose unsupported fallthrough. |
| 14 | Runtime benchmarks (deferred) | Compare release binaries against hand-written Rust and record the first ratios in `bench/RESULTS.md`. |
| 15 ✅ | Rattle-inspired verification | Run `rust-ts verify` on the identity example below and distinguish a proof, a counterexample and an unproved obligation. |
| 16 ✅ | Discriminated unions → Rust enums with data | `type Shape = { kind: "circle"; r: double } \| { kind: "rect"; w: double; h: double }` becomes `enum Shape { Circle { r: f64 }, Rect { .. } }`. Object literals build variants, `switch (s.kind)` and `if (s.kind === ...)` narrow to a `match` / `if let` with field bindings. An exhaustive example runs with the same output as Node.js. |
| 17 ✅ | Tuples, destructuring, Map/Set iteration | `[int, string]` → `(i32, String)`, `const { x, y } = p`, `const [a, b] = pair`, `for (const [k, v] of m)`, `keys()`, `values()`, `entries()`, `new Map([...])`. Iteration over a Map follows the insertion order, like Node.js. |
| 18 ✅ | Recursive types | Optional recursive interface links use `Option<Box<T>>`. The linked list and binary tree in `examples/recursive.ts` print `6 14`. |
| 19 ✅ | Closures and iterator methods | See `examples/iterators.ts` for named callbacks, captures and the eight new array methods. |
| 20 ✅ | Conditions, errors and parameters | See `examples/defaults.ts` for ternaries, `throw new Error(msg)`, optional and default parameters. |
| 21 ✅ | Generics | Generic functions and classes, `<T extends X>` → `<T: X>`, monomorphized by rustc. See `examples/generics.ts`. |
| 22 ✅ | Standard traits | `Display`, `PartialEq`, `Eq`, `PartialOrd`, `Ord`, `Hash` and `Default` for classes. See `examples/standard.ts`. |
| 23 ✅ | Numeric types, conversions, strings | Test casts, checked integer conversions, Unicode and unsigned verification with `examples/conversions.ts`. |
| 24 ✅ | Modules | Relative named imports compile to inline Rust modules and `use crate::...` paths. See `examples/modules/main.ts`. |
| 25 ✅ | Built-in tests | `test("name", () => { ... })` → `#[test]`, run by `rust-ts test`. See `examples/modules/checks.ts`. |
| 26 ✅ | Concurrency | `spawn(() => ...)` / `join()` → `thread::spawn(move || ...)`, `Mutex<T>` → `Arc<Mutex<T>>` with `get`, `set`, `update`, `lock`. See `examples/threads.ts`. Channels and async stay for v0.2. |
| 27 ✅ | Faster development builds | `rust-ts run --dev` and `build --dev`, verified executable reuse and local timing measurements. |

### Step 27 — Faster development builds ✅

Development builds keep Rust as the target and retain its borrow checking. The release profile still uses `opt-level=3`, `lto=fat` and `codegen-units=1`. Use different output paths with `-o` to reuse both profiles independently.

- [x] `--dev` for `build` and `run` uses opt-level 0 with debug assertions and overflow checks. Release remains the default.
- [x] Check the executable digest, generated Rust, compiler versions and flags before skipping recompilation. A hit still checks `rustc -vV`.
- [x] Run `node scripts/measure-build.mjs` after building. Windows wall times below include CLI startup and program execution. Cold uses a fresh output, cached is the median of three subsequent runs.

| Program | Dev cold | Dev cached | Release cold | Release cached |
| --- | ---: | ---: | ---: | ---: |
| loops | 1132 ms | 356 ms | 4043 ms | 300 ms |
| inventory | 1285 ms | 297 ms | 4306 ms | 399 ms |

- [ ] Follow up in [rust-ts 2.0](#rust-ts-20--faster-native-compilation) on incremental compilation, runtime reuse and Cranelift. The timings above measure rust-ts only. A fresh output path does not guarantee a clean dependency build.
- Reminder: rust-ts sources are valid TypeScript, so `node --experimental-strip-types app.ts` already runs them instantly for quick checks, with known differences (int overflow, panics, integer division).

### Step 26 — Threads and Mutex ✅

Decisions (2026-12-21, chosen by the user):
- Threads are started with `spawn(() => ...)`, which returns a `JoinHandle<T>`; `h.join()` gives the result. The same shape can later target `tokio::spawn` for async (v0.2).
- Shared mutable state is an explicit `Mutex<T>` class (Rust `Arc<Mutex<T>>`); rust-ts adds the `Arc` clones. Channels are not part of this step.
- Captures follow the usual ownership rule: a value no longer used is moved into the thread, a value still used afterwards is cloned first. A thread cannot modify a captured variable (diagnostic suggesting a Mutex).

- [x] Prelude: `spawn<T>(body: () => T): JoinHandle<T>`, `interface JoinHandle<T> { join(): T }`, `class Mutex<T>` with `get`, `set`, `update`, `lock`. Rust types `thread::JoinHandle<T>` and `Arc<Mutex<T>>` (`use std::thread;`, `use std::sync::{Arc, Mutex}`).
- [x] `src/codegen/threads.ts`: `thread::spawn(move || ...)`. The ownership pass records which captured variables are used after the call or by the next loop iteration; those are cloned in a block before the closure (`thread::spawn({ let m = m.clone(); move || ... })`). A capture used once inside the thread is moved, not cloned again. A non-Copy parameter captured by a thread becomes an owned parameter, so callers hand values over without a copy. `this` and modified captures are refused.
- [x] `h.join()` → `h.join().unwrap()` (the thread's panic is propagated); joining twice is refused. `for (const h of handles)` consumes the array (`for h in handles`).
- [x] Mutex: `new Mutex(v)` → `Arc::new(Mutex::new(v))`; `get()` → `*m.lock().unwrap()` (or `.clone()`); `set(v)`; `update(n => ...)` locks once, copies the value (`std::mem::take` for strings and collections) and stores the result; `lock(xs => ...)` gives `&mut *guard` (or `&*guard` when only read) and returns the callback's value. A Mutex needs no `let`. Printing a Mutex or a handle, or storing them in a struct field, gets a diagnostic.
- [x] Fixed on the way: a declared return type on the spawned arrow (`(): int =>`) is kept when the body ends with `throw`.
- [x] `tests/threads.test.ts` (28 tests). `examples/threads.ts` (parallel sum, shared list and counter) compiles without rustc warnings and prints the expected totals. Node.js has no `spawn`/`Mutex`, so this example is checked natively only.

Not yet: channels (`channel<T>()` with send/recv), Mutex or handles as struct fields, read-write locks and atomics, scoped threads that borrow locals without cloning, `for...of` over an array that is consumed when it is no longer used (currently `parts.iter()` + clone), and formal verification of threaded code.

### Step 25 — Built-in tests ✅

- [x] Compile top-level synchronous tests to Rust test functions. Validate names, callback signatures and `assert(condition, message?)`.
- [x] Run native test binaries in temporary directories. Accept a file, a directory or the current working directory. Forward filters and options after `--`.
- [x] Include dependencies in file mode and avoid duplicate tests during directory discovery. Check failures, exit codes, filters and normal execution in `tests/builtinTests.test.ts` and `tests/cli.test.ts`.

### Step 24 — Local modules ✅

- [x] Resolve relative paths from each importer, including extensionless imports, directory indexes and explicit `.ts` or `.js` paths. Emit each dependency once in a standalone Rust file.
- [x] Expose named declarations with `export`. Preserve module-local names, function aliases, type-only imports, ownership signatures and shared collection representations.
- [x] Diagnose missing files, cycles, private names and unsupported imports. Protect imported sources from output collisions. See `tests/modules.test.ts` and `tests/cli.test.ts`.
- Multi-file verification, module initialization statements, re-exports, type aliases in imports and package resolution remain deferred.

### Step 23 — Numeric types, conversions and strings ✅

- [x] Use numeric `as` casts and checked `tryInto<T>` conversions. Strict `parseInt<T>` defaults to `i32` and returns a Result.
- [x] Add string `split`, `slice`, `charAt` and `chars`. UTF-16 indexing replaces isolated surrogates with U+FFFD. See `tests/conversions.test.ts`.
- [x] Verify signed and unsigned integer operations at their declared widths, including integer casts, overflow and counterexamples. Pointer-sized integers follow the Node.js host. Strings, Result and floating-point expressions remain outside verification.

### Step 22 — Standard traits ✅

- [x] Use public `toString` for Rust formatting, `equals` for equality and `compareTo` for ordering and comparator-free sorting. Fall back to comparison with zero for equality when only `compareTo` exists.
- [x] Infer hashes from direct comparisons of hashable fields. Support `hashCode(): int` for custom equality. Class keys use value equality, which differs from Node.js object identity. Users must keep equality, ordering and hashing consistent.
- [x] Generate `Default` from a public static `default()` factory or a public constructor callable without arguments. Check signatures and borrowing and run `tests/standard.test.ts`.

### Step 21 — Generics ✅

- [x] Parse type parameters on functions and classes. Resolve explicit and inferred type arguments, including nested arrays and class fields.
- [x] Lower a single method-interface constraint to a Rust trait bound with static dispatch. Check arity, incompatible bindings and missing implementations.
- [x] Infer Rust bounds for cloning, comparison and debug printing. Keep inferred method bounds local and propagate them to generic callers. See `tests/generics.test.ts`.
- Deferred features include method-specific type parameters, generic interfaces, multiple constraints, default type arguments and formal verification of generic functions.

### Step 20 — Conditions, errors and parameters ✅

- [x] Lower a boolean ternary to a Rust `if` expression. Track branch ownership separately and check verification obligations under each branch condition.
- [x] Treat `throw new Error(message)` as a terminating statement and emit `panic!`. Use `Result` for recoverable errors.
- [x] Pass optional and default arguments to declared functions, methods and constructors as `Option<T>`. Evaluate missing defaults in declaration order before contracts. Test cases live in `tests/defaults.test.ts`.
- Remaining limits include optional and default parameters on arrows, catching exceptions and formal verification of throws or optional and default parameters.

### Step 19 — Closures and iterator methods ✅

- [x] Support local function values, captures, named callbacks, function parameters and returned closures with `impl Fn`. Mutable captures work in local callbacks. Higher-order parameters require a shared-callable function.
- [x] Add `reduce` with an optional seed, `find`, `findIndex`, `some`, `every`, comparator-based `sort`, `slice` and `forEach`. Borrow slices of local arrays in read-only method chains and copy standalone slices.
- [x] Fuse simple expression-only `map` and `filter` stages over Copy values. Preserve eager evaluation around blocks and function calls. Check generated code and runtime behavior in `tests/iterators.test.ts`.

### Step 18 — Recursive types ✅

- [x] Detect direct and mutual recursion in interface fields. Box optional links and explicit `Option<T>` links. Keep vector elements and unrelated fields unchanged.
- [x] Support nested literals, link assignment and borrowed traversal with `match`. Extracting an owned value can clone the subtree.
- [x] Use single ownership. Diagnose required cycles, direct self-links and direct reuse of a child binding. General alias analysis, shared graphs, recursive class links and destructuring boxed links remain unsupported.
- [x] Run native examples and regression tests in `tests/recursive.test.ts`.

### Step 17 — Tuples, destructuring, Map/Set iteration ✅

Decisions (2026-12-21, chosen by the user):
- Map and Set iterate in insertion order, like Node.js. When a program iterates a Map (or a Set), every Map (or Set) of the program becomes a small ordered table generated at the end of the `.rs` file (`OrderedMap` / `OrderedSet`: a `Vec` of entries plus a `HashMap` index, no crate). Programs that never iterate keep `HashMap` / `HashSet`.
- `const [a, b] = xs` on an array (not a tuple) is allowed: it reads `xs[0]`, `xs[1]` and panics if the array is too short.

- [x] Oxc adapter: tuple types (no optional, rest or named elements), one-level `[a, , c]` and `{ x, label: name }` patterns in `const`/`let` and `for...of` (no defaults, rest or nesting), `[...x]` → `Array.from(x)`.
- [x] Tuples: `(i32, String)`, Copy when every element is. `[1, "a"]` where a tuple is expected → `(1, String::from("a"))` with arity and element checks; `t[0]` → `t.0` (constant, bounds-checked index); `t.length` → constant. An array literal with mixed types suggests a tuple.
- [x] Destructuring (`src/codegen/iteration.ts`): a value no longer used is moved into the pattern; a place still in use, or a borrowed parameter, binds Copy parts by copy and the others with `ref` (`let &Point { x, ref label, .. } = p;`, `let Rect { w, h, .. } = *self;`). When the rest of the block modifies the source, each part is copied out (`let label = p.label.clone();`) so no borrow outlives the write. A computed array is stored in a temporary first.
- [x] `for...of` over arrays, Sets, `m.keys()`, `m.values()` (`values_mut` when values are modified in place) and `for (const [k, v] of m)` (`for (k, &v) in m.iter()`, `iter_mut` when needed, `&(mut v)` for a modified Copy copy, `keys()` when the value is not bound). Element patterns: `for &(ref k, v) in pairs.iter()`. Modifying the iterated collection in the loop is refused, with a hint to iterate over a copy.
- [x] `new Map([[k, v], ...])` / `new Set(xs)` → `collect` (types inferred from the values; a mapped array is collected directly, a borrowed array is copied element by element). `Array.from(x)` / `[...x]` copy an array, a Set, keys, values or entries into a `Vec`.
- [x] Fixed on the way: a counter starting from `0` no longer emits `0 + x`.
- [x] `tests/destructuring.test.ts` (54 tests). `examples/inventory.ts` prints exactly the same output as Node.js, with no rustc warning.

Not yet: nested patterns, defaults and rest elements, `for (const e of m)` without a `[k, v]` pattern, `forEach` on a Map, printing a tuple like Node.js (`console.log(t)` uses Rust's `(1, "a")` format), and `entries()` of an array.

### Step 16 — Discriminated unions ✅

Decisions (2026-12-21, chosen by the user):
- Both forms are accepted. Inline object types (`type Shape = { kind: "circle"; r: double } | ...`) become struct variants (`Circle { r: f64 }`). Named interfaces (`type Shape = Circle | Rect`) become tuple variants wrapping the struct (`Circle(Circle)`), so a `Circle` can also be used on its own.
- The discriminant is any field that every member declares with a distinct string literal type (`kind`, `type`, `tag`...), as in TypeScript. It disappears in Rust: its value names the variant (UpperCamelCase).
- Unions of primitive types (`int | string` narrowed by `typeof`) are not part of this step; they keep a clear diagnostic.

- [x] Oxc adapter: `type X = A | B` → `UnionDecl` (inline `TSTypeLiteral` members with their fields, named members as references). String literal types → `LiteralType`, allowed only as tag fields (interfaces and union members). Other aliases, anonymous object types, primitive unions and literal types elsewhere get diagnostics.
- [x] `src/codegen/unions.ts`: the tag is the first literal field common to every member; values must be distinct and give distinct UpperCamelCase variants. Inline members → struct variants (`Circle { radius: f64 }`, unit variant when only the tag remains), named members → `Circle(Circle)`; an interface's tag field is left out of its struct. Same derive as structs (`Debug, Clone, PartialEq`). Non-exported unions with variants never constructed get `#[allow(dead_code)]`.
- [x] Object literals pick their variant from the tag (`Shape::Circle { radius: 2.0 }`, `Shape::Square(Square { .. })`). A named member value where the union is expected is wrapped (`Shape::Square(sq)`). Tag values are checked.
- [x] `switch (s.kind)` → `match` (`match s` for a borrowed parameter, `match &s` / `&mut s` otherwise, mutable when a case writes to `s`). A one-label case narrows `s`: inline variants bind only the fields read (Copy fields read through `*`, others stay borrowed and are cloned when a value is needed; bindings are renamed to avoid shadowing); named variants rebind `s` to the struct. Several labels → or-pattern without bindings. Exhaustiveness follows TS (tail `match`, all-paths return, `default` dropped when unreachable).
- [x] `if (s.kind === "circle")` (and `else if` chains) → `if let` with the same narrowing. Other tag comparisons → `matches!(...)` / `!matches!(...)`.
- [x] Fixed on the way: the exhaustiveness check of a switch on a local variable ran before the variable was in scope (the ownership pass now records each switch's union).
- [x] `tests/unions.test.ts` (42 tests). `examples/unions.ts` prints exactly the same output as Node.js, with no rustc warning.

Not yet: narrowing a non-variable subject (`switch (this.shape.kind)` matches, but its fields need `const s = this.shape;`), narrowing after an early return (`if (s.kind !== "circle") return;`) or inside `&&`, fields common to every member read without narrowing, reading the tag as a value (`console.log(s.kind)`), and `match(...)` on unions.

### Step 12 — Map and Set ✅

- [x] Resolve `Map<K, V>` and `Set<T>` to Rust types and generate the corresponding imports in `src/codegen/types.ts`.
- [x] Preserve type arguments for `new Map<string, int>()` and `new Set<string>()` in the Oxc adapter and rust-ts AST (`NewExpr.typeArgs`). Empty collections become `HashMap::new()` / `HashSet::new()`. The type comes from the type arguments or from the context (annotation, field, parameter). An unannotated `let` gets an explicit Rust type.
- [x] `size` → `len() as i32`. `has` → `contains_key` / `contains`. `delete` → `remove` (`.is_some()` on a Map only when the value is used). Map `get` → `get(&k).copied()` (`.cloned()` for non-Copy values), Map `set` / Set `add` → `insert`, `clear`. Keys are borrowed (`&k`, a literal stays `"a"`) and inserted keys and values follow the ownership analysis: moved on last use, cloned otherwise. `set`/`add` used as a value or chained is rejected.
- [x] `counts.get(word) ?? 0` goes through `Option` (`unwrap_or` for a literal fallback, `match` otherwise, so the fallback runs only for missing keys). Counters `m.set(k, (m.get(k) ?? d) op x)` become `*m.entry(k).or_insert(d) op= x` (one lookup). When the key would have to be copied (borrowed `&str`, reused variable), they become `get_mut` plus an `insert` only for new keys, so there is no allocation on hits.
- [x] Mutation of a `const` collection is reported. Keys and Set elements require `Eq + Hash`. Integers, booleans, characters, strings, enums and classes with suitable equality and hashing are supported. Floating-point keys remain unsupported.
- [x] `tests/collections.test.ts`: 28 tests (frontend, generated Rust, 14 diagnostics, native runs). `examples/wordcount.ts` and `examples/duplicates.ts` run through `rust-ts run`. For `a, b, a`: `a: 2`, two distinct words.

Not yet: `new Map([...])` initial entries, iteration (`for (const [k, v] of m)`, `keys()`, `values()`), `forEach`, and Map/Set as `map`/`filter` sources. Printing a whole collection uses `{:?}`, in unspecified hash order.

### Step 13 — Enums and switch ✅

- [x] `enum` → Rust `enum` with `#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]`: values are copied, compared with `==`, and usable as Map/Set keys. Explicit numeric values become discriminants (TS and Rust both continue with +1). String enums keep their text. Members are renamed to UpperCamelCase variants (`FAST_LANE` → `FastLane`).
- [x] Printing follows TypeScript: a `Display` impl prints a numeric enum's value and a string enum's text. It is generated only when a value is formatted. Non-exported enums with members never constructed get `#[allow(dead_code)]`, because TS does not report unused members.
- [x] An enum is neither a number nor a string: implicit conversions, comparisons with other types, `<`/`>` and arithmetic are rejected with hints. `const enum`, computed members, mixed or non-integer values are rejected as well.
- [x] `switch` → `match` on enums, integers, strings (`.as_str()`, or directly on a borrowed `&str`), booleans and chars. Consecutive labels share an arm (`A | B`). `default` becomes the last arm `_`, and is dropped when the labels already cover every value (it would be unreachable). `_ => {}` is added when needed. The final `break` disappears, and single-statement arms use the short form.
- [x] A final switch whose cases all end with their only `return` becomes the function's tail `match` (`Light::Red => Light::Green,`). An exhaustive switch where every case returns counts as returning on all paths, as in TypeScript.
- [x] Diagnosed: fallthrough (a non-empty case that does not end with break/return/continue), `break` in the middle of a case, non-constant or duplicate labels, labels of another enum, float subjects. `continue` and breaks of loops nested in a case work.
- [x] `tests/enums.test.ts` (37 tests). `examples/enums.ts` prints exactly the same output as the same file run by Node.js.
- [x] Fixed on the way: `match`/`switch` on a borrowed string parameter no longer emits `.as_str()` on `&str`.

Known limit: `let total = 0;` followed by a switch (or if/else) that assigns `total` in every branch triggers rustc's `unused_assignments` warning. Detecting it would require definite-assignment analysis to emit `let total;`.

## Oxc migration ✅

- [x] All commands use [oxc-parser](https://oxc.rs/docs/guide/usage/parser) 0.163.0 with TypeScript module syntax and semantic diagnostics. Use raw AST transfer where supported and Oxc's normal transfer otherwise. Node versions follow `^20.19.0 || >=22.12.0`.
- [x] The adapter in `src/parser.ts` lowers the supported subset to the existing rust-ts AST. For new syntax, inspect Oxc node types and add lowering, ownership analysis, code generation and tests. Unsupported constructs produce diagnostics. TypeScript remains a development dependency.
- [x] Replaced the old scanner tests with equivalent frontend coverage. Rechecked generated Rust against the pre-migration fingerprints for all 12 examples on Windows. All matched.
- [x] Local parsing measurement on Node 24.15.0, median of nine batches of 30 passes over 12 in-memory examples. The old parser took 72.7 ms per batch. Oxc with raw transfer, semantic checks and AST lowering took 27.4 ms. The measurement excludes file I/O, Rust generation, rustc and program execution.

## Ground rules (already decided)

- **Source files are valid TypeScript.** VS Code must show no errors in rust-ts files. Anything that isn't TS syntax gets rejected with a migration hint. That covers C-style `int x`, `let mut` and `pub`.
- **No complex Rust syntax in the source**: no `&` / `&mut` / lifetimes, no `trait` / `impl`. The compiler infers borrows, clones and `&self` / `&mut self`.
- `number` → `i32` (integer division), `double` → `f64`. Precise types are aliases declared in `prelude/rust-ts.d.ts`.
- `let` = mutable, `const` = immutable, `export` = `pub`, `function main(): int` = process exit code.
- `null`, `any`, `unknown`, class inheritance and `try/catch` are compile errors. Allow `extends` for generic bounds and `undefined` as a placeholder for an optional or default argument.
- The output must be idiomatic Rust that compiles **without warnings**. Every feature gets unit tests (rust-ts → expected Rust) plus an end-to-end `rustc` test.
- **English everywhere in code**: comments in the compiler, the tests, the prelude and the examples (identifiers and strings included in examples). User-facing text is English too: errors, hints (`= help:`), CLI usage, the `verify` report and contract panic messages.
- **Source comments are kept in the generated Rust**: `//` and `/* */` are copied as they are. `/** */` and `///` stay doc comments on items (fn, struct, field, method) and become plain comments elsewhere. Trailing comments stay on their line. Every new construct must carry its comments too (see `Commented` in `src/ast.ts` and `src/codegen/comments.ts`).
- Work proceeds one step at a time, and the user confirms ("OK, continue") before the next step.

## Rust-inspired syntax (decided, all valid TypeScript)

Every construct is declared in the prelude, so the editor type-checks it.

| Feature | rust-ts syntax | Generated Rust | Status |
|---|---|---|---|
| Pattern matching | `match(r, { Ok: (v) => ..., Err: (e) => ... })` | `match r { Ok(v) => ..., Err(e) => ... }` | done |
| Error propagation | `f().try()` (`f()!` was rejected: the editor would type it wrongly) | `f()?` | done |
| Precondition | `requires(b != 0);` (first lines of the body) | `assert!(b != 0);` | done |
| Postcondition | `ensures((result) => result >= 0);` | `debug_assert!` on the returned value | done |

In a block arm `(x) => { ...; return v; }`, the final `return` gives the **arm's value** (TypeScript arrow semantics). A `return` anywhere else inside an arm is a compile error.

## Step 4 — Option / Result / match ✅

- [x] Prelude: `Option<T>`, `Result<T, E>`, `Some`, `None`, `Ok`, `Err`, `match` overloads, and the methods `try`, `unwrap`, `unwrapOr`, `expect`, `isSome`/`isNone`/`isOk`/`isErr`.
- [x] Parser/AST: `match(subject, { Arm: (x) => expr, ... })` with arms `Some`, `None`, `Ok`, `Err`, int/string/bool literals, and `_` (optionally binding the value).
- [x] Codegen: constructors with expected-type propagation (`Ok("x")` → `Ok(String::from("x"))`, `Some(2)` → `Some(2.0)` for `Option<double>`).
- [x] Codegen: `match` as a statement (no `;`) and as an expression. Block arms are supported, string subjects use `.as_str()`, and unused bindings become `_`.
- [x] `.try()` → `?`. The compiler checks that the enclosing function returns an Option/Result with the same error type.
- [x] Checks: exhaustiveness, `_` must come last, arm/subject type agreement, no matching on floats, and `let r = None` without a type annotation.
- [x] End-of-step test: `examples/divide.ts`, compiled with `rustc -O` and run, with zero warnings.
- [ ] Extend inline arrow support from arrays to `Option.map` and `andThen`. Also add `?.` on Option and `main(): Result<void, string>`.

## Step 5 — Automatic borrows and mutability ✅

`&self` / `&mut self` inference is already in place (step 3). Step 5 extends it to parameters and call sites.
- [x] Move/clone analysis: a non-Copy value (`String`, `Vec`, structs) passed by value and used again later gets `.clone()`. A last use gets moved.
- [x] Parameter borrowing: a `string` parameter that is only read becomes `&str`, and other non-Copy read-only parameters become `&T`. Call sites get `&` inserted automatically.
- [x] Mutated parameters of non-Copy types → `&mut T`, and call sites get `&mut`.
- [x] Fields read through `self` in value position → `.clone()` (can't move out of a borrow).
- [x] Extend mutation analysis to the mutating built-ins (`push`, `pop`, `set`, `clear`...), so that `const xs = []; xs.push(1)` is reported.
- [x] End-of-step test: `function lengthOf(s: string): int { return s.length; }` called twice with the same variable in `examples/borrow.ts`.

Limitations: ownership is tracked per binding, so unrelated fields can trigger conservative clones. Complex overlapping borrows may still require rustc diagnostics.

## Step 6 — Traits and visibility ✅

- [x] Method-only interfaces generate traits. Receivers default to `&self` and become `&mut self` if any implementation mutates the receiver.
- [x] `class X implements Y` → `impl Y for X` for the trait's methods, and `impl X` for the rest.
- [x] Borrowed trait parameters use `&dyn Trait` or `&mut dyn Trait`. Owned trait values use `Box<dyn Trait>`. Array literals and single-value `push` box concrete elements of `Y[]` automatically.
- [x] Visibility: `export` on interfaces/classes → `pub` struct/trait, and `private` members stay private.
- [x] End-of-step test: `examples/traits.ts` dispatches to two implementations and stores both in a vector.

Current limits: declare `implements` explicitly. Interfaces cannot mix fields and methods. Multiple traits on one class must have distinct method names. Boxed trait objects cannot be implicitly cloned.

## Step 6 bis — Contracts (inspired by Rattle) ✅

- [x] Prelude declarations for `requires` and `ensures`. The editor defaults the callback parameter to `number`. Annotate other result types.
- [x] `requires` emits an entry assertion with a diagnostic naming the condition in all builds. Constructors support preconditions on their inputs.
- [x] `ensures` checks one evaluated result with `debug_assert!`, including early returns and `.try()` propagation. Requires a value-returning function or method.
- [x] Reject misplaced contracts, non-boolean conditions, direct mutation and propagation inside conditions. Calls to helpers are not proven free of side effects.
- [x] Inspected `rustc examples/contracts.rs -O --crate-type lib --emit=llvm-ir -o -` with rustc 1.100.1. The optimized division used `udiv` after the entry checks, with no redundant zero-divisor panic or postcondition code.

### Rattle-inspired verification roadmap

Step 6 bis supplies runtime checks. Step 15 proposes a separate verifier for pure functions. Loop proofs and backend verification follow later.

- [x] `rust-ts verify app.ts` (`src/verify/`) uses Z3 through the `z3-solver` npm package (WebAssembly, chosen by the user on 2026-12-21). It is loaded only by `verify`, never by emit/build/run. It covers pure top-level functions whose parameters and result are signed or unsigned integers or `bool`. Each path is executed symbolically (let, reassignment, if/else, blocks, switch, early returns, `&&`/`||` short-circuit). The function assumes its own `requires`. Obligations: each `ensures` on every return path, the `requires` of every callee at each call, division and remainder by zero, and overflow of `+ - *`, unary `-` and `MIN / -1`. Overflow must be proved absent, as decided by the user (Rust debug builds panic). Calls are modular: the callee's `ensures` is assumed under its `requires`, so recursion gives partial correctness.
- [x] Each obligation is reported as `proved`, `counterexample` (parameter values, with a note when it relies on callee contracts that may be too weak) or `unproved`, with `file:line:col`. Unsupported code makes the whole function `non prouvé` with the reason: loops, side effects, strings, floats, methods, non-verifiable callees. So do solver timeouts (10 s per obligation) and files with nothing to prove. The exit code is 0 only when everything is proved.
- [x] Identity test: proved with `requires(x >= 0)`, a negative counterexample without it. The runtime checks of step 6 bis are unchanged. `examples/verify.ts` has 10 proved obligations and 2 intentional refutations. `tests/verify.test.ts` has 25 tests, including the CLI.
- [ ] Extend the verifier to existing loops and arrays with loop invariants, index bounds and reusable library specifications.
- [ ] Investigate independently checkable proofs and a verified backend. Document the trusted components and assumptions for each guarantee.

[Rattle](https://github.com/anthropics/rattle/blob/main/rattle/README.md) connects proofs over its intermediate representation to executables under [documented assumptions](https://github.com/anthropics/rattle/blob/main/rattle/docs/THREAT_MODEL.md). Our initial verifier would cover source semantics only. Rust generation, rustc and LLVM would remain trusted.

## Step 7 — CLI and full workflow ✅

- [x] `rust-ts app.ts` writes `app.rs`, with `-o out.rs` and `--ast` available.
- [x] `rust-ts build app.ts` generates Rust and invokes rustc with the release profile below. Supports `--native` and `-o` for the binary.
- [x] `rust-ts run app.ts` builds, executes and forwards standard streams, arguments after `--` and the exit code.
- [x] Print the generated Rust path on rustc failure. Mapping diagnostics to TypeScript lines remains future work.
- [x] Packaged CLI and prelude tested with a local tarball and `npx rust-ts run hello.ts` on Node 20.20.2.
- [x] Native tests verify `Hello, world!`, exit code 42, paths with spaces and failed rebuilds.

## Performance (cross-cutting requirement)

Goal: **rust-ts programs run within 5% of equivalent hand-written, idiomatic Rust.** rust-ts already compiles to native code through `rustc`/LLVM, the same execution model as Rattle. No published Rattle speed figures are known, so the measurable target is hand-written Rust.

Levers, in order of impact:
1. **Review copies.** Read-only parameters can use `&str` or `&T`, including `&Vec<T>` for vectors. Evaluate slice parameters (`&[T]`) and measure conservative clones caused by tracking whole bindings.
2. **Precise numeric types.** Keep `int` = `i32` and `double` = `f64`. Use `usize` for indices and loop counters internally to avoid casts in hot loops, and never silently widen to `f64`.
3. **Efficient data structures.** Use `Vec::with_capacity` when the size is known, stack values rather than `Box`, `&str` literals instead of `String::from` when nothing needs ownership. Consider a faster hasher for `HashMap` (e.g. `rustc-hash`/FxHash). That is an external crate, so it needs user approval.
4. **Release build profile (step 7):** `-C opt-level=3 -C codegen-units=1 -C lto=fat -C panic=abort`, plus an opt-in `--native` flag for `-C target-cpu=native`.
5. **Check optimization effects.** Inspect optimized IR to see when entry assertions let LLVM eliminate bounds checks. The loop example below provides a baseline.
6. **Measure continuously.**
   - [ ] `bench/` folder with representative programs (numeric loop, string building, `Map` word count, struct-heavy simulation, later an HTTP handler), each written in rust-ts **and** in hand-written Rust.
   - [ ] `npm run bench`: compile both with the release profile, run N times, and report the ratio. Fail if the rust-ts version is more than 5% slower.
   - [ ] Re-run the benchmark at the end of every step, and track results in `bench/RESULTS.md`.
   - [ ] Optional: compare against Rattle on Linux/WSL (Rattle is x86-64 Linux only).
- [ ] Codegen review checklist for every new feature: no unneeded `clone()`, no needless allocation, no `as` casts in loops, no `Box`/`dyn` when static dispatch works.

## Language features for v0.1

- [x] Optional fields support `??` with lazy fallback evaluation. Arithmetic tests cover precedence, parentheses, integer totals and fractional discounts. See `examples/arithmetic.ts`.
- [x] Loops: `while`, `for (;;)`, `for...of`, `break` and `continue`. Simple increasing counters with stable bounds use Rust ranges. Other loops recheck the condition and run the update on `continue`.
- [x] Indexed reads and writes, postfix `++` and `--` as statements. See `examples/loops.ts`. Index-only counters over vector lengths use native Rust indices. An optimized IR inspection of the example with inlining disabled for `double_values` showed a vectorized loop without a bounds panic path.
- [x] Array `map`, `filter`, `includes` with optional start index and `join` with optional separator. See `examples/arrays.ts`. Named callbacks and conservative fusion landed in step 19. Early callback returns, `.try()` in callbacks and filtering borrowed trait objects remain unsupported.
- [x] Object literals with a contextual field interface become Rust struct literals. Supports nested objects, shorthand fields, optional fields, quoted keys and field diagnostics. Object spread and anonymous structural inference are deferred. See `examples/objects.ts`.
- [x] Template literals support multiline text, escaping and nested interpolation. Stored strings use `format!` and console calls format directly. See `examples/templates.ts`.
- [x] `enum` → Rust `enum` and `switch` → `match` (step 13). See `examples/enums.ts`.
- [x] Ternaries, `throw new Error(msg)` and optional/default parameters (step 20).
- [x] Generics on functions and classes (`<T extends X>` → `<T: X>`) (step 21).
- [x] Multi-file programs with relative named imports (step 24).

## Node.js compatibility roadmap

The goal is to compile supported Node.js applications into native executables that run without Node.js. The compiler itself still uses Node.js. Keep the existing single-file workflow available throughout. Versions and commands below are proposals.

### v0.2 — Project builds and async functions

- [x] Resolve TypeScript package entries with `oxc-resolver` (scoped packages, self-references, exports, subpaths, main and index). Run top-level expression statements once per process in dependency order, including side-effect imports. Type-only edges never trigger startup. See [packages/main.ts](examples/packages/main.ts). Package-level mutable state, cyclic imports, JavaScript and built-ins remain unsupported.
- [x] Keep Oxc semantic diagnostics and package resolution. Use lexical scopes and per-module symbol tables for direct function calls. Imported aliases retain the original declaration name and canonical file path. Resolve local callbacks before imported functions and prelude operations.
- [x] Expose direct call bindings through `--typed-ast` and `compileProject(...).program`. Include specialized parameter and return types and parameter passing modes. Native tests cover `readFile`, callbacks, aliases shadowing built-ins and Rust naming collisions.
- [ ] Extend semantic annotations to method calls and built-ins when adding Node.js API bindings.
- [x] Generate a standalone project with `rust-ts cargo app.ts [-o directory]`. The current synchronous subset has no external Rust dependencies. Preserve local manifest settings and protect edited sources. Verify offline Cargo execution and tests.
- [x] Lower named async functions with explicit `Promise<T>` returns and directly awaited calls to Rust futures. An async main uses Tokio with the `rt` feature. Both `build` and `run` use Cargo for this profile.
- [x] Compile [the two-module example](examples/async/main.ts) and test both success and error paths using `Result`. Validate debug, release and standalone Cargo execution.

### v0.3 — First Node.js command-line application

- [x] Support `process.argv` and named imports of seven host path operations from `node:path`. Compare [paths.ts](examples/cli/paths.ts) under Node.js and as a native executable with an empty PATH. Cover aliases, shadowing, empty arguments, spaces, Unicode and Windows UNC paths.
- [x] Implement UTF-8 reads through `node:fs/promises` and typed JSON via Serde. The README describes accepted encodings, local interfaces and exit behavior.
- [x] Run [words.ts](examples/cli/words.ts) through the Node launcher and as a native binary. Compare stdout, stderr and status for valid input, a missing file, malformed JSON and invalid UTF-8. The native binary also checks field types.
- [x] Run the native CLI with an empty PATH. Node remains installed on the test host.
- [x] Lower `Buffer` to `Vec<u8>` and preserve raw bytes for the one-argument `readFile` overload. Compare [bytes.ts](examples/cli/bytes.ts) with Node on an empty file and all 256 byte values. Cover independent copies, UTF-8 and hexadecimal conversions.
- [x] Implement a first `fetch` subset: `await fetch(url)` (GET) with `status`, `ok`, `url`, `await response.text()` and typed `await response.json()` (Serde, same rules as `JSON.parse`). `tests/fetch.test.ts` checks a successful response and an HTTP error against Node, a JSON body, malformed and mismatched JSON, and a refused connection in separate tests. See [fetch.ts](examples/cli/fetch.ts) and [release.ts](examples/cli/release.ts). Request options, headers and streaming remain unsupported.

### v0.4 — HTTP and Express routes

- [x] Add an Axum backend for real Express sources (`import express from "express"`, `cors`, `morgan`). The application lives at the top level or in `main`: `app.use`, `app.get/post/put/patch/delete` with fixed paths and `:params`, then a final `app.listen`. Handlers become `async fn` Axum handlers with `res.status`, `res.send` and `res.json` (`json!` for literals, `Serialize` for interfaces, `JSON.stringify` number format). Middleware: `express.json()` with typed `const x: T = req.body` (Serde), `cors()` and `morgan("dev" | "tiny")`. Top-level variables used by handlers become `static LazyLock<Mutex<…>>`. `const x = arr.find(...); if (!x) { return ...; }` now lowers to `let Some(x) = ... else { ... };` everywhere.
- [x] Compare the Node.js and native responses: `tests/express.test.ts` runs [server.ts](examples/http/server.ts), [users.ts](examples/http/users.ts) and an inventory fixture under both, and checks status, headers, body and morgan lines (`GET /hello`, unknown routes, other methods, OPTIONS, HEAD, JSON errors, CORS preflight). Unsupported middleware, routes and `req`/`res` uses are diagnosed at their source location. Known differences: case-sensitive and strict-slash routing, typed `req.body` (400 on mismatch), production error pages, no `ETag`, no `content-length` on 204, IPv4 listener.

### v0.5 — Databases and WebSockets

- [x] Compile the real `pg` package (`import pg from "pg"`) to SQLx PostgreSQL: lazy `new pg.Pool({ connectionString })`, `await pool.query(sql, [params])` (prepared, `$n` count checked; raw multi-statement SQL without parameters), `pool.connect()` / `client.query("BEGIN" | "COMMIT" | "ROLLBACK")` / `client.release()`, `pool.end()`, `result.rowCount` (refused where pg reports `null`) and `result.rows as T[]` decoded by column name (`sqlx::FromRow`, checked at run time). `tests/postgres.test.ts` runs [users.ts](examples/db/users.ts) (commit and rollback) and [books.ts](examples/db/books.ts) under Node.js and natively against PostgreSQL 16 in Docker, and checks a column type mismatch. Supported operations are documented in the README. Not yet: `query<T>()`, `pg.Client`, pool events (try/catch and async handlers are done below). ORM adapters wait for these.
- [x] Runtime helpers live in separate modules (decided 2026-12-22): `rust_ts/collections.rs`, `fetch.rs`, `express.rs` and `postgres.rs` are written next to the generated program (`src/rust_ts/` in Cargo projects, digest-protected like `main.rs`), only for the features used. The program declares them inline (`mod rust_ts { pub mod express; }`, no `mod.rs`, so programs of one folder share `rust_ts/`) and imports the names it uses. `compile()` returns one file with the modules inline. Covered by `tests/runtimeModules.test.ts`.
- [x] Async Express handlers (decided 2026-12-22): `app.get(path, async (req, res) => { ... })` awaits pg, fetch and async functions. Shared variables follow Node semantics: unmodified ones become lock-free `static LazyLock<T>` (a `const` pool may also serve `main`); modified ones used by a handler with awaits become a `tokio::sync::Mutex` (its guard is `Send`; rustc ignores `drop()` for `Send` checks), unlocked before each await and locked again, all variables of a segment together in declaration order. Awaits inside statements, loop heads or conditions that use shared state are diagnosed. Errors stop the server like Express 4 unhandled rejections. Async arrows elsewhere are refused by the parser. [api.ts](examples/db/api.ts) is compared with Node in `tests/postgres.test.ts` (CRUD, 404/400, 20 concurrent requests, crash on SQL error). Also fixed: handlers using shared variables in another order than declared read the wrong parameter.
- [x] try/catch/finally (decided 2026-12-22: Result + `?`): a function returns `Result<T, RustTsError>` only when its errors can reach a try (found by the ownership pass); a try block is a labeled block left with `break 'try_N`. Catchable: `throw new Error/TypeError/RangeError/SyntaxError`, `throw e`, JSON.parse and `response.json()` (V8 messages, checked again only after Serde refused the text), readFile (Node `ENOENT` message), fetch (`TypeError: fetch failed`) and pg queries (`DatabaseError` message). `return` inside a try with finally runs the finally block first. Uncaught errors behave as before. The liveness analysis keeps what a catch or finally block uses alive at every point that can jump to it. `tests/errors.test.ts` compares [config.ts](examples/cli/config.ts) and 40 malformed JSON inputs with Node; `/safe` in [api.ts](examples/db/api.ts) catches an SQL error in an async handler.
- [x] WebSockets (decided 2026-12-22: the `ws` package attached to the Express server; echo and text, close and errors, broadcast, binary): `const server = app.listen(...)`, `new WebSocketServer({ server, path? })` and a final `wss.on("connection", (ws) => { ... })`. Each connection runs `async fn ws_connection(ws: WsClient, mut events: WsEvents)`: the handler's statements, then `while let Some(event) = events.next().await { match event { ... } }` with one arm per `ws.on("message" | "close" | "error")` listener; `return;` in a listener is `continue` (`continue 'events` from a loop or a try). `ws.send` (text, Buffer, `{ binary }`), `ws.close(code?, reason?)`, `readyState` and `WebSocket.OPEN...`, `wss.clients` (`forEach`, `for...of`, `size`, also in routes and functions) and `client !== ws`. Shared variables used by the connection handler are Tokio Mutexes, locked by the handler and by each listener until it ends. Runtime `rust_ts/ws.rs`: ws's handshake checks and 400/405 replies before Express, first requested subprotocol, a writing task per connection (sends never wait, the socket closes when the connection ends even if the program keeps a `WsClient`), the registry of `wss.clients` (updated before the close listener, as in ws), ws close codes (1005, 1006) and error messages for refused frames (close frame 1007/1002/1009, then `error`, then `close` 1006), and a process exit without error listener. `tests/ws.test.ts` compares [chat.ts](examples/http/chat.ts), a rooms server and an unhandled error with Node.js. Also fixed: `express_route` warned in an application without routes.
- [ ] WebSockets follow-up: async listeners (await inside events), `ws.once`, ping/pong, the upgrade request `(ws, req)`, `noServer` and other server options, WebSocket clients, fragmented and compressed messages. `splice` on arrays (used to remove a connection) is not supported by rust-ts yet.

### v0.6 — Project migration

- [ ] Design `rust-ts migrate ./my-node-project` to inspect the entry point and dependencies, report unsupported features with file locations and generate a separate Rust project while preserving the source tree.
- [ ] Design `rust-ts build ./my-node-project --node` for direct native builds of compatible projects. Test both workflows with the CLI and HTTP fixtures.
- [ ] Report unsupported npm packages, dynamic module loading, `eval` and prototype mutations explicitly. Stop the build when the compiler cannot preserve required behavior.

### v1.0 — Stable compatibility target

- [ ] Publish a compatibility matrix for TypeScript features, Node.js APIs, package versions and platforms. Document differences in number semantics, object identity and async execution order.
- [ ] Run the Node.js and native fixtures in CI on each supported platform. Include negative tests for unsupported programs and keep the existing rust-ts test suite passing.

## rust-ts 2.0 — Faster native compilation

**Deferred by request on 2026-12-23.** Keep the current roadmap and CLI defaults unchanged. Start this project separately when scheduled. Step 14 remains deferred.

**Goal.** Make the time from saving a TypeScript edit to receiving a correct native executable shorter than the equivalent Rust development build. Measure clean builds, rebuilds after real edits and unchanged builds separately. Keep release execution time within 5% of idiomatic hand-written Rust. These are targets to validate.

### Proposed compiler architecture

```text
TypeScript files and package graph
              |
Native Rust CLI or optional resident compiler
              |
Oxc Rust parser and lexical binding resolution
              |
Typed rust-ts intermediate representation (IR)
Types, ownership, effects, dependencies and TypeScript source spans
              |
Incremental analysis and scheduling by dependency
              |
Rust emission in memory or reusable Cargo compilation units
              |
rustc type checking, borrow checking and MIR
              |
       +------+-------------------+
       |                          |
Development                      Release
Cranelift trial or LLVM opt 0     rustc + LLVM, optimized
       |                          |
       +-------- linker ----------+
                    |
Native binary plus reusable build artifacts
```

Both paths keep rustc's safety checks. Evaluate Cranelift as a rustc codegen backend on supported toolchains. A direct IR-to-Cranelift translator would bypass those checks and needs a separate safety design. Keep the existing Rust emitter as the reference for differential tests. A rustc fork is a later research option only if profiling demonstrates a bottleneck that public interfaces cannot address.

### Implementation order

1. [ ] **Establish a baseline before rewriting.** Extend `scripts/measure-build.mjs` to time startup, parsing, resolution, type and ownership analysis, Rust emission, dependency builds, code generation and linking. Record total wall time independently so overlapping phases are not double-counted.
2. [ ] **Reuse work in the current compiler.** Keep stable Cargo project paths, lockfiles and incremental artifacts per project, target and profile. Stop touching unchanged generated files. Extend executable verification to Cargo builds. Reuse compiled runtime crates for helpers such as ordered collections, Tokio, Serde and HTTP. Measure the cost of generic instantiation and linking that remains.
3. [ ] **Track dependencies precisely.** Fingerprint source content, exported signatures, inferred passing modes, generic bodies, runtime features, manifests, lockfiles, compiler versions, target, flags and relevant environment settings. Recheck affected dependents when public facts change. Test edits, deletes, renames, corrupt entries, concurrent builds and failed compilation. Publish artifacts atomically and never run stale output.
4. [ ] **Add fast feedback.** Provide `rust-ts check` without linking and `rust-ts watch` with a resident process per workspace. Retain parsed modules and analysis results, coalesce rapid edits, discard superseded results and recover after errors. Schedule independent work in parallel with bounded workers. Compare memory use and startup cost against one-shot commands.
5. [ ] **Prototype the native Rust frontend.** Port one vertical slice at a time using Oxc's Rust crates. Start with `hello.ts`, then arithmetic, functions, imports, ownership, generics and async. Preserve TypeScript diagnostics and the inspectable Rust output. Demonstrate `rust-ts build hello.ts` without Node.js or a user-visible intermediate `.rs` by feeding generated Rust to rustc through stdin. Measure the effect of this choice on incremental reuse.
6. [ ] **Compare development backends.** Run identical programs through LLVM at opt-level 0 and an optional Cranelift backend. Validate targets, dependency compatibility, diagnostics, debug assertions, overflow checks and test behavior. Fall back to the normal rustc backend where needed. Keep LLVM for release and measure LTO separately.
7. [ ] **Decide on rollout.** Retain `run --dev`, `build --dev`, release defaults and `--native` during experiments. Evaluate a development-first `run` and explicit `build --release` only after measuring benefits and documenting changes to contract and overflow behavior.

### Benchmarks and acceptance criteria

Use paired rust-ts and hand-written Rust fixtures for a small CLI, a multi-module program, JSON file processing and an HTTP service. Also time rustc or Cargo on the generated Rust alone to isolate frontend overhead. Use the same machine, toolchain, dependency versions, parallelism, target, safety checks and comparable optimization settings. Keep downloads outside timed runs.

| Scenario | Rust baseline | Proposed target for small programs |
| --- | --- | --- |
| Warm verification after an edit | `cargo check` | Under 50 ms |
| Unchanged build, verified executable | Warm `cargo build` | Under 50 ms |
| One function body edited | Incremental `cargo build` | Under 200 ms |
| Application rebuilt with dependencies cached | `cargo build` with the same cache state | Under 500 ms |
| Fully clean build and public API change | Equivalent clean or invalidated Rust build | Report each ratio separately |
| Release execution | Hand-written Rust with matching release flags | At most 1.05× Rust execution time |

- [ ] For each scenario, record at least 20 paired runs, median, p95, peak memory, cache state, compiler versions and fixture revision in `bench/RESULTS.md`. Report resident and one-shot timings separately. Exclude application execution from build timing.
- [ ] Compare stdout, stderr, exit status and diagnostics. Check edited outputs against a clean rebuild, including an intentionally broken edit followed by a fix.
- [ ] Claim a compilation win only for measured scenarios where the rust-ts median is below the matching Rust median and the improvement repeats across runs. Report regressions and absolute target misses. An unchanged cache hit cannot establish faster compilation after an edit.

## Other work deferred to v0.2+

- Advanced generics, `where` clauses, lifetimes (only if they can stay invisible in the source).
- Frontend / WASM target.
- VS Code extension: show rust-ts compile errors inline (the TS editor errors are already solved by the prelude).

## Housekeeping

- [ ] `npm install` reports audit warnings coming from vitest 2.x dev dependencies → upgrade to vitest 3 (pending user OK).
- [ ] Expand the README setup instructions with a standalone project example that resolves `prelude/rust-ts.d.ts` outside this repository. Consider `rust-ts init`.
- [ ] The root `index.ts` is an empty leftover from before the project structure. Decide whether to remove it.
