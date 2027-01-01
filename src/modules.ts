// Resolve imports once and keep a distinct symbol table per source file.
import { liftServerArrows } from "./codegen/topLevelArrows.js";
import { addErrorFields } from "./codegen/errorFields.js";
import { isBuiltin } from "node:module";
import { ResolverFactory } from "oxc-resolver";
import { bindPath } from "./codegen/nodePath.js";
import { EXPRESS_APP, collectNames, lowerExpress, type ExpressApp, type ExpressImports } from "./codegen/express.js";
import type { ModuleReader } from "./codegen/expressModules.js";
import { bindRequestTypes } from "./codegen/expressImports.js";
import { lowerPg, lowerPgDateParser } from "./codegen/postgres.js";
import { DOTENV_AT_START, isDotenvImport, lowerDotenv } from "./codegen/dotenv.js";
import { lowerHandlebars } from "./codegen/handlebars.js";
import { lowerCsv } from "./codegen/csv.js";
import { lowerExcel } from "./codegen/excel.js";
import { PUPPETEER_PACKAGES, lowerPuppeteer } from "./codegen/puppeteer.js";
import { lowerWord } from "./codegen/word.js";
import { bindConstant, declaresConstants, markLibrary, shareForJson } from "./codegen/moduleConstants.js";
import { STRING } from "./codegen/types.js";
import { authPackages, lowerAuth } from "./codegen/auth.js";
import { lowerOs } from "./codegen/nodeBuiltins.js";
import { lowerFiles } from "./codegen/files.js";
import { importRust } from "./codegen/rustImports.js";
import { bindTwin, readTwin, twinSignatures, type RustTwin } from "./rustTwins.js";
import { captureFunction, lowerAsyncStores, lowerStoreCalls } from "./codegen/asyncLocal.js";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { ImportDecl, Program, Reexport } from "./ast.js";
import { originImport, reexportOrigin } from "./reexports.js";
import { applyComments } from "./codegen/comments.js";
import { Ctx, fail, rustName } from "./codegen/context.js";
import { generate, prepare } from "./codegen/stmt.js";
import { linkErrors } from "./codegen/methodErrors.js";
import { usesTimers } from "./codegen/timers.js";
import { inferExportedBorrows } from "./codegen/borrows.js";
import { shareInterfaces } from "./codegen/sharedInterfaces.js";
import { discoverExportedImplReturns, importReturnedInterfaces } from "./codegen/exportedImpl.js";
import { nameClosedTraits, writeClosedTraits } from "./codegen/closedTraits.js";
import { reconcileTraits } from "./codegen/traitModules.js";
import { linkMethods } from "./codegen/lentReturns.js";
import { checkUrlImport } from "./codegen/urls.js";
import { CompileError } from "./diagnostics.js";
import { evaluatePattern, linkPatterns } from "./patternConstants.js";
import type { Literal, LetDecl } from "./ast.js";
import { parse } from "./parser.js";

/** The names of the Express packages whose own name is not an identifier. */
const LOCAL_NAMES: Record<string, string> = { "express-rate-limit": "rateLimit", "cookie-parser": "cookieParser" };

interface Unit {
  path: string;
  source: string;
  program: Program;
  name: string;
  ctx: Ctx;
  deps: Unit[];
  patternImports?: Map<string, { unit: Unit; decl: LetDecl }>;
  patternValues?: Map<LetDecl, Literal>;
  runtimeDeps?: Unit[];
  /** Its Rust is written by hand, in the .rs file beside it (rustTwins.ts). */
  twin?: RustTwin;
  /** The modules it re-exports names of (reexports.ts). */
  reexported?: { reexport: Reexport; module: Unit }[];
}

function atSource<T>(unit: Unit, action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof CompileError) error.location ??= { file: unit.path, source: unit.source };
    throw error;
  }
}

// Follow the already validated import graph, including aliases and re-exports.
// A dependency's initializer reads its own module scope, never the caller's.
function importedPattern(unit: Unit, name: string, pos: number): Literal {
  const binding = unit.patternImports?.get(name);
  if (!binding) return fail("a pattern requires an imported constant: " + name, pos);
  return { ...constantValue(binding.unit, binding.decl), pos };
}

function constantValue(unit: Unit, decl: LetDecl): Literal {
  const values = unit.patternValues ??= new Map();
  const cached = values.get(decl);
  if (cached) return cached;
  return atSource(unit, () => {
    if (decl.mutable || !decl.init) return fail("a pattern requires an initialized const", decl.pos);
    const result = evaluatePattern(decl.init, (name, pos) => {
      const local = unit.program.body.find(s => s.kind === "LetDecl" && s.name === name);
      if (local?.kind !== "LetDecl") return importedPattern(unit, name, pos);
      if (local.pos >= decl.pos) return fail("a pattern constant requires a preceding const", pos);
      return constantValue(unit, local);
    });
    decl.patternConstant = true;
    values.set(decl, result);
    return result;
  });
}

function resolveImport(file: string, imp: ImportDecl, resolver: ResolverFactory): string {
  const spec = imp.source;
  if (isBuiltin(spec) || spec.startsWith("node:"))
    fail("Node.js built-ins are not supported yet: " + spec, imp.pos);
  if (/[\0\r\n\\?#:]/.test(spec)) fail("invalid module path: " + spec, imp.pos);
  if (!/^\.\.?\//.test(spec)) {
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*(?:\/[^/]+)*$/.test(spec) ||
        spec.split("/").some(part => part === "." || part === ".."))
      fail("invalid package path: " + spec, imp.pos);
    const result = resolver.sync(dirname(file), spec);
    if (!result.path) fail("cannot resolve package " + spec, imp.pos, result.error);
    if (!result.path.endsWith(".ts") || result.path.endsWith(".d.ts"))
      fail("package " + spec + " must expose a TypeScript source file", imp.pos,
        "use a .ts entry in package.json exports or main; JavaScript and declarations cannot be compiled");
    return realpathSync(result.path);
  }
  const base = resolve(dirname(file), spec);
  const candidates = base.endsWith(".ts") ? [base] : base.endsWith(".js") ? [base.slice(0, -3) + ".ts"]
    : [base + ".ts", join(base, "index.ts")];
  for (const candidate of candidates) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return realpathSync(candidate);
  }
  return fail("cannot find module " + spec, imp.pos, "looked for " + candidates.join(" and "));
}

/** Binds the imports of a module; returns the modules that declare the names it re-exports. */
function bindImports(unit: Unit, dep: Unit, imp: ImportDecl, reserved: Set<string>, http: boolean): Unit[] {
  const ctx = unit.ctx;
  const origins: Unit[] = [];
  const lines: string[] = [];
  applyComments(lines, imp.comments);
  for (const b of imp.bindings) {
    if (ctx.namespaces.has(b.local) || ctx.fns.has(b.local) || ctx.types.has(b.local) || ctx.asyncStores.has(b.local))
      fail("duplicate import " + b.local, b.pos);
    const store = dep.ctx.asyncStores.get(b.name);
    if (store?.exported) {
      if (b.typeOnly) fail("import AsyncLocalStorage instances as values", b.pos);
      ctx.asyncStores.set(b.local, { type: store.type, key: `crate::${dep.name}::${store.key}`, imported: true });
      continue;
    }
    if (dep.program.namespaces?.some(ns => ns.exported && ns.name === b.name)) {
      if (b.typeOnly) fail("a namespace cannot be imported as a type", b.pos);
      ctx.namespaces.set(b.local, { ...dep.ctx.namespaces.get(b.name)!, source: dep.path });
      continue;
    }
    // export { f } from "./a": the name is imported from the module that declares it.
    const origin = reexportOrigin(dep, b.name);
    if (origin) {
      origins.push(origin.module, ...bindImports(unit, origin.module, originImport(imp, b, origin.name), reserved, http));
      continue;
    }
    const decl = dep.program.body.find(s => "exported" in s && s.exported && s.name === b.name);
    if (!decl && b.name === "default") fail(`${imp.source} has no default export`, b.pos, "export default router; or export default new UsersController();");
    if (!decl) fail(`${imp.source} does not export ${b.name}`, b.pos, "add export to its declaration");
    // Routers and controllers given to the application are resolved by express.ts.
    if (decl.kind === "LetDecl") {
      bindConstant(ctx, dep, b, http);
      (unit.patternImports ??= new Map()).set(b.local, { unit: dep, decl });
      continue;
    }
    let name = b.name;
    let local = b.local;
    if (decl.kind === "FnDecl") {
      if (b.typeOnly) fail("a function cannot be imported as a type", b.pos);
      ctx.fns.set(local, dep.ctx.fns.get(name)!);
      ctx.received?.sigs.push({ sig: dep.ctx.fns.get(name)!, from: dep.ctx });
      name = rustName(name);
      local = rustName(local);
      while (reserved.has(local)) local += "_";
      reserved.add(local);
      ctx.importedFns.set(b.local, { name: b.name, source: dep.path, rust: local, module: true });
    } else {
      if (local !== name && b.via) fail(`${b.via} is a type, and this module uses the name ${name} too`, b.pos, "rename one of them");
      if (local !== name) fail("type aliases in imports are not supported", b.pos, "import " + name + " under its original name");
      ctx.types.set(local, dep.ctx.types.get(name)!);
      // Config.MAX: the constants of its static fields come with the class (codegen/staticFields.ts).
      if (!b.typeOnly && dep.ctx.statics.has(name)) ctx.staticImports.set(local, (constant, as) => bindConstant(ctx, dep, { ...b, name: constant, local: as }, http));
      if (http) shareForJson(dep.ctx.types.get(name));
      ctx.received?.types.push({ info: dep.ctx.types.get(name)!, from: dep.ctx });
      ctx.importedTypes.add(local);
      if (b.typeOnly) ctx.typeOnly.add(local);
      // interface HttpError extends Error: no Rust type of its own (codegen/errorFields.ts).
      if (decl.kind === "InterfaceDecl" && decl.error) {
        addErrorFields(ctx.types.get(local)!, b.pos, ctx);
        continue;
      }
    }
    lines.push(`use crate::${dep.name}::${name}${name === local ? "" : " as " + local};`);
  }
  if (lines.length) ctx.uses.add(lines.join("\n"));
  return origins;
}

/** A module written in its own file (folders.ts): its source file and its Rust code. */
export interface ModuleFile {
  source: string;
  name: string;
  code: string;
}

/** The runtime types that the generators name (asyncStreams.ts, sentValues.ts). */
const STREAMS = ["RustTsGenerator", "RustTsStream", "RustTsExchange", "RustTsAsyncExchange", "RustTsSent", "RustTsSteppable"];

/**
 * `modulePath` puts each imported module in its own file, at the path it returns relative
 * to the entry (`#[path = "http/users.rs"] mod users;`); without it, the modules are inline.
 * `sharedModules`: other programs compile the same modules, whose Rust cannot depend on this one
 * (the enums of closedTraits.ts have a module of their own, exported results are not hidden types).
 * `sendsFutures`: one of them is a server or has timers; `keepsLocal`: one keeps functions on their thread.
 */
export function compileModules(source: string, file: string, program: Program, entryTestsOnly = false,
  modulePath?: (source: string) => string, sharedModules = false, sendsFutures = false, keepsLocal = false) {
  const moduleFiles: ModuleFile[] = [];
  // Scope Oxc's filesystem cache to one compilation so edits to manifests are visible.
  const resolver = new ResolverFactory({
    conditionNames: ["node", "import"], mainFields: ["main"], extensions: [".ts"],
  });
  let testCount = 0;
  let dotenvAtStart = false;
  const units = new Map<string, Unit>();
  const emission: Unit[] = [];
  const active = new Set<string>();
  const names = new Set<string>();
  const closedTraits: Ctx["closedTraits"] = new Map();
  const getters: Ctx["getters"] = new Map();
  const setters: Ctx["setters"] = new Map();
  const statics: Ctx["statics"] = new Map();
  const closing: Ctx["closing"] = { used: false };
  const ordered = new Set<string>();
  // Modules parsed once: the Express lowering reads the routers and controllers of the
  // imported modules before they are visited.
  const parsed = new Map<string, { program: Program; source: string }>();
  const reader: ModuleReader = {
    resolve: (from, imp) => resolveImport(from, imp, resolver),
    read(path) {
      let known = parsed.get(path);
      if (!known) {
        const text = readFileSync(path, "utf8");
        try {
          known = { program: parse(text, path, true), source: text };
          // The handlers can share a template: its type is known once the package is lowered.
          for (const imp of known.program.imports ?? []) if (imp.source === "handlebars") lowerHandlebars(known.program, imp);
        } catch (error) {
          if (error instanceof CompileError) error.location ??= { file: path, source: text };
          throw error;
        }
        parsed.set(path, known);
      }
      return known;
    },
  };
  /** The Express application of the entry file. */
  let application: ExpressApp | undefined;

  function moduleName(path: string): string {
    const stem = basename(path, ".ts").replace(/[^A-Za-z0-9_]/g, "_");
    const base = rustName(/^[A-Za-z]/.test(stem) ? stem : "module_" + stem);
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + "_" + i;
    names.add(name);
    return name;
  }

  function visit(path: string, text: string, entry?: Program): Unit {
    const unit: Unit = { path, source: text, program: entry ?? { kind: "Program", body: [] },
      name: "", ctx: new Ctx(), deps: [] };
    unit.ctx.closedTraits = closedTraits;
    unit.ctx.getters = getters;
    unit.ctx.setters = setters;
    unit.ctx.statics = statics;
    unit.ctx.received = { sigs: [], types: [],
      homeOf: (name, info) => [...units.values()].find(u => u.name && u.ctx.types.get(name) === info && u.program.body.some(s => "name" in s && s.name === name && s.kind !== "FnDecl" && s.kind !== "LetDecl")),
      ...(application && { json: shareForJson }) };
    unit.ctx.closing = closing;
    active.add(path);
    atSource(unit, () => {
      if (!entry) {
        // A module with a Rust twin: rust-ts reads its signatures only (rustTwins.ts).
        unit.twin = readTwin(path);
        unit.program = unit.twin ? parse(twinSignatures(text, path), path) : parsed.get(path)?.program ?? parse(text, path, true);
        if (unit.twin) unit.ctx.closedTraits = undefined;
        // Directory discovery runs each source as an entry point exactly once.
        if (entryTestsOnly) unit.program.body = unit.program.body.filter(s => s.kind !== "FnDecl" || !s.testName);
        const routes = unit.program.imports?.find(i => i.source === "express" && i.bindings.some(b => !b.typeOnly));
        if (routes && !application?.files?.has(path))
          fail("this module declares Express routes, but the application does not use them", routes.pos,
            'export default router; then app.use("/api", routes) in the entry file');
        for (const stmt of unit.program.body) {
          // Its constants are statics, created when the module is evaluated (moduleConstants.ts).
          if (stmt.kind === "LetDecl" && !stmt.pattern) continue;
          if ((!("exported" in stmt) || stmt.kind === "LetDecl") && stmt.kind !== "ExprStmt")
            fail("an imported module can only contain declarations and expression statements", stmt.pos,
              "move local variables and control flow into a function");
          if (stmt.kind === "FnDecl" && stmt.name === "main")
            fail("only the entry file can declare main", stmt.pos);
        }
      }
      if (entry && unit.program.imports?.some(imp => imp.source === "express")) liftServerArrows(unit.program);
      const reserved = new Set(unit.program.body.flatMap(s => s.kind === "FnDecl" ? [rustName(s.name)] : []));
      reserved.add("main");
      let express: ExpressImports | undefined;
      // The packages that the compiler maps first (they initialize nothing), then the
      // Express application, then the other imports in their order: the application can
      // take routers and handlers from the local modules before they are visited.
      const builtin = new Set([...authPackages, "@socket.io/postgres-adapter", "socket.io", "node:async_hooks", "async_hooks", "node:buffer", "buffer", "node:fs/promises", "fs/promises", "pg", "express", "cors", "morgan", "helmet", "cookie-parser", "express-rate-limit", "multer", "ws", "node:path", "path", "dotenv", "dotenv/config"]);
      builtin.add("handlebars");
      builtin.add("papaparse");
      builtin.add("exceljs");
      for (const name of PUPPETEER_PACKAGES) builtin.add(name);
      builtin.add("docx");
      builtin.add("os");
      builtin.add("node:os");
      builtin.add("url");
      builtin.add("node:url");
      builtin.add("fs");
      builtin.add("node:fs");
      const isLocal = (imp: ImportDecl) => !builtin.has(imp.source) && !imp.source.startsWith("rust:");
      const imports = unit.program.imports ?? [];
      let lowered = false;
      const lowerApplication = () => {
        lowered = true;
        const augmentation = unit.program.body.find(s => s.kind === "InterfaceDecl" && s.expressRequest);
        if (entry && !express?.express && augmentation)
          fail("the Request augmentation needs an Express application", augmentation.pos, 'import express from "express";');
        if (!express) return;
        if (express.socketAdapter && !express.socketIO) fail("the PostgreSQL adapter requires Socket.IO", express.pos);
        if (express.socketIO && (!express.express || express.ws))
          fail("attach Socket.IO to an Express server without a separate ws server", express.pos);
        if (!express.express) fail(express.ws ? 'a WebSocketServer is attached to an Express server: import express from "express";'
          : express.multer && !express.rateLimit && !express.helmet && !express.cors && !express.morgan
            ? 'multer needs an Express application: import express from "express";'
          : express.rateLimit && !express.helmet && !express.cors && !express.morgan
            ? 'express-rate-limit needs an Express application: import express from "express";'
          : express.helmet && !express.cors && !express.morgan ? 'helmet needs an Express application: import express from "express";'
          : express.cookieParser && !express.cors && !express.morgan ? 'cookie-parser needs an Express application: import express from "express";'
          : 'cors and morgan need an Express application: import express from "express";', express.pos);
        lowerExpress(unit.program, express, unit.ctx, reader, path);
        application = unit.ctx.express;
        unit.ctx.features.add("http");
        if (unit.ctx.express?.ws) unit.ctx.features.add("ws");
      };
      // The local imports are read after the lowering, which can add some (expressImports.ts).
      function* importOrder(): Generator<ImportDecl> {
        yield* imports.filter(i => !isLocal(i));
        if (!lowered) lowerApplication();
        yield* imports.filter(isLocal);
      }
      for (const imp of importOrder()) {
        if (imp.source.startsWith("rust:")) {
          importRust(imp, unit.ctx);
          continue;
        }
        if (imp.source === "node:async_hooks" || imp.source === "async_hooks") {
          lowerAsyncStores(unit.program, imp, unit.ctx);
          continue;
        }
        if (imp.source === "fs" || imp.source === "node:fs") {
          lowerFiles(unit.program, imp);
          continue;
        }
        if (imp.source === "url" || imp.source === "node:url") {
          checkUrlImport(imp);
          continue;
        }
        if (imp.source === "os" || imp.source === "node:os") {
          lowerOs(unit.program, imp);
          continue;
        }
        if (imp.source === "handlebars") {
          lowerHandlebars(unit.program, imp);
          continue;
        }
        if (imp.source === "papaparse") {
          lowerCsv(unit.program, imp);
          continue;
        }
        if (imp.source === "exceljs") {
          lowerExcel(unit.program, imp, unit.ctx);
          continue;
        }
        if (PUPPETEER_PACKAGES.includes(imp.source)) {
          lowerPuppeteer(unit.program, imp, unit.ctx);
          continue;
        }
        if (imp.source === "docx") {
          lowerWord(unit.program, imp, unit.ctx);
          continue;
        }
        if (authPackages.has(imp.source)) {
          lowerAuth(unit.program, imp);
          continue;
        }
        // import dotenv from "dotenv", import "dotenv/config" (dotenv.ts).
        if (isDotenvImport(imp)) {
          if (lowerDotenv(unit.program, imp)) dotenvAtStart = true;
          continue;
        }
        if (imp.source === "node:buffer" || imp.source === "buffer") {
          for (const b of imp.bindings) {
            if (b.name !== "Buffer" || b.local !== "Buffer")
              fail('use import { Buffer } from "node:buffer"', b.pos);
            if (b.typeOnly) unit.ctx.typeOnly.add("Buffer");
          }
          continue;
        }
        if (imp.source === "node:fs/promises" || imp.source === "fs/promises") {
          for (const b of imp.bindings) {
            if (b.name !== "readFile" || b.typeOnly) fail("only named readFile imports are supported from node:fs/promises", b.pos);
            if (!unit.ctx.unbound(b.local)) fail("duplicate import " + b.local, b.pos);
            unit.ctx.importedFns.set(b.local, { source: "node:fs/promises", name: b.name, rust: "tokio::fs::read" });
            unit.ctx.fns.set(b.local, { async: true, ret: STRING,
              params: ["path", "encoding"].map(name => ({ name, ty: STRING, mode: "ref" })) });
          }
          continue;
        }
        if (imp.source === "pg") {
          for (const b of imp.bindings) {
            if (b.name !== "default" && b.name !== "types")
              fail("only the default export of pg and types are supported", imp.pos, 'import pg, { types } from "pg";');
            if (!unit.ctx.unbound(b.local)) fail("duplicate import " + b.local, b.pos);
            if (!b.typeOnly && lowerPgDateParser(unit.program, b.local, b.name === "types")) unit.ctx.pgDateText = true;
          }
          const pg = imp.bindings.find(b => b.name === "default");
          if (pg) lowerPg(unit.program, pg.local, imp.pos);
          continue;
        }
        if (imp.source === "express" || imp.source === "cors" || imp.source === "morgan" || imp.source === "helmet" || imp.source === "cookie-parser" || imp.source === "express-rate-limit" ||
            imp.source === "multer") {
          // A module of routers or controllers, read by the application of the entry file.
          if (!entry && imp.source === "express" && application?.files?.has(path)) continue;
          if (!entry) fail("an Express application is declared in the entry file", imp.pos,
            "a module can export routers and controllers: export default router;");
          const taken = (local: string) => !unit.ctx.unbound(local) || (!!express &&
            [express.express, express.cors, express.morgan, express.helmet, express.cookieParser, express.rateLimit, express.multer, express.router, ...Object.values(express.types ?? {})].includes(local));
          // import express, { Router, type Request, type Response } from "express";
          const named = imp.source === "express" ? imp.bindings.filter(b => b.name !== "default") : [];
          const defaults = imp.bindings.filter(b => b.name === "default");
          if (defaults.length !== 1 || (imp.source !== "express" && imp.bindings.length !== 1))
            fail(`only the default export of ${imp.source} is supported`, imp.pos, `import ${LOCAL_NAMES[imp.source] ?? imp.source} from "${imp.source}";`);
          const b = defaults[0]!;
          if (taken(b.local)) fail("duplicate import " + b.local, b.pos);
          if (imp.source === "express") {
            if (express?.express) fail("duplicate import of express", imp.pos);
            unit.ctx.importedFns.set(b.local, { source: "express", name: "default", rust: "axum::Router::new" });
            unit.ctx.fns.set(b.local, { params: [], ret: EXPRESS_APP });
          }
          express = { ...express, pos: express?.pos ?? imp.pos, [LOCAL_NAMES[imp.source] ?? imp.source]: b.local } as ExpressImports;
          for (const n of named) {
            if (taken(n.local)) fail("duplicate import " + n.local, n.pos);
            if (n.name === "Router") {
              if (n.typeOnly) fail("import Router as a value: const router = Router();", n.pos);
              express.router = n.local;
            } else if (n.name === "Request" || n.name === "Response" || n.name === "NextFunction") {
              express.types = { ...express.types, [n.name]: n.local };
            } else {
              fail(`${n.name} is not supported yet`, n.pos, 'supported: import express, { Router, type Request, type Response } from "express"');
            }
          }
          continue;
        }
        if (imp.source === "@socket.io/postgres-adapter") {
          const binding = imp.bindings[0];
          if (!entry || express?.socketAdapter || imp.bindings.length !== 1 || binding?.name !== "createAdapter" || binding.typeOnly)
            fail('import { createAdapter } from "@socket.io/postgres-adapter" in the Express entry file', imp.pos);
          express = { ...express, pos: express?.pos ?? imp.pos, socketAdapter: binding.local } as ExpressImports;
          continue;
        }
        if (imp.source === "socket.io") {
          const [binding] = imp.bindings;
          if (!entry || express?.socketIO || imp.bindings.length !== 1 || binding?.name !== "Server" || binding.typeOnly)
            fail('import { Server } from "socket.io" in the Express entry file', imp.pos);
          express = { ...express, pos: express?.pos ?? imp.pos, socketIO: binding.local } as ExpressImports;
          continue;
        }
        if (imp.source === "ws") {
          // import { WebSocketServer, WebSocket } from "ws": a server attached to the Express server.
          if (!entry) fail("a WebSocket server is declared in the entry file", imp.pos);
          if (express?.ws) fail("duplicate import of ws", imp.pos);
          const ws: NonNullable<ExpressImports["ws"]> = { pos: imp.pos };
          for (const b of imp.bindings) {
            if (b.name !== "WebSocketServer" && b.name !== "WebSocket")
              fail(`${b.name} is not supported yet`, b.pos, 'supported: import { WebSocketServer, WebSocket } from "ws"');
            if (!unit.ctx.unbound(b.local)) fail("duplicate import " + b.local, b.pos);
            if (b.name === "WebSocketServer") {
              if (b.typeOnly) fail("import WebSocketServer as a value: new WebSocketServer({ server })", b.pos);
              ws.server = b.local;
            } else ws.socket = b.local;
          }
          express = { ...express, pos: express?.pos ?? imp.pos, ws } as ExpressImports;
          continue;
        }
        if (imp.source === "node:path" || imp.source === "path") {
          bindPath(imp, unit.ctx, reserved);
          continue;
        }
        const target = resolveImport(path, imp, resolver);
        if (active.has(target)) fail("cyclic import: " + [...active, target].map(p => basename(p)).join(" -> "), imp.pos);
        const dep = units.get(target) ?? visit(target, readFileSync(target, "utf8"));
        const origins = bindImports(unit, dep, imp, reserved, !!application);
        unit.deps.push(dep, ...origins);
        if (!imp.bindings.length || imp.bindings.some(b => !b.typeOnly))
          (unit.runtimeDeps ??= []).push(dep, ...origins);
      }
      // export { f } from "./a": the module of the names, visited before its importers.
      for (const reexport of entry ? [] : unit.program.reexports ?? []) {
        const target = resolveImport(path, { kind: "ImportDecl", source: reexport.source, bindings: [], pos: reexport.pos }, resolver);
        if (active.has(target)) fail("cyclic import: " + [...active, target].map(p => basename(p)).join(" -> "), reexport.pos);
        const module = units.get(target) ?? visit(target, readFileSync(target, "utf8"));
        (unit.reexported ??= []).push({ reexport, module });
        // As in Node.js, the module of the names is evaluated before the one that re-exports them.
        if (!reexport.typeOnly) (unit.runtimeDeps ??= []).push(module);
      }
      if (!lowered) lowerApplication();
      // The Express request, global in TypeScript: its types for the modules that use it.
      const request = application?.requestSource;
      if (request && request.path !== path && collectNames(unit.program).has(request.decl.name)) {
        if (active.has(request.path)) fail("cyclic import: the module of the Request augmentation imports a module that uses it", request.decl.pos);
        const home = units.get(request.path) ?? visit(request.path, readFileSync(request.path, "utf8"));
        if (!unit.deps.includes(home)) unit.deps.push(home);
        // The types of its fields come from the module that exports them.
        const homeOf = (name: string) => {
          const u = [...units.values()].find(u => u.name && u.program.body.some(s => "exported" in s && s.exported && "name" in s && s.name === name));
          return u && { name: u.name, types: u.ctx.types };
        };
        bindRequestTypes(request.decl.name, { name: home.name, types: home.ctx.types }, homeOf,
          unit.ctx.types, unit.ctx.importedTypes, unit.ctx.lazyUses);
      }
      // The handlers of a module of the application, in its own Rust module.
      const handlers = application?.modules?.get(path);
      if (!entry && handlers) {
        unit.ctx.express = handlers;
        unit.ctx.features.add("http");
      }
      // The entry file imports the runtime types it names; a module, those it names.
      if (!entry) unit.ctx.lazyUses.set("ExpressIncoming", "use crate::rust_ts::express::ExpressIncoming;");
      for (const ns of unit.program.namespaces ?? []) {
        if (unit.ctx.namespaces.has(ns.name) || unit.ctx.fns.has(ns.name) || unit.ctx.types.has(ns.name) ||
            unit.program.body.some(s => "name" in s && s.name === ns.name))
          fail("duplicate namespace " + ns.name, ns.pos);
        const child: Unit = { path, source: text, program: ns.program, name: moduleName(ns.name),
          ctx: new Ctx(), deps: [] };
        child.ctx.moduleName = child.name;
        child.ctx.closedTraits = closedTraits;
        child.ctx.getters = getters;
        child.ctx.setters = setters;
        child.ctx.statics = statics;
        child.ctx.closing = closing;
        prepare(child.program, child.ctx);
        for (const kind of child.ctx.iterated) ordered.add(kind);
        const functions = new Map<string, import("./codegen/context.js").FnSig>();
        for (const s of child.program.body)
          if (s.kind === "FnDecl" && s.exported) functions.set(s.name, child.ctx.fns.get(s.name)!);
        unit.ctx.namespaces.set(ns.name, { module: child.name, name: ns.name, functions });
        unit.deps.push(child);
        emission.push(child);
      }
      if ([...unit.ctx.asyncStores.values()].some(s => s.imported)) lowerStoreCalls(unit.program, unit.ctx);
      if (!entry && (unit.program.body.length || unit.ctx.asyncStores.size)) unit.name = moduleName(path);
      unit.ctx.moduleName = unit.name;
      testCount += unit.program.body.filter(s => s.kind === "FnDecl" && s.testName).length;
      if (!entry) markLibrary(unit.ctx);
      linkPatterns(unit.program, (name, pos) => importedPattern(unit, name, pos));
      prepare(unit.program, unit.ctx);
      if (unit.twin) bindTwin(unit.program, unit.ctx, unit.twin);
      for (const kind of unit.ctx.iterated) ordered.add(kind);
    });
    active.delete(path);
    units.set(path, unit);
    if (entry || unit.name) emission.push(unit);
    return unit;
  }

  const root = visit(existsSync(file) ? realpathSync(file) : resolve(file), source, program);
  if (application) application.moduleNames = new Map([...units].map(([path, unit]) => [path, unit.name]));
  if (!application && !sharedModules) discoverExportedImplReturns(emission.filter(unit => !unit.twin), root);
  importReturnedInterfaces(emission);
  shareInterfaces(emission.filter(unit => !unit.twin));
  reconcileTraits(emission.filter(unit => !unit.twin));
  linkErrors(emission.filter(unit => !unit.twin), root, sharedModules, atSource);
  if (!application && !sharedModules) {
    const analyzed = emission.filter(unit => !unit.twin);
    linkMethods(analyzed, root);
    inferExportedBorrows(analyzed, root);
  }
  // Traverse value imports independently: a type-only edge must neither run a
  // module nor move it ahead of its first value import.
  const seen = new Set<Unit>();
  // import "dotenv/config" loads the .env file before the modules read their constants.
  const calls: string[] = dotenvAtStart ? [DOTENV_AT_START] : [];
  function initialize(unit: Unit): void {
    if (seen.has(unit)) return;
    seen.add(unit);
    for (const dep of unit.runtimeDeps ?? []) initialize(dep);
    if (unit !== root && (unit.program.body.some(s => s.kind === "ExprStmt") || declaresConstants(unit.ctx))) {
      unit.ctx.initializer = unit.ctx.freshName("rust_ts_init", unit.ctx.types.keys());
      calls.push(`crate::${unit.name}::${unit.ctx.initializer}();`);
    }
  }
  initialize(root);
  if ([...seen].some(unit => unit.ctx.pgDateText))
    for (const unit of emission) unit.ctx.pgDateText = true;
  const startup = calls.length ? root.ctx.freshName("rust_ts_startup", [...names, ...root.ctx.types.keys()]) : undefined;
  if (startup) for (const unit of emission) unit.ctx.startup = startup;
  // A module schedules timers: the main of the entry waits for them (codegen/timers.ts).
  root.ctx.timers = emission.some(unit => usesTimers(unit.program.body));
  // The requests of a server and the timers run on several threads, with the async functions that they call.
  sendsFutures ||= !!application || root.ctx.timers;
  if (sendsFutures) for (const unit of emission) unit.ctx.sendsFutures = true;
  keepsLocal ||= emission.some(unit => unit.ctx.keepsLocal);
  if (keepsLocal) for (const unit of emission) unit.ctx.keepsLocal = true;
  const held = emission.find(unit => unit.ctx.constantFunctions)?.ctx.constantFunctions;
  if (held) for (const unit of emission) unit.ctx.constantFunctions ??= held;
  let timerWork = "work";
  if (root.ctx.timers) for (const unit of emission) {
    if (![...unit.ctx.asyncStores.values()].some(store => !store.imported)) continue;
    unit.ctx.captureTimerStores = true;
    timerWork = (unit === root ? "" : unit.name + "::") + "rust_ts_local_stores(" + timerWork + ")";
  }
  nameClosedTraits(emission, sharedModules);
  const modules: string[] = [];
  let rust = "";
  // Dependencies precede their users. All modules must agree on collection
  // representations, including collections iterated only in the entry file.
  for (const unit of emission) {
    const library = unit !== root;
    // A Rust twin is copied as written (an inline module keeps its lines unindented).
    const twin = unit.twin && `// Written by hand in ${basename(unit.twin.path)}, the Rust twin of ${basename(unit.path)}.\n${unit.twin.code}`;
    const code = twin ?? atSource(unit, () => {
      for (const dep of unit.deps) {
        for (const [sig, bounds] of dep.ctx.inferredBounds) unit.ctx.inferredBounds.set(sig, bounds);
      }
      const label = basename(unit.path).replace(/[\r\n]/g, "_");
      const code = generate(unit.program, { file: label, library, ordered }, unit.ctx);
      if (library) for (const key of unit.ctx.requestStoreKeys)
        root.ctx.requestStoreKeys.add(key.startsWith("crate::") ? key : `crate::${unit.name}::${key}`);
      return code;
    });
    if (library) {
      const imports = [...ordered].map((k): string => k === "HashMap" ? "OrderedMap" : "OrderedSet")
        .filter(name => code.includes(name)).concat(STREAMS.filter(name => new RegExp(`(?<![\\w:])${name}\\b`).test(code)))
        .map(name => "use crate::" + name + ";\n").join("");
      // A namespace stays inline: it shares the file of its module.
      const own = modulePath && units.get(unit.path)?.program === unit.program;
      if (own) {
        modules.push(`#[path = ${JSON.stringify(modulePath(unit.path))}]\nmod ${unit.name};`);
        moduleFiles.push({ source: unit.path, name: unit.name, code: imports + code.trimEnd() + "\n" });
      } else {
        const body = twin ? twin.trimEnd() : (imports + code.trimEnd()).split("\n").map(l => l ? "    " + l : "").join("\n");
        modules.push(`mod ${unit.name} {\n${body}\n}`);
      }
    } else rust = code;
  }
  const written = writeClosedTraits([rust, ...modules, ...moduleFiles.map(m => m.code)], emission,
    ["", ...emission.filter(unit => unit !== root).map(unit => unit.name), ...moduleFiles.map(m => m.name)]);
  rust = written[0]!;
  modules.splice(0, modules.length, ...written.slice(1, 1 + modules.length));
  moduleFiles.forEach((m, i) => { m.code = written[1 + modules.length + i]!; });
  modules.push(...written.slice(1 + modules.length + moduleFiles.length));
  if (timerWork !== "work") modules.push(captureFunction("rust_ts_capture_stores", timerWork));
  if (startup) modules.push(`fn ${startup}() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        ${calls.join("\n        ")}
    });
}`);
  for (const unit of emission) for (const feature of unit.ctx.features) root.ctx.features.add(feature);
  return { rust: rust + "\n" + modules.join("\n\n") + "\n", root: rust, files: [...units.keys()], testCount, program, features: root.ctx.features, ordered, moduleFiles, sendsFutures, keepsLocal };
}
