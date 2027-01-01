import { DATA_VIEW, dataViewSource } from "./binaryData.js";
import { movesArguments } from "./arrayMethods.js";
import { isLikeMatch, matchSubjectType, shapeBindings } from "./likePatterns.js";
import { textCallbackTypes } from "./textMethods.js";
import { convertsForCallback } from "./closedTraits.js";
import { unifyTraits } from "./traits.js";
import { ownGeneratorParams } from "./asyncStreams.js";
import { fieldType, enterGenerics, leaveGenerics } from "./generics.js";
import type { AssignExpr, LetDecl, CallExpr, Expr, Program, Stmt, TryStmt } from "../ast.js";
import { wrapperConsumes } from "./wrapperMethods.js";
import { isSyncType, syncConsumes } from "./sync.js";
import { isSharedType, refuseSharedChange } from "./shared.js";
import { forEachExpr, consumingMethods, fail, mutators, newErrorFlow, switchCovers, type Ctx, type ErrorSite, type FnSig, type ParamInfo, type TypeInfo } from "./context.js";
import { analyzeErrors, declared } from "./errors.js";
import { loopCallback, runsNow } from "./fallibleCallbacks.js";
import { fieldErrors, keepMethods } from "./methodErrors.js";
import { declareConstants } from "./moduleConstants.js";
import { HASH } from "./nodeBuiltins.js";
import { callSig, inferType, patternBindingType } from "./expr.js";
import { patternLeaf } from "./matchPatterns.js";
import { consumesCollectionArgs, entryUpdate } from "./collections.js";
import { assignedTag, tagAccess, tagBranches, mergeTagExit, typeNarrowing, variantOf, withNarrowing } from "./unions.js";
import { throwsRangeError } from "./rangeErrors.js";
import { keepsFunction, keptParam, markThreadInput, maybeStoredCallee, optionOf, storedCallee } from "./storedFunctions.js";
import { ERROR, I32, PG_CLIENT, PG_POOL, RESPONSE, isCopy, isString, resolveType, UNKNOWN, type Ty } from "./types.js";
import { iterSource, markIterated, patternTypes } from "./iteration.js";
import { hasMutableNext, iteratorMode } from "./classIterators.js";
import { ASYNC_EXCHANGE } from "./streamTypes.js";
import { noteImplArgs } from "./implArgs.js";
import { callbackOf, giveArrow, keepArrow, giveOptional, holdFunction, givenOptional, givenTo, heldFunction, isCallback, nameArrow, nameCallbacks } from "./callbackParams.js";
import { isErrorCast } from "./errorFields.js";
import { isJoined, joinArrow } from "./joinedCalls.js";
import { isPromiseAll } from "./promises.js";
import { staysOnThread } from "./sentFunctions.js";
import { checkAsyncArguments, ownAsyncParameters } from "./asyncArguments.js";
import { boxedShape, expectFunctions, isStoredArrow, shapeOf, storedArrowSig } from "./storedErrors.js";
import { giveReturned, leaves, madeBy, markLeaving, returnedParts } from "./returnedFunctions.js";
import { noteSelfArgs } from "./selfViews.js";
import { lendSlices, usedAsValue } from "./lentSlices.js";
import { isNonNull } from "./nonNull.js";
import { readsIterator } from "./lazyChains.js";
import { mergeTypeofExit } from "./primitiveUnions.js";
import { optionalRoute } from "./optionalChain.js";
import { isSpawn } from "./threads.js";
import { inferBorrows, readsBorrow } from "./borrows.js";
import { factoryRecord } from "./borrowedRecords.js";
import { recordMethods, wantLentMethod, wantTexts } from "./lentReturns.js";
import { CopyFlow, indexPart } from "./staleCopies.js";
import { heldMethod } from "./optionalWrites.js";
import { lendsResult, printedParts, isAlias, lostAlias, markAlias, markAliasAssign, keptByFunction, mayShare, overlapping, storedBack, sourceOf, usedWhileLent } from "./mutableAliases.js";
import { chosenPlace, lentForWriting, recordDeclarations, writeThroughCall } from "./mutableReturns.js";
import { isValueOr } from "./valueOr.js";
import { dotenvOptions } from "./dotenv.js";
import { assignedTarget } from "./records.js";
import { isWs } from "./ws.js";
import { RESPONSE_METHODS, isResponse } from "./express.js";
import { arrayFrom } from "./expr.js";
import { dateSetter, localeCall } from "./dates.js";
import { accumulatorType } from "./accumulators.js";
import { settles } from "./promiseHandles.js";
import { numberFormatCall } from "./numberLocales.js";
import { isPredicate, testedValue } from "./predicates.js";
import { textOrderCall } from "./textOrder.js";
import { regexCallbackTypes } from "./regex.js";
import { regExpNewFails } from "./regexNew.js";
import { foldTypeofIf, markRead, markTypeofField, rootName, typeofBranch, typeofOperands, typeofRewrite } from "./typeofCheck.js";
import { collectionCallbackTypes } from "./collectionLoops.js";
import { markCopied } from "./entries.js";
import { filesFail } from "./files.js";
import { assertRecordValue, checkDefaulted, isDefaulted, lowerRecordUpdate } from "./recordValues.js";
import { checkGetterUse, resolveGetter, resolveSetter } from "./getters.js";
import { isTypedValue } from "./typedValues.js";
import { namedField, presentAnd } from "./valueForms.js";
import { placeOfConstant } from "./constantPlaces.js";
import { lowerParamsLoop, lowerUrlNew, lowerUrlWrite, refuseNullTest, urlConstructor, urlNewType } from "./urls.js";
import { lowerCell, lowerExcelLoop, lowerExcelWrite, narrowCells, resolveExcelRead } from "./excel.js";
import { resolveBrowserRead } from "./puppeteer.js";
import { changedThis } from "./constructorCalls.js";


/** An arrow function kept in a variable, as the owner of the errors of its body. */
const arrowSigs = new WeakMap<object, FnSig>();
const arrowSig = (arrow: object): FnSig => {
  if (!arrowSigs.has(arrow)) arrowSigs.set(arrow, { params: [], ret: UNKNOWN });
  return arrowSigs.get(arrow)!;
};

/** `const e: Entry = { ... }`: the record of a literal. */
const literalOf = new WeakMap<Expr, string>();

/** A module analyzed before its importer, which writes through one of its functions. */
function analyzeAgain(program: Program, ctx: Ctx): void {
  analyzeOwnership(program, ctx);
  ctx.borrowedReturns.clear();
  ctx.borrowedFields.clear();
  ctx.borrowedCalls = new WeakMap();
  inferBorrows(program, ctx);
}

// Follow calls until mutation and ownership requirements stop changing.
export function analyzeOwnership(program: Program, ctx: Ctx): void {
  checkAsyncArguments(program, ctx);
  ownAsyncParameters(ctx);
  recordDeclarations(program, ctx);
  recordMethods(program, ctx);
  nameCallbacks(program, ctx);
  for (const item of program.body) if (item.kind === "FnDecl") ownGeneratorParams(item, ctx.fns.get(item.name));
  let changed = true;
  let flows: (() => void)[] = [];
  // The variables given to a function or to a record: a view of one lasts while it is not changed, moved or captured.
  let steady: { arg: Expr; decl: object; result?: object }[] = [];
  let result: object | undefined, suspends = false;
  // Where a text is stored: the name of the only kind of record, or "" when it also goes elsewhere.
  let stores = new Map<object, string>();
  let storing: string | undefined;
  const captured = new WeakSet<object>();
  function keepViews(): void {
    ctx.recordInputs = new WeakMap();
    for (const { arg, decl, result } of steady) {
      if (!result || captured.has(result) || ctx.mutated.has(decl) || captured.has(decl)) continue;
      const record = stores.get(decl);
      if (record === undefined) ctx.lastCallInputs.add(arg);
      else if (record) ctx.recordInputs.set(arg, record);
    }
  }
  while (changed) {
    changed = false;
    flows = [];
    steady = [];
    stores = new Map();
    ctx.reused = new WeakSet();
    ctx.lastCallInputs = new WeakSet();
    ctx.writes = new WeakSet();
    ctx.mutated = new WeakSet();
    ctx.writtenCaptures = new WeakMap();
    ctx.consumed = new WeakSet();
    ctx.errors = newErrorFlow();
    const top: Stmt[] = [];
    for (const item of program.body) {
      if (item.kind === "FnDecl") {
        suspends = !!item.generator;
        scan([item.body], ctx.fns.get(item.name));
        suspends = false;
      }
      else if (item.kind === "ClassDecl" || (item.kind === "InterfaceDecl" && item.methods.length)) {
        const cls = ctx.types.get(item.name)!;
        if (item.kind === "ClassDecl" && item.ctor?.body) scan([item.ctor.body], cls.ctor, cls);
        if (item.kind === "ClassDecl") fieldErrors(item, cls, ctx);
        for (const m of item.methods) {
          if (m.body) scan([m.body], cls.methods.get(m.name), cls);
        }
      } else top.push(item);
    }
    scan(top);
    keepViews();
    if (unifyTraits(ctx)) changed = true;
  }
  flows.forEach(check => check());
  analyzeErrors(ctx);
  keepMethods(ctx);

  function scan(body: Stmt[], sig?: FnSig, cls?: TypeInfo): void {
    const typeParams = cls?.typeParams && sig?.typeParams
      ? [...cls.typeParams, ...sig.typeParams] : sig?.typeParams ?? cls?.typeParams;
    enterGenerics(typeParams, ctx);
    ctx.currentClass = cls;
    ctx.pushScope();
    declareConstants(ctx, !sig);
    ctx.pushScope();
    const bindings = new Map<object, { name: string; decl: object; param?: ParamInfo; depth: number }>();
    let depth = 0;
    // The order of reads, changes and copies (staleCopies.ts).
    const flow = new CopyFlow(ctx, sig, name => {
      const v = ctx.lookup(name)!, b = bindings.get(v);
      return b ? placeOfConstant(b.decl) ?? b : v && placeOfConstant(v);
    });
    let quiet = false;
    // Resolve names forwards, then walk uses backwards. Exclusive branches
    // share their continuation but do not consume one another's values.
    type Use = (live: Set<object>) => void;
    let uses: Use[] = [];
    function branches(paths: (() => void)[], loop = false) {
      const parent = uses;
      const ways: unknown[] = [];
      const alternatives = paths.map(path => {
        uses = [];
        flow.record(path, ways);
        return uses.reverse();
      });
      uses = parent;
      flow.either(ways, loop);
      uses.push(live => {
        const after = new Set(live);
        live.clear();
        for (const path of alternatives) {
          const before = new Set(after);
          for (const use of path) use(before);
          for (const binding of before) live.add(binding);
        }
      });
    }
    // `let x = xs[0]; x.n = 1;`: x borrows the element (mutableAliases.ts).
    interface Alias { name: string; decl: LetDecl; path: string[]; loops: number; binding?: object; inLoops: Set<object>; reported?: boolean }
    const lentParts = new Map<unknown, Alias[]>();
    const loopStack: object[] = [];
    const loopUses: { alias: Alias; loops: object[]; source: string; pos: number }[] = [];
    const conflicts: { source: string; alias: Alias; pos: number }[] = [];
    // Variables that may share a value; whether they do is known once every use is seen.
    const candidates: { decl: LetDecl; init: Expr; local: boolean }[] = [];
    const assigned: { decl: LetDecl; e: AssignExpr; part: boolean }[] = [];
    const inPlace = new Set<object>();
    const storedArrows = new Set<object>();
    const returnedArrows = new Set<object>();
    /** Arrow functions given to a field or a collection (storedFunctions.ts). */
    const keptArrows = new Set<object>();
    const arrowTypes = new Map<object, Ty[]>();
    /** Variables declared outside the loop around an arrow function: the next turn reads them again. */
    const outer = new Map<object, Set<string>>();
    const unsure: LetDecl[] = [];
    let assigning = false;
    let trail: string[] = [];
    function lend(source: { root: Expr; path: string[] }, alias: Alias): void {
      const { root } = source;
      const binding = root.kind === "Identifier" ? bindings.get(ctx.lookup(root.name)!) : undefined;
      const add = (key: unknown, path: string[]): void => {
        if (!lentParts.has(key)) lentParts.set(key, []);
        lentParts.get(key)!.push({ ...alias, path });
      };
      if (root.kind === "ThisExpr") return add("this", source.path);
      if (!binding) return;
      // A part of a part belongs to the first value too.
      for (const [key, list] of [...lentParts]) for (const a of [...list])
        if (a.binding === binding) add(key, a.path.at(-1) === "[]" ? a.path : [...a.path, ...source.path]);
      add(binding, source.path);
    }
    function noteUse(key: unknown, source: string, path: string[], pos: number): void {
      for (const alias of lentParts.get(key) ?? []) {
        if (!overlapping(alias.path, path)) continue;
        const loops = loopStack.slice(alias.loops);
        if (loops.length) loopUses.push({ alias, loops, source, pos });
        uses.push(live => { if (alias.binding && live.has(alias.binding)) conflicts.push({ source, alias, pos }); });
      }
    }
    // println! borrows all its arguments at once: a number read through an alias is copied first.
    /** `${x}`, "a" + x, String(x): the toString() of a class can throw. */
    function converted(e: Expr): void {
      const info = ctx.types.get(inferType(e, ctx).name);
      const shown = info?.standard?.display ? info.methods.get("toString") : undefined;
      if (shown) site({}, "implicit", e.pos, shown);
    }
    function holdPrinted(args: Expr[]): void {
      const parts = args.flatMap(printedParts);
      wantTexts(parts, ctx);
      if (!lentParts.size) return;
      const bound = (part: Expr): Set<unknown> => {
        const found = new Set<unknown>();
        forEachExpr([{ kind: "ExprStmt", expr: part, pos: part.pos }], x => {
          if (x.kind === "ThisExpr") found.add("this");
          const v = x.kind === "Identifier" && ctx.lookup(x.name);
          if (v && bindings.has(v)) found.add(bindings.get(v));
        });
        return found;
      };
      const names = parts.map(bound);
      parts.forEach((part, i) => {
        for (const [key, list] of lentParts) for (const a of list) {
          if (!a.binding || !names[i]!.has(a.binding) || !names.slice(i + 1).some(later => later.has(key))) continue;
          if (isCopy(inferType(part, ctx))) ctx.copiedFirst.add(part);
          // The result of a call is a new value, unless the function lends it.
          else if (part.kind !== "CallExpr" || lendsResult(part, ctx)) uses.push(live => live.add(a.binding!));
        }
      });
    }
    let armDepth = 0;
    /** The armDepth of the arrow function visited: its returns leave it, unlike those of a match arm. */
    let arrowArm = 0;
    let callbackDepth = 0;
    /** The depth of the predicate whose body is visited: its returns give tests. */
    let predicate = 0;
    /** The callbacks around the code that their errors cannot leave (fallibleCallbacks.ts), and those that run later. */
    let closed = 0, later = 0;
    /** The arrow functions kept in variables around the code. */
    const named: { sig: FnSig; later: number; closed?: number }[] = [];
    /** `apply(check)`: the function given to a callback parameter (callbackParams.ts). */
    /** `const g = check;`: the function given another name. */
    let renamed: Expr | undefined;
    /** `const h = make();`, `return make();`, `apply(make())`: where the function made by the call goes. */
    const making = new WeakSet<object>();
    /** The kept arrow function is read by a function that leaves this one: it leaves too. */
    function leaving(b: { decl: object; depth: number }): void {
      if (closures.some(c => b.depth < c.depth && returnedArrows.has(c.arrow)) && markLeaving(b.decl)) changed = true;
    }
    let giving: { arg: Expr; to: FnSig } | undefined;
    /** `xs.map(check)`: the name of a function that the method calls. */
    let called: Expr | undefined;
    const spawnStack: { depth: number; crossing: Set<string> }[] = [];
    const closures: { arrow: Expr; depth: number }[] = [];
    let checking = false;
    const liveOnExit = new Set<object>();
    // Try blocks being visited, with the callback depth of their code.
    // `entry`: the variables live at the start of the catch (or finally) block, found by the backward walk.
    const tries: { node: TryStmt; depth: number; closed: number; entry: Set<object>; finally: boolean }[] = [];
    function site(node: object, kind: ErrorSite["kind"], pos: number, callee?: FnSig): void {
      const inner = tries.at(-1);
      // Inside a callback given to a function of the program: its errors go to the parameter.
      const given = named.at(-1)?.closed === closed ? named.at(-1) : undefined;
      const target = inner && inner.closed === closed ? "try" : given ? "fn" : closed ? "callback" : "fn";
      const s: ErrorSite = { node, kind, callee, owner: given && target === "fn" ? given.sig : target === "callback" && named.at(-1)?.later === later ? named.at(-1)!.sig : sig, target, tryNode: target === "try" ? inner!.node : undefined,
        lexicalTry: tries.some(t => !t.node.implicit), ...(target === "callback" && (named.at(-1)?.later ?? 0) === later && { runsNow: true }), pos };
      ctx.errors.sites.push(s);
      ctx.errors.byNode.set(node, s);
      // The error jumps to the catch block: what it uses is still needed here.
      if (target === "try" && kind !== "value") {
        const entry = inner!.entry;
        uses.push(live => { for (const b of entry) live.add(b); });
      }
    }
    /** `apply(check)`: the errors of check are those of the parameter. */
    function give(node: object, kind: ErrorSite["kind"], pos: number, callee: FnSig): void {
      const s: ErrorSite = { node, kind, callee, owner: giving!.to, target: "fn", lexicalTry: tries.some(t => !t.node.implicit), passed: true, pos };
      ctx.errors.sites.push(s);
      ctx.errors.byNode.set(node, s);
    }
    // Functions kept in fields and collections (storedErrors.ts).
    const wanted = new Map<object, Ty>();
    /** Given to a generator, or to an optional parameter: used by the function, but not stored in a box. */
    const lentOut = new WeakSet<object>();
    function expects(e: Expr, t: Ty | undefined): void {
      expectFunctions(e, t, (record, name) => ctx.types.get(record.name)?.fields.has(name) ? fieldType(record, name, ctx) : UNKNOWN, (value, type) => {
        wanted.set(value, type);
        if (value.kind === "ArrowExpr" && !arrowTypes.has(value)) arrowTypes.set(value, type.args);
      });
    }
    function keep(e: Expr, sig: FnSig, arrow: boolean, value?: Ty): void {
      const to = wanted.get(e);
      ctx.errors.stored.push({ sig, arrow, async: e.kind === "ArrowExpr" ? !!e.async : !!sig.async, pos: e.pos, params: e.kind === "ArrowExpr" ? e.params.length : value ? value.args.length - 1 : 0,
        ...(to && { wanted: to }), ...(value?.name === "Fn" && { value }) });
    }
    const viewSources = new Map<object, { decl: object; param?: ParamInfo }>();
    function bind(name: string, ty: Ty, decl: object, param?: ParamInfo) {
      const v = { rustName: name, ty, mutable: true };
      bindings.set(v, { name, decl, param, depth });
      ctx.declare(name, v);
    }
    for (const p of sig?.params ?? []) {
      if (!isCopy(p.ty)) p.mode ??= "ref";
      bind(p.name, p.ty, p, p);
    }
    /** The variables a typeof reads (named `_x` when nothing else does). */
    function typeofRead(e: Expr): void {
      for (const operand of typeofOperands(e)) {
        markTypeofField(operand, ctx);
        const name = rootName(operand);
        const b = name !== undefined ? bindings.get(ctx.lookup(name)!) : undefined;
        if (b) markRead(b.decl, true);
      }
    }
    function visit(e: Expr, mode?: ParamInfo["mode"]): void {
      // typeof, decided at compile time: only what runs is visited (typeofCheck.ts).
      if (lowerCell(e, ctx)) return visit(e, mode);
      const decided = typeofRewrite(e, ctx);
      if (decided) {
        typeofRead(e);
        return visit(decided, mode);
      }
      if (mode === "mut") ctx.writes.add(e);
      const path = trail;
      trail = [];
      if (checking && (mode === "mut" || e.kind === "AssignExpr"))
        fail("a contract cannot modify a value", e.pos);
      switch (e.kind) {
        case "ArrayExpr": e.items.forEach(item => visit(item.value, "owned")); break;
        case "ObjectExpr": e.fields.forEach(field => {
          storing = field.value.kind === "Identifier" ? literalOf.get(e) : undefined;
          visit(field.value, "owned");
          storing = undefined;
        }); break;
        // A spread reads the fields of its value: they are moved or copied one by one (objectSpread.ts).
        case "ObjectSpreadExpr": e.parts.forEach(part => "spread" in part ? visit(part.spread) : visit(part.value, "owned")); break;
        // The elements of a spread array are moved or copied into the new one (arraySpread.ts).
        // [...set]: the Set iterates in insertion order, as Array.from(set).
        case "SpreadExpr": markIterated(iterSource(e.value, ctx), ctx); visit(e.value, iteratorMode(e.value, ctx)); break;
        // u?.name: the value is borrowed (or copied), the chain reads its binding (optionalChain.ts).
        case "OptionalExpr": {
          const route = optionalRoute(e, ctx);
          if (route.kind === "plain") {
            visit(e.plain, mode);
            break;
          }
          visit(e.value, route.borrowed ? "ref" : undefined);
          ctx.pushScope();
          bind(e.binding, route.inner, e);
          visit(e.then, "owned");
          ctx.popScope();
          break;
        }
        case "TemplateExpr":
          e.spans.forEach(span => visit(span.expr));
          e.spans.forEach(span => converted(span.expr));
          holdPrinted([e]);
          break;
        case "Identifier": {
          const v = ctx.lookup(e.name);
          // A function used as a value: its errors would come from a callback.
          if (v && ctx.fns.has(e.name)) ctx.shadowedFunctions.add(e);
          if (!v && ctx.fns.has(e.name)) usedAsValue(ctx.fns.get(e.name));
          const gives = giving?.arg === e;
          if (!v && ctx.fns.has(e.name) && !ctx.isForeign(e.name)) if (gives) give(e, "given", e.pos, ctx.fns.get(e.name)!);
            else if (mode === "owned" && called !== e && renamed !== e && !givenOptional(e) && !lentOut.has(e)) keep(e, ctx.fns.get(e.name)!, false, inferType(e, ctx));
            else site(e, called === e ? "call" : renamed === e || givenOptional(e) ? "kept" : "value", e.pos, ctx.fns.get(e.name));
          const b = v && bindings.get(v);
          if (!b) return;
          const kept = (b.decl as Partial<LetDecl>).kind === "LetDecl" ? (b.decl as LetDecl).init : undefined;
          const own = heldFunction(b.decl);
          leaving(b);
          if (own && !callbackOf(b.param)) {
            if (gives) give(e, "given", e.pos, own);
            else if (mode === "owned" && kept?.kind === "ArrowExpr" && called !== e && renamed !== e && !givenOptional(e) && !lentOut.has(e)) {
              const t = (b.decl as LetDecl).type;
              keep(e, own, true);
              if (!wanted.has(e)) ctx.errors.stored.at(-1)!.wanted = t ? resolveType(t, ctx.types) : inferType(kept, ctx);
            } else if (!assigning) site(e, called === e ? "call" : renamed === e || givenOptional(e) ? "kept" : "value", e.pos, own);
          } else if (kept?.kind === "ArrowExpr") if (gives) give(e, "arrow", e.pos, arrowSig(kept)); else site(e, "value", e.pos, arrowSig(kept));
          const boxed = own ? undefined : boxedShape(v.ty);
          if (boxed && gives) give(e, "given", e.pos, boxed);
          else if (boxed && called === e) site(e, "call", e.pos, boxed);
          const callback = callbackOf(b.param);
          if (callback) if (gives) give(e, "given", e.pos, callback); else site(e, called === e ? "call" : "kept", e.pos, callback);
          markRead(b.decl, false);
          if (mode === "mut" && !assigning) inPlace.add(b.decl);
          noteUse(b, e.name, path, e.pos);
          if (!quiet) flow.read(e, path);
          quiet = false;
          if (isAlias(b.decl) && closures.some(c => b.depth < c.depth && storedArrows.has(c.arrow))) keptByFunction(e.name, e.pos);
          if (isAlias(b.decl)) for (const list of lentParts.values()) for (const a of list)
            if (a.binding === b) loopStack.slice(a.loops).forEach(l => a.inLoops.add(l));
          // Values defined before a loop must survive the next iteration.
          if (depth > b.depth) ctx.reused.add(e);
          if (closures.some(c => b.depth < c.depth) || spawnStack.length) captured.add(b.decl);
          if (!ctx.keepsLocal && closures.some(c => b.depth < c.depth && (keptArrows.has(c.arrow) || returnedArrows.has(c.arrow))) && staysOnThread(v.ty, ctx)) ctx.keepsLocal = true;
          if (mode === "owned") {
            const record = storing ?? "";
            stores.set(b.decl, (stores.get(b.decl) ?? record) === record ? record : "");
            if (storing && !suspends) steady.push({ arg: e, decl: b.decl, result });
          }
          const spawning = spawnStack.at(-1);
          if (spawning && b.depth <= spawning.depth && v) markThreadInput(v.ty, b.decl, ctx);
          if (spawning && b.depth < spawning.depth) spawning.crossing.add(b.name);
          // A parameter captured by a thread is taken by value: the caller hands it over, no copy here.
          // So is one read by a returned function, which outlives the call.
          if (((spawning && b.depth <= spawning.depth) || closures.some(c => b.depth < c.depth && (returnedArrows.has(c.arrow) || keptArrows.has(c.arrow)))) &&
              b.param && !b.param.input && !b.param.fixed && b.param.mode === "ref" && !isCopy(b.param.ty)) {
            b.param.mode = "owned";
            changed = true;
          }
          for (const c of closures) if (b.depth < c.depth - 1) (outer.get(c.arrow) ?? outer.set(c.arrow, new Set()).get(c.arrow)!).add(b.name);
          uses.push(live => {
            if (live.has(b)) ctx.reused.add(e);
            live.add(b);
          });
          if (mode === "mut") {
            ctx.mutated.add(b.decl);
            const source = viewSources.get(b.decl);
            if (source) {
              ctx.mutated.add(source.decl);
              const param = source.param;
              if (param && !param.fixed && !param.input && param.mode !== "mut") {
                param.mode = "mut";
                changed = true;
              }
            }
          }
          if (mode === "owned") ctx.consumed.add(b.decl);
          if (mode === "mut") for (const closure of closures) {
            if (b.depth < closure.depth) {
              ctx.mutated.add(closure.arrow);
              const writes = ctx.writtenCaptures.get(closure.arrow) ?? new Set<object>();
              writes.add(b.decl);
              ctx.writtenCaptures.set(closure.arrow, writes);
            }
          }
          const p = b.param;
          if (p?.input?.name === "Fn" && mode === "owned") ctx.storedCallbackUses.set(e, p);
          if (p && mode === "owned" && (sig?.ret.name !== "Fn" || sig.ret.stored) && keepsFunction(p)) changed = true;
          if (mode === "owned" && b.decl && (b.decl as LetDecl).kind === "LetDecl" && (sig?.ret.name !== "Fn" || sig.ret.stored)) ctx.keptFunctions.add(b.decl);
          if (p?.mode && !p.input && !p.fixed && mode && mode !== "ref" && p.mode !== mode && p.mode !== "mut") {
            p.mode = mode;
            changed = true;
          }
          break;
        }
        case "ThisExpr":
          noteUse("this", "this", path, e.pos);
          if (!quiet) flow.read(e, path);
          quiet = false;
          if (mode === "mut") changedThis.add(e);
          if (mode === "mut" && sig && "receiver" in sig && sig.receiver === "ref") {
            sig.receiver = "mut";
            changed = true;
          }
          break;
        case "MemberExpr":
          if (resolveExcelRead(e, ctx) || resolveBrowserRead(e, ctx) || resolveGetter(e, ctx, inferType)) { visit(e, mode); break; }
          assertRecordValue(e, ctx);
          if (mode === "mut") refuseSharedChange(e, ctx);
          readsBorrow(e.object, e, ctx);
          if (isNonNull(e.object)) ctx.readInPlace.add(e.object);
          trail = [e.property, ...path];
          visit(e.object, mode === "mut" ? "mut" : "ref");
          break;
        case "IndexExpr":
          if (namedField(e, ctx)) { visit(e, mode); break; }
          assertRecordValue(e, ctx);
          if (isNonNull(e.object)) ctx.readInPlace.add(e.object);
          readsBorrow(e.object, e, ctx);
          trail = [indexPart(e.index), ...path];
          visit(e.object, mode === "mut" ? "mut" : "ref");
          visit(e.index);
          break;
        case "ArrowExpr": {
          if (mode === "owned" && !returnedArrows.has(e) && !storedArrows.has(e)) keptArrows.add(e);
          // list.push(n => check(n)): the errors are those of the functions kept there.
          if (keptArrows.has(e) && !lentOut.has(e) && (!givenTo(e) || isStoredArrow(givenTo(e)))) {
            keepArrow(e, storedArrowSig(e));
            keep(e, storedArrowSig(e), true);
          }
          ctx.pushScope();
          depth++;
          closures.push({ arrow: e, depth });
          callbackDepth++;
          closed++;
          const takes = givenTo(e), waits = takes || givenOptional(e) ? 0 : 1;
          later += waits;
          if (takes) named.push({ sig: takes, later, closed });
          else if (storedArrows.has(e)) named.push({ sig: arrowSig(e), later });
          armDepth++;
          const outerArm = arrowArm;
          arrowArm = armDepth;
          e.params.forEach((p, i) => bind(p.name, p.type ? resolveType(p.type, ctx.types) : arrowTypes.get(e)?.[i] ?? UNKNOWN, p));
          flow.arrow(() => {
            if (e.body.kind === "Block") stmt(e.body);
            else { visit(e.body, "owned"); flow.arrowResult(e.body); }
          }, e.params.map(p => p.name), e);
          if (keptArrows.has(e) || storedArrows.has(e))
            uses.push(live => ctx.keptArrows.set(e, new Set([...live].map(b => (b as { name: string }).name).concat([...outer.get(e) ?? []]))));
          closures.pop();
          arrowArm = outerArm;
          armDepth--;
          if (takes || storedArrows.has(e)) named.pop();
          later -= waits;
          closed--;
          callbackDepth--;
          depth--;
          ctx.popScope();
          break;
        }
        case "AssignExpr":
          if (lowerUrlWrite(e, ctx) || lowerExcelWrite(e, ctx)) { visit(e, mode); break; }
          if (resolveSetter(e, ctx, inferType)) { visit(e, mode); break; }
          checkGetterUse(e, ctx, inferType);
          lowerRecordUpdate(e, ctx);
          if (e.target.kind === "Identifier" && e.op === "=") {
            const b = bindings.get(ctx.lookup(e.target.name)!), decl = b?.decl as LetDecl | undefined;
            if (b && decl?.kind === "LetDecl") {
              const source = sourceOf(e.value, ctx);
              ctx.reassigned.add(decl);
              if (source || isAlias(decl)) assigned.push({ decl, e, part: !!source });
              if (source && isAlias(decl)) {
                markAliasAssign(e);
                visit(e.value, "mut");
                // The borrow of the previous value ends here.
                uses.push(live => { live.delete(b); });
                lend(source, { name: decl.name, decl, path: source.path, loops: loopStack.length, binding: b, inLoops: new Set() });
                flow.rename(e.target.name, e.value);
                break;
              }
            }
          }
          assigning = e.target.kind === "Identifier";
          quiet = e.op === "=";
          visit(e.target, "mut");
          assigning = quiet = false;
          // h = above(4): Rust accepts only the same function, whose errors h already has.
          const holder = e.target.kind === "Identifier" ? heldFunction(bindings.get(ctx.lookup(e.target.name)!)?.decl) : undefined;
          if (holder) making.add(e.value);
          else if (e.op === "=") expects(e.value, inferType(e.target, ctx));
          visit(e.value, e.op === "=" ? "owned" : "ref");
          if (holder && madeBy(e.value, ctx) && madeBy(e.value, ctx) !== holder) site({}, "value", e.pos, madeBy(e.value, ctx));
          flow.assign(e.target, e.value, e.op, e.pos);
          if (throwsRangeError(e, ctx)) site(e, "builtin", e.pos);
          break;
        case "ConditionalExpr":
          visit(e.test);
          branches([() => visit(e.then, "owned"), () => visit(e.else, "owned")]);
          break;
        case "BinaryExpr":
          refuseNullTest(e, ctx);
          if (presentAnd(e, ctx)) { visit(e, mode); break; }
          if (isDefaulted(e)) {
            checkDefaulted(e, mode);
            visit(e.left, "mut");
            visit(e.right, "owned");
            break;
          }
          if (e.op === "&&" || e.op === "||") {
            const test = tagBranches(e, ctx);
            const variant = test?.then ?? test?.otherwise;
            if (test && variant) {
              visit(e.left);
              const n = typeNarrowing(test.access.object, test.access, variant, ctx);
              branches([() => withNarrowing(n, ctx, () => visit(e.right)), () => {}]);
              break;
            }
          }
          if (e.op === "??" || isValueOr(e, ctx)) {
            visit(e.left, "owned");
            branches([() => visit(e.right, "owned"), () => {}]);
          } else {
            if (e.op === "===" || e.op === "!==") wantTexts([e.left, e.right], ctx);
            visit(e.left);
            visit(e.right);
            if (throwsRangeError(e, ctx)) site(e, "builtin", e.pos);
            if (e.op === "+") for (const [text, value] of [[e.left, e.right], [e.right, e.left]] as const)
              if (isString(inferType(text, ctx))) converted(value);
          }
          break;
        case "UnaryExpr": visit(e.operand, e.op === "delete" ? "mut" : undefined); break;
        case "CastExpr": visit(e.value, isTypedValue(e, ctx) ? "owned" : isErrorCast(e, ctx) ? mode : !isNonNull(e) ? undefined : mode === "mut" ? "mut" : ctx.readInPlace.has(e) ? "ref" : "owned"); break;
        case "NewExpr":
        case "CallExpr": {
          lowerUrlNew(e, ctx);
          checkGetterUse(e, ctx, inferType);
          if (mode === "ref" && e.kind === "CallExpr") wantLentMethod(e, ctx);
          // dotenv.config({ path }) reads its options (dotenv.ts).
          const options = e.kind === "CallExpr" ? dotenvOptions(e) : undefined;
          if (options) {
            options.forEach(value => visit(value, "ref"));
            break;
          }
          // `m.set(k, (m.get(k) ?? 0) + 1)` becomes `*m.entry(k).or_insert(0) += 1`: the key is used once.
          // Object.assign(target, ...sources) modifies its target (records.ts).
          const assigned = e.kind === "CallExpr" ? assignedTarget(e, ctx) : undefined;
          if (assigned) {
            visit(assigned.target, "mut");
            flow.contents(assigned.target, e.pos);
            assigned.sources.forEach(s => s.kind === "ObjectExpr" ? visit(s) : visit(s, "ref"));
            break;
          }
          const update = e.kind === "CallExpr" ? entryUpdate(e, ctx) : undefined;
          if (update) {
            visit(update.map, "mut");
            visit(update.key, "owned");
            visit(update.delta);
            break;
          }
          markCopied(e, ctx);
          const from = e.kind === "CallExpr" ? arrayFrom(e, ctx) : undefined;
          if (from) {
            const source = iterSource(from, ctx);
            markIterated(source, ctx);
            if (source?.kind === "iterator") {
              visit(from, iteratorMode(from, ctx));
              break;
            }
          }
          // last(xs).n = 9: the function lends its result for writing (mutableReturns.ts).
          if (e.kind === "CallExpr" && mode === "mut") {
            const written = writeThroughCall(e, ctx);
            if (written.other) analyzeAgain(written.other.program, written.other.ctx);
            if (written.changed) changed = true;
          }
          const fn = e.kind === "NewExpr" ? ctx.types.get(e.className)?.ctor ?? urlConstructor(e, ctx) : callSig(e, ctx);
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier" &&
              ctx.fns.has(e.callee.name) && ctx.lookup(e.callee.name)) ctx.shadowedFunctions.add(e.callee);
          // Recorded after the arguments: the error happens once they are evaluated.
          let writesReceiver = false;
          let failing: [ErrorSite["kind"], FnSig?] | undefined;
          if (e.kind === "NewExpr" && fn && !urlNewType(e, ctx)) failing = ["method", fn];
          // Promise.all(items.map(async ...)): the errors of the arrow are those of the join (promiseErrors.ts).
          const joins = e.kind === "CallExpr" && isPromiseAll(e, ctx) && e.args[0]?.kind === "CallExpr" ? e.args[0].args[0] : undefined;
          if (joins?.kind === "ArrowExpr" && joins.async) failing = ["call", joinArrow(joins)];
          // new RegExp(text): a SyntaxError when the pattern is translated at run time (regexNew.ts).
          if (e.kind === "NewExpr" && regExpNewFails(e, ctx)) failing = ["builtin"];
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && !ctx.lookup(e.callee.name)) {
            const name = e.callee.name;
            const imported = ctx.importedFns.get(name);
            if ((name.startsWith("auth:") && name !== "auth:uuid") || imported?.source === "node:fs/promises" || (name === "fetch" && ctx.unbound(name))) failing = ["builtin"];
            else if (ctx.fns.has(name) && !ctx.isForeign(name) && !ctx.fns.get(name)!.ret.generatorName) failing = ["call", ctx.fns.get(name)];
          }
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier") {
            const bound = bindings.get(ctx.lookup(e.callee.name)!);
            const decl = bound?.decl as Partial<LetDecl> | undefined;
            if (callbackOf(bound?.param)) failing = ["call", callbackOf(bound?.param)];
            if (decl?.kind === "LetDecl" && decl.init?.kind === "ArrowExpr") failing = givenTo(decl.init) ? ["call", givenTo(decl.init)] : ["arrow", arrowSig(decl.init)];
            else if (heldFunction(decl)) failing = ["call", heldFunction(decl)];
            const place = ctx.lookup(e.callee.name)?.ty, held = place && optionOf(place);
            if (!failing && held?.name === "Fn" && (held.stored || (decl?.kind === "LetDecl" && !held.asyncFn))) failing = [held.stored ? "call" : "arrow", shapeOf(held)];
            if (bound) leaving(bound);
            // A callback that a stored function calls is kept with it: the caller gives it in a box.
            if (bound?.param && optionOf(bound.param.ty).name === "Fn") {
              if ((sig?.ret.name !== "Fn" || sig.ret.stored) && closures.some(c => bound.depth < c.depth && keptArrows.has(c.arrow)) && keepsFunction(bound.param)) {
                if (bound.param.mode && !bound.param.fixed) bound.param.mode = "owned";
                changed = true;
              }
              uses.push(live => { live.add(bound); });
            }
          }
          if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr") {
            const { object, property } = e.callee;
            if (callbackDepth && property === "try") fail("propagation is not allowed in an arrow function", e.pos);
            if (checking && property === "try") fail("propagation is not allowed in a contract", e.pos);
            const recvTy = inferType(object, ctx);
            if (property === "next" && recvTy.generatorName) failing = ["call", ctx.fns.get(recvTy.generatorName)];
            if ((object.kind === "Identifier" && object.name === "JSON" && ctx.unbound("JSON") && property === "parse") ||
                (recvTy.name === HASH.name && (property === "digest" || property === "update")) ||
                (recvTy.name === RESPONSE.name && property === "json") ||
                ((recvTy.name === PG_POOL.name || recvTy.name === PG_CLIENT.name) && (property === "query" || property === "connect")))
              failing = ["builtin"];
            else {
              const staticOwner = object.kind === "Identifier" && !ctx.lookup(object.name) && ctx.types.has(object.name) ? object.name : undefined;
              const owner = object.kind === "ThisExpr" ? ctx.currentClass : ctx.types.get(staticOwner ?? recvTy.name);
              const method = owner?.methods.get(property) ?? heldMethod(recvTy, property, ctx);
              const outer = !method && object.kind === "Identifier" && !ctx.lookup(object.name) ? ctx.namespaces.get(object.name)?.functions.get(property) : undefined;
              if (method) failing = ["method", method];
              else if (outer) failing = ["call", outer];
            }
            // res.status(...), res.json(...) in a middleware: the reply of the request, a &mut ExpressResponse.
            // `p.add(x)` after `p !== undefined`: a method of the class that p holds, not Set.add.
            const held = heldMethod(recvTy, property, ctx);
            const mut = (hasMutableNext(recvTy, ctx) && readsIterator(recvTy, property, ctx)) || (fn && "receiver" in fn ? fn.receiver === "mut" : held?.receiver === "mut" || (mutators.has(property) && !held && recvTy.name !== "Mutex" && !isSyncType(recvTy) && !isSharedType(recvTy)) ||
              (isResponse(recvTy) && RESPONSE_METHODS.has(property)) || dateSetter(recvTy, property) ||
              (recvTy.name === "RustTsArena" && (property === "alloc" || property === "reset")) ||
              (recvTy === DATA_VIEW && property.startsWith("set"))) || (mode === "mut" && chosenPlace(e, ctx));
            readsBorrow(object, e, ctx);
            if (isNonNull(object)) ctx.readInPlace.add(object);
            // Joining a thread consumes its handle.
            const consumes = consumingMethods.has(property) || wrapperConsumes(recvTy, property) || syncConsumes(recvTy, property) || (property === "join" && recvTy.name === "JoinHandle") ||
              (property === "release" && recvTy.name === PG_CLIENT.name);
            writesReceiver = !!mut;
            visit(object, mut ? "mut" : consumes ? "owned" : "ref");
          }
          // button.onClick(3), handlers[0](x): the function that the place holds (storedErrors.ts).
          const callee = !failing && e.kind === "CallExpr" ? maybeStoredCallee(e, ctx) : undefined, holds = shapeOf(callee);
          if (holds) failing = [callee!.stored ? "call" : "arrow", holds];
          if (e.kind === "CallExpr" && e.callee.kind !== "Identifier" && e.callee.kind !== "MemberExpr" && storedCallee(e, ctx)) {
            if (isNonNull(e.callee)) ctx.readInPlace.add(e.callee);
            visit(e.callee, "ref");
          }
          noteSelfArgs(e, fn, ctx);
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === "String" && ctx.unbound("String") && e.args[0]) converted(e.args[0]);
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier") {
            lendSlices(e.args, fn, e.callee.name, ctx);
            noteImplArgs(e, a => a.kind === "Identifier" ? bindings.get(ctx.lookup(a.name)!)?.param : undefined, ctx);
          }
          const consumesArg = e.kind === "CallExpr" && (
            (e.callee.kind === "Identifier" && e.callee.name === "drop" && ctx.unbound("drop")) ||
            (e.callee.kind === "Identifier" && ctx.unbound(e.callee.name) && ["Some", "Ok", "Err"].includes(e.callee.name)) ||
            (e.callee.kind === "MemberExpr" && movesArguments(e.callee.property) && inferType(e.callee.object, ctx).name === "Vec") ||
            consumesCollectionArgs(e, ctx)
          );
          const held: object[] = [];
          // spawn(() => ...): which captured variables are used again after the call or by the next iteration.
          const spawn = e.kind === "CallExpr" && isSpawn(e, ctx) ? { call: e, crossing: new Set<string>() } : undefined;
          if (spawn && e.args[0]?.kind === "ArrowExpr") {
            const spawnDepth = depth;
            spawnStack.push({ depth: spawnDepth, crossing: spawn.crossing });
          }
          if (settles(e, ctx)) visit((e as CallExpr).callee, "ref");
          const locale = localeCall(e, ctx) ?? numberFormatCall(e, ctx) ?? textOrderCall(e, ctx);
          locale?.reads.forEach(x => visit(x, "ref"));
          if (!locale) e.args.forEach((a, i) => {
            // ws.on(event, listener): the listener's parameters have their declared types (see ws.ts).
            // button.onClick(f), list.push(f): the function is stored (storedFunctions.ts).
            const kept = a.kind === "ArrowExpr" ? keptParam(e, i, consumesArg, fn, ctx) : undefined;
            if (kept) arrowTypes.set(a, kept.args);
            const place = fn?.params[i], placed = place && (place.input ?? place.ty);
            if (placed?.name === "Fn" && !placed.stored) lentOut.add(a);
            const list = consumesArg && !place && e.kind === "CallExpr" && e.callee.kind === "MemberExpr" ? inferType(e.callee.object, ctx) : undefined;
            expects(a, place ? (callbackOf(place) || lentOut.has(a) ? undefined : placed) : list?.args.at(-1));
            // apply(n => check(n)): the errors of the arrow function are those of the parameter (callbackParams.ts).
            const target = failing && (failing[0] === "call" || failing[0] === "method") ? declared(failing[1]!) : undefined;
            const takes = callbackOf(target?.params[i]);
            const takenTypes = takes && (e.kind === "CallExpr" || !ctx.types.get(e.className)?.typeParams?.length) ? fn?.params[i]?.ty.args.slice(0, -1) : undefined;
            giveOptional(a, target?.params[i]);
            if (a.kind === "ArrowExpr") {
              if (!isJoined(a)) giveArrow(a, takes);
              if (takenTypes) arrowTypes.set(a, takenTypes);
            }
            if (a.kind === "ArrowExpr" && !kept && e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && !isWs(inferType(e.callee.object, ctx))) {
              const item = inferType(e.callee.object, ctx).args[0] ?? UNKNOWN;
              ctx.pushScope();
              depth++;
              callbackDepth++;
              armDepth++;
              const method = e.callee.property;
              const list = inferType(e.callee.object, ctx);
              const given = givenTo(a);
              const closes = !given && loopCallback(method, list, a) ? 0 : 1, waits = given || givenOptional(a) || runsNow(list) ? 0 : 1;
              closed += closes;
              later += waits;
              if (given) named.push({ sig: given, later, closed });
              const types = given && !isJoined(a) ? takenTypes ?? [] : method === "reduce" || method === "reduceRight" ? [accumulatorType(e, item, ctx), item, I32]
                : method === "sort" || method === "toSorted" ? [item, item] : regexCallbackTypes(e, ctx) ?? textCallbackTypes(e, ctx) ?? collectionCallbackTypes(e, ctx) ?? [item, I32];
              a.params.forEach((p, j) => bind(p.name, types[j] ?? UNKNOWN, p));
              const element = a.params[method === "reduce" || method === "reduceRight" ? 1 : 0];
              if (element && (!given || isJoined(a))) flow.rename(element.name, e.callee.object, true);
              const outside = predicate;
              const outerArm = arrowArm;
              arrowArm = armDepth;
              predicate = !given && isPredicate(method, list) ? callbackDepth : 0;
              if (predicate && a.body.kind !== "Block") a.body = testedValue(a.body, ctx);
              flow.callback(a, () => {
                if (a.body.kind === "Block") return void stmt(a.body);
                visit(a.body, "owned");
                if (method === "map") flow.arrowResult(a.body);
              });
              predicate = outside;
              arrowArm = outerArm;
              armDepth--;
              if (given) named.pop();
              later -= waits;
              closed -= closes;
              callbackDepth--;
              depth--;
              ctx.popScope();
              return;
            }
            const passing = consumesArg ? "owned" : fn?.params[i]?.mode;
            const from = a.kind === "Identifier" ? bindings.get(ctx.lookup(a.name)!)?.param : undefined;
            if (convertsForCallback(a, inferType(a, ctx), fn?.params[i]?.exact, !!from && from.mode !== "owned")) {
              visit(a, "owned");
              return;
            }
            storing = passing === "owned" && a.kind === "Identifier" && e.kind === "CallExpr" ? factoryRecord(e, ctx) : undefined;
            if (a.kind === "Identifier" && e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && (ctx.lookup(a.name) ? heldFunction(bindings.get(ctx.lookup(a.name)!)?.param ?? bindings.get(ctx.lookup(a.name)!)?.decl) : ctx.fns.has(a.name)) &&
                loopCallback(e.callee.property, inferType(e.callee.object, ctx), a)) called = a;
            // xs.sort(compare): called now, by a method that cannot stop.
            if (!called && !consumesArg && a.kind === "Identifier" && e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && runsNow(inferType(e.callee.object, ctx))) renamed = a;
            giving = takes && { arg: a, to: takes };
            // apply(make()): the errors of the function made are those of the parameter.
            const makes = takes && a.kind === "CallExpr" ? takes : undefined;
            if (makes) making.add(a);
            visit(a, passing);
            called = giving = renamed = undefined;
            const boxed = takes && a.kind !== "Identifier" && a.kind !== "ArrowExpr" ? boxedShape(inferType(a, ctx)) : undefined;
            const made = takes && (boxed ?? (makes && madeBy(a, ctx)));
            if (made) {
              giving = { arg: a, to: takes };
              give({}, "given", a.pos, made);
              giving = undefined;
            }
            storing = undefined;
            // A shared reference remains live through evaluation of sibling arguments.
            if (passing === "ref" || (passing === "mut" && lentParts.size)) {
              let base = a;
              while (base.kind === "MemberExpr") base = base.object;
              const v = base.kind === "Identifier" && ctx.lookup(base.name);
              const b = v && bindings.get(v);
              if (b) held.push(b);
            }
          });
          if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.object.kind === "Identifier" && e.callee.object.name === "console") holdPrinted(e.args);
          if (held.length) uses.push(live => held.forEach(b => live.add(b)));
          // Inspect liveness after the call, before adding temporary argument borrows.
          if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && fn) {
            for (const arg of e.args) {
              if (arg.kind !== "Identifier") continue;
              const v = ctx.lookup(arg.name);
              const b = v && bindings.get(v);
              if (b && !suspends) steady.push({ arg, decl: b.decl, result });
              if (b && depth === b.depth) uses.push(live => {
                if (!live.has(b)) ctx.lastCallInputs.add(arg);
              });
            }
          }
          if (spawn && e.args[0]?.kind === "ArrowExpr") {
            spawnStack.pop();
            const call = spawn.call as CallExpr;
            uses.push(live => ctx.spawns.set(call, { live: new Set([...live].map(b => (b as { name: string }).name)), crossing: spawn.crossing }));
          }
          if (e.kind === "CallExpr") flow.call(e, fn, writesReceiver, consumesArg);
          if (!failing && (throwsRangeError(e, ctx) || filesFail(e))) failing = ["builtin"];
          if (failing) site(e, failing[0], e.pos, failing[1]);
          // list.push(make()): the function made by the call is kept.
          const made = e.kind === "CallExpr" ? madeBy(e, ctx) : undefined;
          if (made && !making.has(e) && mode === "owned" && !givenOptional(e) && !lentOut.has(e)) keep(e, made, false, inferType(e, ctx));
          else if (made && !making.has(e)) site({}, givenOptional(e) ? "kept" : "value", e.pos, made);
          break;
        }
        case "MatchExpr": {
          const t = matchSubjectType(e, ctx);
          visit(e.subject, t.name === "String" || (isLikeMatch(e) && e.subject.kind !== "ArrayExpr") ? "ref" : "owned");
          armDepth++;
          branches(e.arms.map(arm => () => {
            ctx.pushScope();
            const p = patternLeaf(arm.pattern); // `Ok(Some(n))`: n (matchPatterns.ts)
            if (p.kind === "ShapePattern") for (const b of shapeBindings(p, t, ctx)) bind(b.name, b.info.ty, { ...b });
            else if ("binding" in p && p.binding) bind(p.binding, patternBindingType(arm.pattern, t), p);
            if (arm.guard) visit(arm.guard);
            if (arm.body.kind === "Block") stmt(arm.body);
            else visit(arm.body, mode);
            ctx.popScope();
          }));
          armDepth--;
          break;
        }
      }
    }
    // A statement list; a destructuring `let` remembers the statements after it.
    function each(list: Stmt[]): void {
      const depth = ctx.narrowings.length;
      for (let i = 0; i < list.length; i++) {
        // `if (typeof x === "number")`: the branch that runs takes the place of the if (typeofCheck.ts).
        narrowCells(list[i], list.slice(i + 1), ctx);
        foldTypeofIf(list, i, ctx, typeofRead);
        // `if (typeof id === "string") return ...;` narrows the code after it (primitiveUnions.ts).
        mergeTypeofExit(list, i, ctx);
        if (!armDepth || armDepth === arrowArm) mergeTagExit(list, i, ctx);
        const s = list[i];
        if (!s) break;
        if (s.kind === "LetDecl" || s.kind === "IfStmt" || s.kind === "ExprStmt") ctx.following.set(s, list.slice(i + 1));
        stmt(s);
        const next = assignedTag(s, ctx);
        if (next?.variant) {
          const n = typeNarrowing(next.access.object, next.access, next.variant, ctx);
          if (n) ctx.narrowings.push(n);
        }
      }
      ctx.narrowings.length = depth;
    }
    function stmt(s: Stmt): void {
      switch (s.kind) {
        case "LoopStmt":
        case "ForOfStmt": {
          ctx.pushScope();
          if (s.kind === "LoopStmt" && s.init) stmt(s.init);
          const source = s.kind === "ForOfStmt" ? iterSource(s.iterable, ctx, s.delegate) : undefined;
          markIterated(source, ctx);
          if (s.kind === "ForOfStmt" && source?.type.generatorName)
            site(s, "call", s.pos, ctx.fns.get(source.type.generatorName));
          else if (s.kind === "ForOfStmt" && source?.kind === "iterator") {
            const next = ctx.types.get(source.type.name)?.methods.get("next");
            if (next) site(s, "implicit", s.pos, next);
          }
          const item = source?.item ?? UNKNOWN;
          // Loop variables, with the declaration that records their mutation.
          const vars: [string, Ty, object][] = s.kind !== "ForOfStmt" ? []
            : s.pattern ? patternTypes(s.pattern, item, ctx).map(([b, t]) => [b.name, t, b])
            : [[s.name, item, s]];
          // for await takes the stream: its values are read once (asyncStreams.ts).
          // A class iterator advances as it is read: it is borrowed mutably (classIterators.ts).
          // yield* of an async generator (asyncGenerators.ts).
          if (s.kind === "ForOfStmt" && s.delegate && source?.kind === "stream") s.await = true;
          if (s.kind === "ForOfStmt") {
            const forwards = s.delegate && source?.type.name === ASYNC_EXCHANGE;
            visit(s.iterable, forwards ? "mut" : s.await ? "owned" : iteratorMode(s.iterable, ctx));
          }
          depth++;
          loopStack.push(s);
          branches([() => {
            if (s.kind === "ForOfStmt") {
              vars.forEach(([name, t, decl]) => bind(name, t, decl));
              if (!s.pattern) flow.rename(s.name, source?.collection, true);
            } else if (s.test) visit(s.test);
            const tag = s.kind === "LoopStmt" && s.test ? tagBranches(s.test, ctx) : undefined;
            const narrowed = tag?.then ? typeNarrowing(tag.access.object, tag.access, tag.then, ctx) : undefined;
            withNarrowing(narrowed, ctx, () => {
              stmt(s.body);
              if (s.kind === "LoopStmt" && s.update) visit(s.update);
            });
          }, () => {}], true);
          loopStack.pop();
          depth--;
          ctx.popScope();
          // Elements modified in place: the collection is borrowed mutably.
          if (s.kind === "ForOfStmt" && s.mutable && source &&
              vars.some(([, t, decl]) => ctx.mutated.has(decl) && !isCopy(t) && !isString(t))) visit(source.collection, "mut");
          break;
        }
        case "Block": ctx.pushScope(); each(s.body); ctx.popScope(); break;
        case "LetDecl": {
          if (s.init?.kind === "CallExpr" && s.init.callee.kind === "MemberExpr" &&
              s.init.callee.property === "subarray" && s.init.callee.object.kind === "Identifier") {
            const source = ctx.lookup(s.init.callee.object.name);
            const binding = source && bindings.get(source);
            if (binding && source.ty.name === "Vec") viewSources.set(s, binding);
          }
          const bytes = dataViewSource(s.init, ctx);
          if (bytes) {
            const binding = bindings.get(ctx.lookup(bytes.name)!);
            if (binding) viewSources.set(s, binding);
          }
          const place = s.pattern && s.init && ["Identifier", "MemberExpr", "IndexExpr", "ThisExpr"].includes(s.init.kind);
          if (s.init?.kind === "ObjectExpr" && s.type?.kind === "TypeRef" && !s.mutable) literalOf.set(s.init, s.type.name);
          const outer = result;
          result = s.mutable ? undefined : s;
          if (s.init?.kind === "ArrowExpr") storedArrows.add(s.init);
          nameArrow(s);
          if (s.init && leaves(s)) returnedArrows.add(s.init);
          if (s.init && !s.pattern) making.add(s.init);
          const source = s.init && !s.pattern && s.mutable && !s.using ? sourceOf(s.init, ctx) : undefined;
          const alias: Alias | undefined = source && isAlias(s) ? { name: s.name, decl: s, path: source.path, loops: loopStack.length, inLoops: new Set() } : undefined;
          if (source) candidates.push({ decl: s, init: s.init!, local: source.root === s.init && s.init!.kind === "Identifier" && !bindings.get(ctx.lookup(s.init!.name)!)?.param });
          else if (s.init && s.mutable && !s.pattern && mayShare(s.init, ctx)) unsure.push(s);
          renamed = s.init?.kind === "Identifier" ? s.init : undefined;
          if (s.init && s.type && (s.init.kind !== "NewExpr" || s.init.className === "Map") && s.init.kind !== "ArrowExpr") expects(s.init, resolveType(s.type, ctx.types));
          else if (s.init?.kind === "NewExpr" && s.init.className === "Map") expects(s.init, inferType(s.init, ctx));
          if (s.init) visit(s.init, alias ? "mut" : place ? "ref" : "owned");
          if (alias) uses.push(live => { if (alias.binding) live.delete(alias.binding); });
          if (!s.pattern) holdFunction(s, madeBy(s.init, ctx));
          result = outer;
          let t = bytes ? DATA_VIEW : s.type ? resolveType(s.type, ctx.types) : s.init ? inferType(s.init, ctx) : UNKNOWN;
          if (s.type && s.init && hasMutableNext(t, ctx)) {
            const source = inferType(s.init, ctx);
            if (source.generatorName && source.name === t.name) t = { ...t, generatorName: source.generatorName };
          }
          if (s.pattern) patternTypes(s.pattern, t, ctx).forEach(([b, bt]) => bind(b.name, bt, b));
          else bind(s.name, t, s);
          if (alias) flow.rename(s.name, s.init);
          // A value that is put back where it was is up to date again.
          else if (!s.pattern) flow.declare(s.name, s.mutable && storedBack(s, ctx) ? undefined : s.init);
          if (alias && source) {
            alias.binding = bindings.get(ctx.lookup(s.name)!);
            lend(source, alias);
          }
          break;
        }
        case "ThrowStmt":
        case "ReturnStmt":
          if (s.kind === "ReturnStmt" && s.value && predicate && predicate === callbackDepth) s.value = testedValue(s.value, ctx);
          if (s.kind === "ThrowStmt") {
            visit(s.message, s.rethrow ? "owned" : "ref");
            if (!s.exit) site(s, s.rethrow ? "rethrow" : "throw", s.pos);
          } else if (s.value?.kind === "ArrowExpr" && (closures.length || !(sig?.ret.asyncFn || sig?.ret.stored))) {
            returnedArrows.add(s.value);
            giveReturned(s.value, closures.length ? undefined : sig?.returns);
            visit(s.value, "owned");
          } else if (s.value && sig?.returns && !closures.length) {
            const to = sig.returns, parts = returnedParts(s.value);
            for (const part of parts) {
              giveReturned(part, to);
              if (part.kind === "ArrowExpr") returnedArrows.add(part);
              if (part.kind === "Identifier" && markLeaving(bindings.get(ctx.lookup(part.name)!)?.decl)) changed = true;
            }
            if (parts.length === 1) {
              giving = { arg: s.value, to };
              making.add(s.value);
            }
            visit(s.value, "owned");
            const made = parts.length === 1 ? madeBy(s.value, ctx) : undefined;
            if (made) {
              giving = { arg: s.value, to };
              give({}, "given", s.value.pos, made);
            }
            giving = undefined;
          } else if (s.value) {
            if (!closures.length && sig) expects(s.value, sig.ret);
            visit(s.value, lentForWriting(s.value) ? "mut" : "owned");
          }
          // A throw caught here goes on in the catch block.
          if (!armDepth && s.kind === "ReturnStmt" && s.value) flow.result(s.value);
          else if (armDepth && s.kind === "ReturnStmt" && s.value) flow.arrowResult(s.value);
          if (!armDepth && !(s.kind === "ThrowStmt" && ctx.errors.byNode.get(s)?.target === "try")) {
            // A return runs the finally blocks around it first.
            const pending = tries.filter(t => t.finally && t.depth === callbackDepth).map(t => t.entry);
            if (!pending.length) flow.leave("return");
            uses.push(live => {
              live.clear();
              for (const b of liveOnExit) live.add(b);
              for (const entry of pending) for (const b of entry) live.add(b);
            });
          }
          break;
        case "LoopControl": if (!armDepth) flow.leave(s.op, s.levels); break;
        case "ExprStmt":
          if (lowerParamsLoop(s, ctx) || lowerExcelLoop(s, ctx)) { stmt(s); break; }
          flow.unused(s.expr); ctx.readInPlace.add(s.expr); visit(s.expr); break;
        // A yielded value goes to the loop that reads the stream.
        case "YieldStmt": visit(s.value, "owned"); break;
        case "TryStmt": {
          // The catch block may run after any part of the try block: what it uses stays alive there.
          const entry = new Set<object>();
          tries.push({ node: s, depth: callbackDepth, closed, entry, finally: !!s.finalizer });
          stmt(s.block);
          tries.pop();
          // The walk is backward: the catch or finally block is seen before the try block.
          const parent = uses;
          uses = [];
          ctx.pushScope();
          if (s.handler && s.param) bind(s.param, ERROR, s);
          stmt((s.handler ?? s.finalizer)!);
          ctx.popScope();
          const clause = uses.reverse();
          uses = parent;
          const handled = !!s.handler;
          uses.push(live => {
            const start = new Set(live);
            for (const use of clause) use(start);
            entry.clear();
            for (const b of start) entry.add(b);
            // After a catch block, either path may have run; after a finally block, it always ran.
            if (!handled) live.clear();
            for (const b of start) live.add(b);
          });
          // After the finally block, the error goes on.
          if (s.finalizer) site(s, "finally", s.pos);
          break;
        }
        case "SwitchStmt": {
          visit(s.subject);
          // `switch (s.kind)`: a case with one label sees the fields of its variant.
          const access = tagAccess(s.subject, ctx);
          if (access) ctx.unionSwitches.set(s, access.union);
          const paths = s.cases.map(c => () => {
            ctx.pushScope();
            const test = c.tests.length === 1 ? c.tests[0] : undefined;
            const narrowing = access && test ? typeNarrowing(access.object, access, variantOf(access, test), ctx) : undefined;
            withNarrowing(narrowing, ctx, () => each(c.body));
            ctx.popScope();
          });
          branches(switchCovers(s, ctx) ? paths : [...paths, () => {}]);
          break;
        }
        case "IfStmt":
          narrowCells(s, [], ctx);
          // `else if (typeof x === "string")` decided at compile time: the else becomes its branch.
          for (let decided = s.else?.kind === "IfStmt" ? typeofBranch(s.else, ctx) : undefined; decided && "branch" in decided;
            decided = s.else?.kind === "IfStmt" ? typeofBranch(s.else, ctx) : undefined) {
            typeofRead(s.else!.kind === "IfStmt" ? s.else!.test : s.test);
            s.else = decided.branch ?? undefined;
          }
          visit(s.test);
          {
            const test = tagBranches(s.test, ctx);
            const yes = test?.then && typeNarrowing(test.access.object, test.access, test.then, ctx);
            const no = test?.otherwise && typeNarrowing(test.access.object, test.access, test.otherwise, ctx);
            branches([() => withNarrowing(yes, ctx, () => stmt(s.then)), () => { if (s.else) withNarrowing(no, ctx, () => stmt(s.else!)); }]);
          }
          break;
      }
    }
    for (const p of sig?.params ?? []) {
      if (p.defaultValue) visit(p.defaultValue, "owned");
    }
    const contracts = body[0]?.kind === "Block" && sig ? body[0].contracts ?? [] : [];
    checking = true;
    for (const c of contracts) {
      if (c.kind === "requires") visit(c.condition);
    }
    const entry = uses;
    uses = [];
    for (const c of contracts) {
      if (!c.result) continue;
      ctx.pushScope();
      bind(c.result.name, sig!.ret, c.result);
      visit(c.condition);
      // A check may inspect an owned result, but it must still be returned.
      const result = bindings.get(ctx.lookup(c.result.name)!)!;
      liveOnExit.add(result);
      ctx.popScope();
    }
    for (const use of uses.reverse()) use(liveOnExit);
    uses = entry;
    checking = false;
    each(body);
    flow.enter(sig?.params ?? [], cls);
    flows.push(() => flow.check());
    const live = new Set(liveOnExit);
    for (const use of uses.reverse()) use(live);
    for (const { decl, init, local } of candidates) {
      if (!inPlace.has(decl) || isAlias(decl) || storedBack(decl, ctx) || (local && !ctx.reused.has(init))) continue;
      if (suspends) lostAlias(decl.name, decl.pos);
      markAlias(decl);
      changed = true;
    }
    for (const decl of unsure) if (inPlace.has(decl) && !storedBack(decl, ctx)) lostAlias(decl.name, decl.pos);
    for (const { decl, e, part } of assigned) {
      if (!inPlace.has(decl) || (isAlias(decl) ? part : e.value.kind === "Identifier" && !ctx.reused.has(e.value))) continue;
      lostAlias(decl.name, e.pos);
    }
    for (const { alias, loops, source, pos } of loopUses) if (loops.some(l => alias.inLoops.has(l))) conflicts.push({ source, alias, pos });
    if (conflicts[0]) usedWhileLent(conflicts[0].source, conflicts[0].alias.name, conflicts[0].pos);
    ctx.popScope();
    ctx.popScope();
    ctx.currentClass = undefined;
    leaveGenerics(typeParams, ctx);
  }
}
