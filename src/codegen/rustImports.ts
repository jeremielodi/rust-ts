// Explicit bindings only. Never interpolate arbitrary import paths into Rust.
import { crateImport } from "../crateDerives.js";
import { macroBindings } from "./derives.js";
import type { CallExpr, ImportDecl } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { ATOM, emitExpr, inferType, wrap } from "./expr.js";
import { MANAGED_CRATES, type CargoFeature } from "../cargo.js";
import { BOOL, DURATION, F64, STRING, UUID, isInt, ty, type Ty } from "./types.js";

interface Binding {
  name: string;
  type: Ty;
  feature?: CargoFeature;
  factories: Map<string, string>;
  argument?: "u64";
  queries: Map<string, [string, Ty]>;
}

const bindings = new Map<string, Binding>([
  ["rust:std/arch/x86_64", {
    name: "X86_64", type: ty("$X86_64"), factories: new Map(), queries: new Map(),
  }],
  ["rust:std/time", {
    name: "Duration", type: DURATION, argument: "u64",
    factories: new Map([
      ["fromSecs", "from_secs"], ["fromMillis", "from_millis"],
      ["fromMicros", "from_micros"], ["fromNanos", "from_nanos"],
    ]),
    queries: new Map([
      ["asSecs", ["as_secs", ty("u64")]], ["asSecsF64", ["as_secs_f64", F64]],
      ["asMillis", ["as_millis", ty("u128")]], ["asMicros", ["as_micros", ty("u128")]],
      ["asNanos", ["as_nanos", ty("u128")]], ["isZero", ["is_zero", BOOL]],
    ]),
  }],
  ["rust:uuid", {
    name: "Uuid", type: UUID, feature: "uuid",
    factories: new Map([["newV4", "new_v4"], ["nil", "nil"]]),
    queries: new Map([["isNil", ["is_nil", BOOL]], ["toString", ["to_string", STRING]]]),
  }],
]);

export function importRust(imp: ImportDecl, ctx: Ctx): void {
  const macros = macroBindings.get(imp.source);
  if (macros) {
    if (!imp.bindings.length) fail("import a named derive macro", imp.pos);
    for (const b of imp.bindings) {
      if (!macros.includes(b.name) || b.typeOnly) fail("expected a derive macro from " + imp.source, b.pos);
      if (!ctx.unbound(b.local) || ctx.deriveImports.has(b.local)) fail("duplicate import " + b.local, b.pos);
      ctx.deriveImports.set(b.local, imp.source.slice(5) + "::" + b.name);
    }
    return;
  }
  const crate = crateImport(imp.source);
  if (crate) {
    const name = crate.crate.replaceAll("-", "_");
    if (macroBindings.has("rust:" + name)) fail(`rust-ts chooses the version of ${name}`, imp.pos, `import it without a version: "rust:${name}"`);
    if (MANAGED_CRATES.has(crate.crate)) fail(`rust-ts already manages the crate ${crate.crate}`, imp.pos);
    if ([...ctx.features].some(f => f.startsWith(`crate:${crate.crate}@`) && f !== `crate:${crate.crate}@${crate.version}`))
      fail(`${crate.crate} is imported with two versions`, imp.pos);
    if (!imp.bindings.length) fail("import a named derive macro", imp.pos);
    for (const b of imp.bindings) {
      if (b.typeOnly || !/^[A-Za-z_]\w*$/.test(b.name) || b.name === "default") fail("expected a derive macro: import { Name }", b.pos);
      if (!ctx.unbound(b.local) || ctx.deriveImports.has(b.local)) fail("duplicate import " + b.local, b.pos);
      ctx.deriveImports.set(b.local, name + "::" + b.name);
    }
    ctx.features.add(`crate:${crate.crate}@${crate.version}`);
    return;
  }
  const binding = bindings.get(imp.source);
  if (!binding) fail("unsupported Rust module " + imp.source, imp.pos, "supported: " + [...bindings.keys()].join(", ") + "; for a derive macro, give the version: rust:derive_builder@0.20");
  const [b] = imp.bindings;
  if (imp.bindings.length !== 1 || b?.name !== binding.name)
    fail(`use import { ${binding.name} } from "${imp.source}"`, imp.pos);
  if (!ctx.unbound(b.local)) fail("duplicate import " + b.local, b.pos);
  if (binding.feature) ctx.features.add(binding.feature);
  ctx.types.set(b.local, {
    name: b.local, nativeType: binding.type, isClass: false, isTrait: false, traits: new Set(),
    privateMembers: new Set(), fields: new Map(), methods: new Map(), ctor: undefined,
  });
  ctx.importedTypes.add(b.local);
  if (b.typeOnly) ctx.typeOnly.add(b.local);
}

interface RustCall extends FnSig { method: string; factory?: Binding }

export function rustCall(e: CallExpr, ctx: Ctx): RustCall | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr") return;
  const obj = c.object;
  const owner = obj.kind === "Identifier" && !ctx.lookup(obj.name) ? ctx.types.get(obj.name)?.nativeType : undefined;
  for (const binding of bindings.values()) {
    if (obj.kind === "Identifier" && owner === binding.type) {
      if (ctx.typeOnly.has(obj.name)) fail("import " + binding.name + " as a value", c.pos);
      const method = binding.factories.get(c.property);
      if (!method) fail("unknown " + binding.name + " factory " + c.property, c.pos, "supported: " + [...binding.factories.keys()].join(", "));
      if (e.typeArgs || e.args.length !== (binding.argument ? 1 : 0))
        fail(c.property + (binding.argument ? " expects one non-negative integer" : " takes no arguments"), e.pos);
      return { method, params: [], ret: binding.type, factory: binding };
    }
    const query = binding.queries.get(c.property);
    if (!query || owner || inferType(obj, ctx).name !== binding.type.name) continue;
    if (e.args.length || e.typeArgs) fail(c.property + " takes no arguments", e.pos);
    return { method: query[0], params: [], ret: query[1] };
  }
}

export function emitRustCall(e: CallExpr, ctx: Ctx): string | undefined {
  const call = rustCall(e, ctx);
  if (!call || e.callee.kind !== "MemberExpr") return;
  if (!call.factory) return wrap(e.callee.object, ctx, ATOM) + "." + call.method + "()";
  const value = call.factory.argument ? durationArgument(e, ctx) : "";
  return call.ret.name + "::" + call.method + "(" + value + ")";
}

function durationArgument(e: CallExpr, ctx: Ctx): string {
  const arg = e.args[0]!;
  const error = "Duration expects a non-negative integer that fits in u64";
  let value: string;
  if (arg.kind === "Literal" && typeof arg.value === "number") {
    if (!Number.isSafeInteger(arg.value) || arg.value < 0) fail(error, arg.pos);
    value = String(arg.value);
  } else {
    const t = inferType(arg, ctx);
    if (!isInt(t) || (arg.kind === "UnaryExpr" && arg.op === "-" && arg.operand.kind === "Literal")) fail(error, arg.pos);
    const text = emitExpr(arg, ctx);
    value = t.name === "u64" ? text : '<u64 as std::convert::TryFrom<_>>::try_from(' + text + ').expect("' + error + '")';
  }
  return value;
}
