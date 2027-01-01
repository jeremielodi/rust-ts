// Express applications split into files, for express.ts: routers and controllers
// declared in the modules that the entry file imports (`import routes from "./routes"`,
// `export default router`, `export default new UsersController()`). Each module keeps
// its handlers: they become `pub(crate) async fn` of its Rust module, and the
// module-level variables they use become statics of that module.

import type { Block, Expr, FnDecl, ImportDecl, LetDecl, Program, Stmt } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, forEachExpr, rustName } from "./context.js";
import { literalType, topLevelNames, type ExpressApp, type ExpressImports, type Route } from "./express.js";
import { collectRouterRoutes, findRouters, removeHandlerSources, renameExpressTypes, type HandlerScope, type RouterDecl } from "./expressRouter.js";

/** Reads the modules of the program for the Express lowering (see modules.ts). */
export interface ModuleReader {
  /** The file that `imp`, written in `from`, imports. */
  resolve(from: string, imp: ImportDecl): string;
  /** Its syntax tree, parsed once for the whole compilation. */
  read(path: string): { program: Program; source: string };
}

/** A file of the application: the entry file or an imported module. */
export interface ExpressScope extends HandlerScope {
  path: string;
  /** The text of an imported module, for its error locations. */
  source?: string;
  entry: boolean;
  imports: ExpressImports;
  /** The application that holds the handlers declared in this file. */
  app: ExpressApp;
  routers: Map<string, RouterDecl>;
  /** Top-level variables, which the handlers of this file can share. */
  top: Map<string, LetDecl>;
  nested: Set<string>;
  removed: Set<Stmt>;
  /** Shared variable → the routes whose handlers use it. */
  used: Map<string, Route[]>;
  /** Handlers made in this file, each with the declaration or statement it replaces. */
  handlers: { fn: FnDecl; before: object }[];
  allowed: Set<Expr>;
  /** Local names of imports resolved by the application: routers, controllers, handlers. */
  consumed: Set<string>;
  /** `import { authenticate } from "./auth"`: the module of a local binding, which keeps its import. */
  origin?(local: string): { scope: ExpressScope; name: string } | undefined;
  /** The file that an import of this file reads. */
  importPath?(imp: ImportDecl): string;
  /** Local names of imported middleware (expressMiddleware.ts): their imports go when nothing else uses them. */
  middlewareImports?: Set<string>;
}

const isLocal = (source: string) => /^\.\.?\//.test(source);

export class ExpressModules {
  readonly scopes = new Map<string, ExpressScope>();

  constructor(private readonly reader: ModuleReader | undefined, private readonly main: ExpressApp) {}

  /** `import routes from "./routes"`: the module of a local binding and the name it exports. */
  imported(scope: ExpressScope, local: string, consume = true): { scope: ExpressScope; name: string } | undefined {
    if (!this.reader) return undefined;
    for (const imp of scope.program.imports ?? []) {
      const b = imp.bindings.find(binding => binding.local === local && !binding.typeOnly);
      if (!b || !isLocal(imp.source)) continue;
      const path = this.reader.resolve(scope.path, imp);
      if (consume) scope.consumed.add(local);
      return { scope: this.scope(path), name: b.name };
    }
    return undefined;
  }

  /** The scope of an imported module, created on its first use. */
  scope(path: string): ExpressScope {
    const known = this.scopes.get(path);
    if (known) return known;
    const { program, source } = this.reader!.read(path);
    const app: ExpressApp = { app: "", decl: this.main.decl, routes: [], handlers: new Map(), middleware: this.main.middleware,
      shared: new Map(), bodies: this.main.bodies, module: path };
    const scope: ExpressScope = {
      path, source, entry: false, program, stmts: program.body, imports: { express: "", pos: 0 }, app,
      routers: new Map(), top: new Map(), nested: new Set(), removed: new Set(), used: new Map(), handlers: [],
      allowed: new Set(), consumed: new Set(), refs: new Map(), reserved: topLevelNames(program), module: true,
      imported: local => this.imported(scope, local),
      origin: local => this.imported(scope, local, false),
      importPath: imp => this.reader!.resolve(path, imp),
      at: check => at(scope, check),
    };
    this.scopes.set(path, scope);
    at(scope, () => {
      scope.imports = moduleImports(program);
      renameExpressTypes(program, scope.imports);
      scope.routers = findRouters(program.body, scope.imports, scope.allowed);
      collectRouterRoutes(program.body, scope.routers, scope.allowed, scope.removed);
      for (const s of program.body)
        if (s.kind === "LetDecl" && !s.pattern && s.name !== "default" && !scope.routers.has(s.name)) scope.top.set(s.name, s);
    });
    return scope;
  }

  /**
   * `app.use("/api", routes)`: a router of the entry file, or one that a module exports
   * (`export default router;` or `export const router = express.Router();`).
   */
  router(scope: ExpressScope, name: string): { router: RouterDecl; scope: ExpressScope } | undefined {
    const local = scope.routers.get(name);
    if (local) return { router: local, scope };
    const imported = this.imported(scope, name);
    if (!imported) return undefined;
    const module = imported.scope;
    const router = at(module, () => {
      if (imported.name === "default") {
        const value = module.program.body.find((s): s is LetDecl => s.kind === "LetDecl" && s.name === "default");
        const found = value?.init?.kind === "Identifier" ? module.routers.get(value.init.name) : undefined;
        if (!found) return undefined;
        module.removed.add(value!);
        return found;
      }
      const found = module.routers.get(imported.name);
      return found?.decl.exported ? found : undefined;
    });
    if (!router) {
      scope.consumed.delete(name);
      return undefined;
    }
    return { router, scope: module };
  }

  /**
   * After the routes: the handlers take the place of what they replace, the module-level
   * variables they use become statics, and the imports they consumed disappear.
   */
  finish(): void {
    for (const scope of this.scopes.values()) {
      if (scope.entry) continue;
      at(scope, () => {
        for (const router of scope.routers.values()) {
          if (!router.mounted) fail(`mount \`${router.decl.name}\` on the application`, router.decl.pos,
            `export default ${router.decl.name}; then app.use("/api", ${router.decl.name}) in the entry file`);
          scope.removed.add(router.decl);
        }
        // Each handler before the declaration or the statement it comes from.
        const body: Stmt[] = [];
        for (const s of scope.program.body) {
          for (const h of scope.handlers) if (h.before === s) body.push(h.fn);
          body.push(s);
        }
        const placed = new Set<object>(body);
        for (const h of scope.handlers) if (!placed.has(h.fn)) body.push(h.fn);
        scope.program.body.splice(0, scope.program.body.length, ...body);
        const handlers = scope.handlers.map(h => h.fn);
        removeHandlerSources(scope.program, scope.program.body, scope.removed, scope.refs, handlers);
        shareModuleVariables(scope);
        const kept = scope.program.body.filter(s => !scope.removed.has(s));
        scope.program.body.splice(0, scope.program.body.length, ...kept);
        // Every other use of a router or of express in the module is unsupported.
        const names = new Set([...scope.routers.keys(), scope.imports.express, scope.imports.router].filter(n => !!n));
        for (const b of declarationBodies(kept)) forEachExpr(b, e => {
          if (e.kind === "Identifier" && names.has(e.name) && !scope.allowed.has(e))
            fail(`\`${e.name}\` can only declare routes, then be exported`, e.pos, `export default ${[...scope.routers.keys()][0] ?? "router"};`);
        });
      });
    }
  }

  /** Imports resolved by the application: their bindings go, the module stays imported. */
  dropConsumed(scope: ExpressScope, remaining: (Block | Stmt[])[]): void {
    if (!scope.consumed.size) return;
    at(scope, () => {
      for (const body of remaining) forEachExpr(body, e => {
        if (e.kind === "Identifier" && scope.consumed.has(e.name))
          fail(`\`${e.name}\` holds Express routes or handlers: it can only be used by the application`, e.pos,
            `app.use("/api", routes) or router.get("/", ${e.name}.list)`);
      });
      for (const imp of scope.program.imports ?? []) imp.bindings = imp.bindings.filter(b => b.typeOnly || !scope.consumed.has(b.local));
    });
  }

  /** The applications of the modules that hold handlers, by path. */
  apps(): Map<string, ExpressApp> {
    const apps = new Map<string, ExpressApp>();
    for (const scope of this.scopes.values()) if (!scope.entry && scope.app.handlers.size) apps.set(scope.path, scope.app);
    return apps;
  }
}

/** The code of top-level statements: function and method bodies, and the other statements. */
export function declarationBodies(stmts: Stmt[]): (Block | Stmt[])[] {
  return stmts.map(s => s.kind === "FnDecl" ? [s.body] : s.kind === "ClassDecl"
    ? [...s.methods, ...(s.ctor ? [s.ctor] : [])].flatMap(m => m.body ? [m.body] : []) : [[s]]).flat() as (Block | Stmt[])[];
}

/** Errors found in an imported module point into its file. */
export function at<T>(scope: ExpressScope, check: () => T): T {
  if (scope.entry) return check();
  try {
    return check();
  } catch (error) {
    if (error instanceof CompileError) error.location ??= { file: scope.path, source: scope.source! };
    throw error;
  }
}

/** `import express, { Router, type Request } from "express"` in a module: the local names. */
function moduleImports(program: Program): ExpressImports {
  const imports: ExpressImports = { express: "", pos: 0 };
  for (const imp of program.imports ?? []) {
    if (imp.source === "cors" || imp.source === "morgan" || imp.source === "helmet" || imp.source === "cookie-parser" || imp.source === "express-rate-limit") fail(`declare ${imp.source} in the entry file, with app.use(...)`, imp.pos);
    // multer: its middleware are given to the routes of the entry file (expressMulter.ts).
    if (imp.source === "multer") fail("multer is not supported yet in a module: declare it in the entry file, with its routes", imp.pos);
    if (imp.source !== "express") continue;
    imports.pos = imp.pos;
    for (const b of imp.bindings) {
      if (b.name === "default") imports.express = b.local;
      else if (b.name === "Router") imports.router = b.local;
      else if (b.name === "Request" || b.name === "Response" || b.name === "NextFunction") imports.types = { ...imports.types, [b.name]: b.local };
      else fail(`${b.name} is not supported yet`, b.pos, 'supported: import express, { Router, type Request, type Response } from "express"');
    }
  }
  return imports;
}

/** The module-level variables used by the handlers of a module: statics of its Rust module. */
function shareModuleVariables(scope: ExpressScope): void {
  for (const [name, decl] of scope.top) {
    if (!scope.used.has(name)) continue;
    if (!decl.init) fail(`initialize \`${name}\`: the route handlers share it`, decl.pos);
    const type = decl.type ?? literalType(decl.init);
    if (!type) fail(`annotate the type of \`${name}\`: the route handlers share it`, decl.pos, `const ${name}: Type = ...;`);
    if (decl.exported) fail(`\`${name}\` is shared by the route handlers: it cannot be exported`, decl.pos);
    scope.removed.add(decl);
    scope.app.shared.set(name, { name, staticName: rustName(name).replace(/^r#/, "").toUpperCase(), decl, type, kept: false });
  }
  if (!scope.app.shared.size) return;
  // Only the handlers can use them: the other functions and methods of the module cannot.
  const handlers = new Set<object>(scope.handlers.map(h => h.fn));
  const others = scope.program.body.filter(s => !handlers.has(s) && !scope.removed.has(s));
  for (const body of declarationBodies(others)) forEachExpr(body, e => {
    if (e.kind === "Identifier" && scope.app.shared.has(e.name))
      fail(`\`${e.name}\` is shared by the route handlers: only they can use it`, e.pos, "pass the value to the function as a parameter");
  });
  for (const route of scope.app.routes) {
    route.shared.sort((a, b) => scope.top.get(a)!.pos - scope.top.get(b)!.pos);
    for (const p of route.fn.params) if (p.type?.kind === "TypeRef" && p.type.name === "_shared") p.type = scope.app.shared.get(p.name)!.type;
  }
}
