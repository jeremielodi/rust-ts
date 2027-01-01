import { jumpsOut } from "../labels.js";
import { readGetters } from "./getters.js";
import { layoutAttribute } from "../layout.js";
import { checkContractPurity } from "./contractPurity.js";
import { checkTraits } from "./traits.js";
import { collectBlankets, emitBlanket } from "./blankets.js";
import { emitStandardTraits, standardTraits } from "./standard.js";
import { arithmeticImpls, discoverAllOperators, emitIndexImpls } from "./operators.js";
import { checkDisposableClone, checkUsing, declaresDispose, DISPOSE, emitDropImpl } from "./dispose.js";
import { arenaRuntime } from "./arenas.js";
import { processOutput } from "./processes.js";
import { forEachNode } from "./lending.js";
import { DATA_VIEW, emitDataViewLet, viewParam } from "./binaryData.js";
import { emitViewLet } from "./views.js";
import { declareOperators, discoverOperatorInterfaces, emitIndexSetter, isIndexSetter, takeOperatorInterfaces } from "./operatorInterfaces.js";
import { discoverIterators, emitIteratorImpl, hasMutableNext, isIteratorNext, iteratorForOf, takeIteratorProtocol } from "./classIterators.js";
import { emitTypeofMatch } from "./primitiveUnions.js";
import { beginBounds, enterGenerics, finishBounds, genericList, leaveGenerics, methodSig, requireBound } from "./generics.js";
import { boundText } from "./boundArgs.js";
import { emitFromImpl } from "./wrapperMethods.js";
import { isSequence } from "../expressionStatements.js";
import { lazyForOf } from "./lazyChains.js";
import { emitAssignImpls } from "./assignOperators.js";
import { closedBounds, holdsClosed } from "./closedTraits.js";
import { lentSlice, sliceParam } from "./lentSlices.js";
import { rowHeader } from "./iteration.js";
import { readIteratorResults } from "../iteratorResults.js";
import { generatorMethods, iteratedField, leavesEarly, shareGeneratorFields } from "./iterables.js";
import { closeStreams, findClosable, hasInlineYield } from "./generatorClose.js";
import { typeReceived } from "./sentValues.js";
import { emitGenerator, emitYield, streamLoop } from "./asyncStreams.js";
import { receiverHeader } from "./sync.js";
import { analyzeOwnership } from "./ownership.js";
import { tailValue } from "./fallibleCallbacks.js";
import { writeStored } from "./storedErrors.js";
import { callbackTy } from "./callbackParams.js";
import { emitReturnedFunction, leavingArrow, returnedTy } from "./returnedFunctions.js";
import { checkFallible, computesFields } from "./methodErrors.js";
import { lendBlankets, lentMethod } from "./lentReturns.js";
import { borrowedParam, borrowedReturnType, emitBorrowedLet, emitBorrowedReturn, inferBorrows, type BorrowedReturn } from "./borrows.js";
// Statement and declaration generation: functions, classes, interfaces, program.

import type { BindingPattern, Block, ClassDecl, Comment, Contract, EnumDecl, Expr, FieldDecl, FnDecl, ForOfStmt, InterfaceDecl, LetDecl, MethodDecl, Program, Stmt, SwitchCase, SwitchStmt, TryStmt, UnionDecl } from "../ast.js";
import { emitThrow, fallible, generatorOutput, passOn } from "./errors.js";
import { assignedTag, emitUnion, finishUnion, narrowArm, narrowedField, plainPattern, subjectCode, tagAccess, tagBranches, tagExits, readsPayload, unionInfo, varOf, variantOf, withNarrowing, writesTo, type TagAccess } from "./unions.js";
import { splitTrailing } from "../sourceComments.js";
import { applyComments, type CommentOptions } from "./comments.js";
import { isCollection } from "./collections.js";
import { parallelLoop, type ParallelLoop } from "./parallelArrays.js";
import { innerStarts, simpleStart, splitLoop } from "./fastForms.js";
import { Ctx, type EnumInfo, type FnSig, type MethodInfo, type TypeInfo, type ParamInfo, type VarInfo, fail, forEachExpr, mutators, rustName, switchCovers, variantName } from "./context.js";
import { ATOM, asStr, checkFieldValue, emitOwned, emitAssign, emitExpr, emitMatch, emitPanic, enumMember, enumVariant, inferType, rustStringLiteral, wrap } from "./expr.js";
import { usesBigInt } from "./bigInts.js";
import { boxedArrowType, emitStoredLet, holdsStored, keptArrow, returnedArrow, sentFunctions } from "./storedFunctions.js";
import { addErrorFields, errorInterfaceLine } from "./errorFields.js";
import { ERROR, F64, I32, PG_CLIENT, UNIT, UNKNOWN, asStored, containsTrait, holdsFunction, isBoxed, isCopy, isFloat, isInt, isKnown, isString, renderType, resolveType, setOrderedCollections, traitPath, ty, type Ty } from "./types.js";
import { constTextHeader, emitConstLet, lendConstTexts } from "./constTexts.js";
import { explicitDerives, fieldAttributes } from "./derives.js";
import { inferArrowResults, liftArrows } from "./topLevelArrows.js";
import { liftGeneratorExpressions } from "./generatorExpressions.js";
import { checkConstFunction } from "./constFunctions.js";
import { isAtomic } from "./syncTypes.js";
import { isThreadType } from "./threads.js";
import { iterSource, patternTypes, rustPattern, type IterSource } from "./iteration.js";
import { EXPRESS_RES, ROUTE_METHODS, allowList, isExpressCall, type ExpressApp, type Route, type Shared, type WsServer } from "./express.js";
import { WS_CLIENT, WS_EVENTS } from "./ws.js";
import { emitSocketServer } from "./socketIO.js";
import { emitClosure } from "./expr.js";
import { emitLayer } from "./expressLayers.js";
import { recordResult } from "./postgres.js";
import { emitStoreStatics, requestScope } from "./asyncLocal.js";
import { absentGuard, noneTest, presentBranch } from "./optional.js";
import { SKIP_UNDEFINED } from "./optionalOutput.js";
import { timerVariable, usesTimers, withTimerName } from "./timers.js";
import { callbackReturnCode, returnsEarly } from "./callbackReturns.js";
import { emitCondition, emitTagGuard, isTruthyCondition, letElseFilter, receiver, truthyBranch, absentValues, truthyGuard } from "./truthiness.js";
import { narrowAssigned, openFields, presentBranchFirst, splitBranch, splitGuard } from "./narrowing.js";
import { INCOMING } from "./expressRequest.js";
import { emitStaticLayer } from "./expressStatic.js";
import { emitHelmetLayer } from "./expressHelmet.js";
import { emitRateLimitStart, emitRateLimitStatics } from "./expressRateLimit.js";
import { emitUploadStatics, uploadParams } from "./expressMulter.js";
import { asyncPrefix, enterMethod, leaveMethod, methodAsync } from "./asyncMethods.js";
import { readPattern, unusedPattern } from "./patterns.js";
import { discoverLending, emitLentLet, emitLentReturn, lentLet, lentLoop, lentReturnType, lentType } from "./lending.js";
import { appliesKind, checkKinds, declareKinds, emitKind, isKindTy, kindArgument, kindBinding } from "./kinds.js";
import { indexedIterator } from "./arrayCopies.js";
import { closedMethod, closedUses, discoverClosedTraits, markClosedTrait, writeClosedTraits } from "./closedTraits.js";
import { refuseGenericObjects } from "./genericMethods.js";
import { operatorClauses } from "./operatorBounds.js";
import { writeClassClauses, writeTraitClauses } from "./operatorClasses.js";
import { namesProjection, projectionClauses } from "./projections.js";
import { discoverImplReturns } from "./implTrait.js";
import { boxInterfaceReturns } from "./interfaceFunctions.js";
import { markValues } from "./valueForms.js";
import { firstValue } from "./unreadFirstValues.js";
import { implArg } from "./implArgs.js";
import { selfViewMethods, supertraits } from "./selfViews.js";
import { aliasElse, emitAliasLet } from "./mutableAliases.js";
import { leavesWithElement, withLifetime, dropUnread, writtenThrough, emitWritableReturn, writableGenerics, writableParam, writableResult } from "./mutableReturns.js";
import { givesBox } from "./boxedArgs.js";
import { narrowedLoop, unionLoop } from "./loopNarrowing.js";
import { declareRestStructs, isRestStruct } from "./restStructs.js";
import { isOptionalCall } from "./optionalChain.js";
import { isQueryInterface } from "../destructuring.js";
import { emitRegexStatics, regexConstant } from "./regex.js";
import { collectModuleConstants, emitConstantAliases, emitConstantDecl, emitConstantStatics, isConstantDecl, noteTopLevel, sharedForJson, withConstantReads } from "./moduleConstants.js";
import { catchAllLayer, withCatchAll } from "./expressCatchAll.js";
import { emitStatementDelete } from "./records.js";
import { typeofBranch, typeofField, typeofOnlyName } from "./typeofCheck.js";
import type { ArrowExpr, CallExpr } from "../ast.js";
import { hidesTested, lastTest } from "../doWhile.js";
import { declareUrls } from "./urls.js";
import { declareCsv } from "./csv.js";
import { dropThrownTries } from "./expressThrown.js";
import { changesThis, splitConstructor } from "./constructorCalls.js";
import { emitStaticCells, liftStatics } from "./staticFields.js";
import { shareUnnamedTypes } from "./unnamedTypes.js";
import { limitedLayer } from "./expressLimits.js";

/** Accumulates indented lines (4 spaces, rustfmt style). */
export class Out {
  readonly lines: string[] = [];
  private depth = 0;
  /** Adds a line; multi-line text (e.g. a `match`) is indented line by line. */
  line(s = ""): void {
    const pad = "    ".repeat(this.depth);
    for (const l of s.split("\n")) this.lines.push(l ? pad + l : "");
  }
  indent(): void {
    this.depth++;
  }
  dedent(): void {
    this.depth--;
  }
  /** Source comments, at the current indentation. */
  comments(comments: Comment[] | undefined, opts: CommentOptions = {}): void {
    applyComments(this.lines, comments, { ...opts, pad: "    ".repeat(this.depth) });
  }
}


export interface GenerateOptions {
  /** Source file name, for the header. */
  file?: string;
  library?: boolean;
  ordered?: ReadonlySet<string>;
}

export function prepare(program: Program, ctx = new Ctx()): Ctx {
  ctx.emitArmBlock = (block, resultTy, fails, callback) => emitArmBlock(block, resultTy, ctx, fails, callback);
  ctx.tagUnion = e => tagAccess(e, ctx)?.union;
  setOrderedCollections(new Set());
  writeStored(undefined);
  markValues(program);
  liftStatics(program, ctx);
  readGetters(program, ctx);
  liftGeneratorExpressions(program);
  liftArrows(program, ctx);
  collectDeclarations(program, ctx);
  return ctx;
}

export function generate(program: Program, options: GenerateOptions = {}, ctx = prepare(program)): string {
  dropThrownTries(program, ctx);
  // Iterated Map/Set keep the JavaScript insertion order (found by the ownership pass).
  const ordered = options.ordered ?? ctx.iterated;
  setOrderedCollections(ordered);
  // setTimeout / setInterval: main runs in Tokio and waits for the timers (timers.ts).
  ctx.timers ||= usesTimers(program.body);
  const sends = ctx.sendsFutures || ctx.timers;
  const held = ctx.constantFunctions;
  if (held && ctx.keepsLocal)
    fail(`\`${held.name}\` is a module constant that holds functions, and another stored function of the program reads a value that cannot be shared between threads`, held.pos,
      "create the functions of the constant in a function, or use Arc and Mutex instead of Rc and RefCell");
  writeStored(ctx.errors, sends, (sends || !!held) && !ctx.keepsLocal);
  declareRestStructs(program, ctx);
  prepareDerives(program, ctx);
  dropUnread(program, ctx);
  lendBlankets(program, ctx);

  const items: string[][] = [];
  const topLevel: Stmt[] = [];
  let userMain: FnDecl | undefined;
  const enums: { decl: EnumDecl; lines: string[] }[] = [];
  const classes: { decl: ClassDecl; lines: string[] }[] = [];
  const unions: { decl: UnionDecl; lines: string[] }[] = [];
  const closed: { info: TypeInfo; lines: string[] }[] = [];

  // Items and top-level statements end up in different places (statements move into
  // `main`): a comment on the same line as the end of the previous node goes with that node.
  let prevLines: string[] | undefined;
  let prevStmt: Stmt | undefined;
  const giveTrailing = (comments: Comment[] | undefined): Comment[] | undefined => {
    const [trailing, rest] = splitTrailing(comments);
    if (!trailing.length) return comments;
    if (prevStmt) prevStmt.after = [...(prevStmt.after ?? []), ...trailing];
    else if (prevLines) applyComments(prevLines, trailing);
    else return comments;
    return rest;
  };
  for (const s of program.body) {
    const lead = giveTrailing(s.comments);
    if (s.kind !== "FnDecl" && s.kind !== "InterfaceDecl" && s.kind !== "ClassDecl" && s.kind !== "EnumDecl" && s.kind !== "UnionDecl" && s.kind !== "KindDecl") {
      s.comments = lead;
      topLevel.push(s);
      prevStmt = s;
      continue;
    }
    prevStmt = undefined;
    if (s.kind === "FnDecl") {
      if (s.name === "main") userMain = s;
      enterGenerics(s.typeParams, ctx);
      items.push(emitFunction(s, ctx, lead));
      leaveGenerics(s.typeParams, ctx);
    } else if (s.kind === "KindDecl") {
      items.push(emitKind(s, program, ctx, lead));
    } else if (s.kind === "InterfaceDecl") {
      const lines = emitInterface(s, ctx, lead);
      if (ctx.types.get(s.name)?.closed) closed.push({ info: ctx.types.get(s.name)!, lines });
      items.push(lines);
    } else if (s.kind === "EnumDecl") {
      const lines = emitEnum(s, ctx, lead);
      enums.push({ decl: s, lines });
      items.push(lines);
    } else if (s.kind === "UnionDecl") {
      const lines = emitUnion(s, ctx, lead);
      unions.push({ decl: s, lines });
      items.push(lines);
    } else {
      enterGenerics(s.typeParams, ctx);
      const lines = emitClass(s, ctx, lead);
      classes.push({ decl: s, lines });
      items.push(lines);
      leaveGenerics(s.typeParams, ctx);
    }
    prevLines = items[items.length - 1];
  }
  const endComments = giveTrailing(program.endComments);

  const first = userMain ? topLevel.find(s => !isConstantDecl(s, ctx)) : topLevel[0];
  if (userMain && first) {
    fail("statement outside a function while `main` exists", first.pos, "move it into main()");
  }
  const entry = options.library ? ctx.initializer : "main";
  noteTopLevel(topLevel, ctx);
  if (!userMain && entry) items.push(emitFunction({ kind: "FnDecl", name: entry, params: [],
    returnType: undefined, body: { kind: "Block", body: topLevel, pos: 0 }, exported: false, pos: 0 }, ctx));

  const statics = [...emitConstantStatics(ctx), ...emitStaticCells(ctx)];
  if (statics.length) items.unshift(statics);
  if (ctx.asyncStores.size) {
    const stores = emitStoreStatics(ctx);
    if (stores.length) items.unshift(stores);
  }
  // The regular expression literals, compiled once (regex.ts).
  const regexes = emitRegexStatics(ctx);
  if (regexes.length) items.unshift(regexes);

  // Known only once all code is generated: unused variants, and whether values are printed.
  for (const { decl, lines } of classes) {
    const info = ctx.types.get(decl.name)!;
    lines.push(...emitStandardTraits(decl, info, ctx), ...arithmeticImpls(info, ctx));
  }
  finishBounds(ctx);
  for (const { decl, lines } of classes) writeClassClauses(decl, lines);
  for (const rule of ctx.blankets) items.push(emitBlanket(rule, ctx));
  for (const finish of ctx.finishStructs) finish();
  for (const { decl, lines } of enums) {
    const info = ctx.types.get(decl.name)?.enumInfo;
    if (options.library && decl.exported && info) info.displayed = true;
    finishEnum(decl, info, lines);
  }
  for (const { decl, lines } of unions) finishUnion(decl, ctx, lines);

  for (const { info, lines } of closed) markClosedTrait(lines, info);
  const header = [`// Generated by rust-ts${options.file ? ` from ${options.file}` : ""}. Do not edit by hand.`];
  const code = items.map(item => item.join("\n")).join("\n");
  // A name in a string or a comment ("Product not found") needs no import.
  const named = code.replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/\/\/.*$/gm, "");
  if (/\bRustTsArena\b/.test(named)) ctx.uses.add(arenaRuntime);
  if (named.includes("spin::Mutex")) ctx.features.add("spin");
  if (usesBigInt(named, ctx)) ctx.features.add("bigint");
  if (/\bBigInt\b/.test(named) && !ctx.types.has("BigInt")) ctx.uses.add("use num_bigint::BigInt;");
  if (/\bRustTsUrl\b|\brust_ts_(?:try_|can_parse_)?url\b/.test(named)) ctx.features.add("url");
  if (named.includes("wide::f32x4")) ctx.features.add("wide");
  if (named.includes("memmap2::Mmap")) ctx.features.add("mmap");
  if (/\bRustTsProcessOutput\b/.test(named)) ctx.uses.add(processOutput);
  for (const [name, line] of ctx.lazyUses) if (new RegExp(`\\b${name}\\b`).test(named)) ctx.uses.add(line);
  for (const line of closedUses(named, ctx)) ctx.uses.add(line);
  const uses = [...ctx.uses].sort();
  const parts = [header.join("\n") + (uses.length ? "\n\n" + uses.join("\n") : "")];
  for (const item of items) parts.push(item.join("\n"));
  const end: string[] = [];
  applyComments(end, endComments, { blankLines: false });
  if (end.length) parts.push(end.join("\n"));
  const text = parts.join("\n\n") + "\n";
  // With several modules, the enums wait for the last one (modules.ts).
  return options.ordered || !closed.length ? text : writeClosedTraits([text], [{ name: "", program, ctx }])[0]!;
}

// ---------- first pass: signatures ----------

function collectDeclarations(program: Program, ctx: Ctx): void {
  declareUrls(program, ctx);
  declareCsv(program, ctx);
  takeOperatorInterfaces(program);
  readIteratorResults(program);
  takeIteratorProtocol(program);
  findClosable(program, ctx);
  // Names first: types may reference each other.
  for (const s of program.body) {
    if (s.kind === "EnumDecl") {
      if (ctx.types.has(s.name)) fail(`type \`${s.name}\` is declared twice`, s.pos);
      ctx.types.set(s.name, {
        name: s.name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
        fields: new Map(), methods: new Map(), ctor: undefined, enumInfo: enumInfo(s),
      });
    }
    if (s.kind === "UnionDecl") {
      if (ctx.types.has(s.name)) fail(`type \`${s.name}\` is declared twice`, s.pos);
      ctx.types.set(s.name, {
        name: s.name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
        fields: new Map(), methods: new Map(), ctor: undefined,
        unionInfo: { tag: "", variants: new Map(), constructed: new Set() },
      });
    }
    if (s.kind === "InterfaceDecl" || s.kind === "ClassDecl") {
      if (ctx.types.has(s.name)) fail(`type \`${s.name}\` is declared twice`, s.pos);
      const isTrait = s.kind === "InterfaceDecl" && s.methods.length > 0;
      ctx.types.set(s.name, {
        name: s.name, isClass: s.kind === "ClassDecl", isTrait, layout: s.layout, derive: s.derive,
        abstractBase: s.kind === "InterfaceDecl" && s.abstractBase,
        ...(s.kind === "InterfaceDecl" && s.error && { nativeType: ERROR }),
        typeParams: s.typeParams,
        standard: s.kind === "ClassDecl" ? standardTraits(s) : undefined,
        traits: new Set(s.kind === "ClassDecl" ? s.implements.map(t => t.name) : []),
        privateMembers: new Set([...s.fields, ...s.methods].filter(m => m.isPrivate).map(m => m.name)),
        fields: new Map(), methods: new Map(), ctor: undefined,
      });
    }
  }
  declareKinds(program, ctx);
  discoverClosedTraits(program, ctx);
  declareOperators(program, ctx);
  const names = ctx.types;
  const sigOf = (params: FnDecl["params"], ret: FnDecl["returnType"]): FnSig => {
    ctx.pushScope();
    const result = params.map((p, i): ParamInfo => {
      if (p.defaultValue) {
        forEachExpr([{ kind: "ExprStmt", expr: p.defaultValue, pos: p.pos }], e => {
          if (e.kind === "Identifier" && params.slice(i).some(other => other.name === e.name))
            fail("a default can only refer to earlier parameters", e.pos);
        });
      }
      const view = p.type?.kind === "TypeRef" && p.type.name === "DataView" && !names.has("DataView") && !p.optional && !p.defaultValue;
      const input = view ? DATA_VIEW : p.type ? resolveType(p.type, names) : p.defaultValue ? inferType(p.defaultValue, ctx) : UNKNOWN;
      if (!isKnown(input)) fail(`parameter \`${p.name}\` has no type`, p.pos, `${p.name}: int`);
      const t = p.optional ? ty("Option", input) : input;
      ctx.declare(p.name, { ty: t, rustName: rustName(p.name), mutable: true });
      return p.optional || p.defaultValue
        ? { name: p.name, ty: t, input, defaultValue: p.defaultValue, mode: "owned" }
        // `name: string | undefined`: owned like an optional parameter.
        : view ? { name: p.name, ty: t, mode: "ref" } : t.name === "Option" ? { name: p.name, ty: t, mode: "owned" } : { name: p.name, ty: t };
    });
    // ...xs: int[]: the calls gather the remaining arguments (arraySpread.ts).
    params.forEach((p, i) => {
      if (!p.rest) return;
      if (result[i]!.ty.name !== "Vec") fail("a rest parameter is an array", p.pos, `...${p.name}: int[]`);
      result[i]!.rest = true;
    });
    ctx.popScope();
    return { params: result, ret: ret ? resolveType(ret, names) : UNIT };
  };

  for (const s of program.body) {
    if (s.kind === "FnDecl") {
      if (ctx.fns.has(s.name)) fail(`function \`${s.name}\` is declared twice`, s.pos, "overloads are not supported");
      if (s.typeParams && s.name === "main") fail("main cannot be generic", s.pos);
      enterGenerics(s.typeParams, ctx);
      ctx.localFunctions.set(s.name, s);
      ctx.fns.set(s.name, { ...sigOf(s.params, s.returnType), typeParams: s.typeParams, async: s.async });
      if (s.generator) ctx.fns.get(s.name)!.ret.generatorName = s.name;
      if (s.constant) {
        ctx.fns.get(s.name)!.constant = true;
        lendConstTexts(ctx.fns.get(s.name)!);
      }
      if (s.cAbi) {
        const sig = ctx.fns.get(s.name)!;
        if (s.cAbi === "import") sig.foreignC = true;
        const scalar = (t: Ty) => /^(?:[iu](?:8|16|32|64|size)|f32|f64|\$MutPtr|\$Ptr)$/.test(t.name);
        if (s.name === "main" || !/^[a-zA-Z_]\w*$/.test(s.name) || s.async || s.generator || s.typeParams ||
            s.params.some(p => !p.type || p.optional || p.pattern || p.rest || p.defaultValue) ||
            sig.params.some(p => !scalar(p.ty) && !(s.cAbi === "import" && p.ty.name === "Fn" &&
              p.ty.args.every((arg, i) => scalar(arg) || (i === p.ty.args.length - 1 && arg.name === "()")))) ||
            (sig.ret.name !== "()" && !scalar(sig.ret)))
          fail("C ABI requires a plain function with numeric or pointer parameters and a numeric, pointer or void return", s.pos);
      }
      leaveGenerics(s.typeParams, ctx);
      // Route handlers own their path parameters and modify their response.
      const route = ctx.express?.handlers.get(s);
      if (route) ctx.fns.get(s.name)!.params.forEach((p, i) => { p.mode = i < route.params.length ? "owned" : "mut"; });
      // The connection handler owns its connection.
      if (ctx.express?.ws?.fn === s) ctx.fns.get(s.name)!.params.forEach((p, i) => { p.mode = i === 0 ? "owned" : "mut"; });
      if (ctx.express?.socketIO?.functions.includes(s)) ctx.fns.get(s.name)!.params.forEach(p => p.mode = "owned");
    } else if (s.kind === "InterfaceDecl" || s.kind === "ClassDecl") {
      const info = ctx.types.get(s.name);
      if (!info) continue;
      const rustFields = new Map<string, string>();
      enterGenerics(info.typeParams, ctx);
      if (s.kind === "ClassDecl" && s.implements.length) {
        info.implementedTypes = new Map();
        for (const ref of s.implements) {
          if (s.base === ref.name && !names.get(ref.name)?.abstractBase)
            fail("extends requires a method-only abstract class", ref.pos, "use implements for an interface");
          if (!names.get(ref.name)?.isTrait) fail(ref.name + " is not a trait", ref.pos, "use an interface of methods");
          if (info.implementedTypes.has(ref.name)) fail("duplicate implementation of " + ref.name, ref.pos);
          info.implementedTypes.set(ref.name, resolveType(ref, names));
        }
      }
      for (const f of s.fields) {
        if (info.fields.has(f.name)) fail(`field \`${f.name}\` is declared twice`, f.pos);
        const key = rustName(f.name);
        const previous = rustFields.get(key);
        if (previous) fail(`fields ${previous} and ${f.name} produce the same Rust name: ${key}`, f.pos, "rename one field");
        rustFields.set(key, f.name);
        // `kind: "circle"`: a constant tag, absent from the Rust struct.
        if (f.type?.kind === "LiteralType") {
          (info.tags ??= new Map()).set(f.name, f.type.value);
          continue;
        }
        let fty: Ty = f.type ? resolveType(f.type, names) : UNKNOWN;
        if (!f.type && f.init) fty = literalType(f.init);
        if (!isKnown(fty)) fail(`field \`${f.name}\` has no type`, f.pos, `${f.name}: int;`);
        fty = asStored(fty);
        info.fields.set(f.name, { ty: f.optional ? ty("Option", fty) : fty, optional: f.optional });
      }
      if (s.kind === "InterfaceDecl" && s.error) addErrorFields(info, s.pos, ctx);
      if (s.kind === "ClassDecl" && (s.ctor || s.typeParams || computesFields(s))) {
        info.ctor = sigOf(s.ctor?.params ?? [], undefined);
        info.ctor.ret = ty(s.name, ...(s.typeParams ?? []).map(p => ty(p.name)));
      }
      if (s.kind === "ClassDecl" && s.ctor?.isPrivate) info.privateMembers.add("constructor");
      for (const m of s.methods) {
        if (info.methods.has(m.name)) fail(`method \`${m.name}\` is declared twice`, m.pos);
        if (m.typeParams && m.isStatic && info.typeParams)
          fail("a static generic method on a generic class is not supported yet", m.pos, "use a generic function or an instance method");
        enterGenerics(m.typeParams, ctx);
        info.methods.set(m.name, { ...sigOf(m.params, m.returnType), typeParams: m.typeParams,
          ...(info.isTrait && m.body && { hasDefault: true }), ...(m.getter && { getter: true }), ...(m.setter && { setter: m.setter }),
          receiver: m.isStatic ? "none" : "ref", ...methodAsync(m, s, ctx) });
        const generator = generatorMethods.get(m);
        if (generator) info.methods.get(m.name)!.ret.generatorName = generator;
        leaveGenerics(m.typeParams, ctx);
      }
      const uses = (t: Ty, name: string): boolean => t.name === name || t.size?.name === name || t.args.some(a => uses(a, name));
      for (const p of info.typeParams ?? []) {
        if (info.isTrait && [...info.methods.values()].some(m =>
          uses(m.ret, p.name) || m.params.some(arg => uses(arg.ty, p.name)))) continue;
        // `Box<F extends Kind, M extends Family<F>>`: F is part of the bound of M.
        if (p.kind) continue;
        if (![...info.fields.values()].some(f => uses(f.ty, p.name)))
          fail("unused " + (s.kind === "ClassDecl" ? "class" : "interface") + " type parameter " + p.name, p.pos, "use it in a field");
      }
      leaveGenerics(info.typeParams, ctx);
    }
  }
  // Unions last: named members need their fields and tags.
  for (const s of program.body) {
    if (s.kind === "UnionDecl") ctx.types.get(s.name)!.unionInfo = unionInfo(s, ctx);
  }
  shareUnnamedTypes(program, ctx);
  markRecursiveLinks(program, ctx);
  checkKinds(program, ctx);
  checkTraits(program, ctx);
  refuseGenericObjects(program, ctx);
  collectBlankets(program, ctx);
  discoverAllOperators(program, ctx);
  discoverOperatorInterfaces(program, ctx);
  discoverIterators(program, ctx);
  typeReceived(program, ctx);
  inferArrowResults(program, ctx);
  collectModuleConstants(program, ctx);
  discoverLending(program, ctx);
  discoverImplReturns(program, ctx);
  for (const s of program.body) if (s.kind === "FnDecl" && !s.exported && !s.cAbi && !s.generator && !s.blanket) ctx.privateFns.add(s.name);
  boxInterfaceReturns(ctx);
  analyzeOwnership(program, ctx);
  shareGeneratorFields(program, ctx);
  inferBorrows(program, ctx);
}

// Only inline fields affect struct size. Vec and other collection handles
// already provide indirection. Break cycles at optional links only.
function markRecursiveLinks(program: Program, ctx: Ctx): void {
  function reaches(start: string, goal: string, requiredOnly: boolean, seen = new Set<string>()): boolean {
    if (start === goal) return true;
    if (seen.has(start)) return false;
    seen.add(start);
    for (const field of ctx.types.get(start)?.fields.values() ?? []) {
      const option = field.ty.name === "Option";
      if (requiredOnly && option) continue;
      const target = option ? field.ty.args[0]! : field.ty;
      if (reaches(target.name, goal, requiredOnly, seen)) return true;
    }
    return false;
  }
  for (const s of program.body) {
    if (s.kind !== "InterfaceDecl" && s.kind !== "ClassDecl") continue;
    for (const decl of s.fields) {
      const field = ctx.types.get(s.name)!.fields.get(decl.name);
      if (!field) continue;
      if (field.ty.name !== "Option") {
        if (reaches(field.ty.name, s.name, true))
          fail("required recursive field " + s.name + "." + decl.name, decl.pos, "make a link optional to terminate the recursion");
      } else if (reaches(field.ty.args[0]!.name, s.name, false)) {
        if (s.kind === "ClassDecl") fail("recursive class links are unsupported", decl.pos, "use a field interface");
        field.boxedLink = true;
      }
    }
  }
}

/** Type of a literal initializer (field without annotation: `count = 0`). */
function literalType(e: Expr): Ty {
  if (e.kind === "Literal") {
    if (e.litKind === "string") return ty("String");
    if (e.litKind === "boolean") return ty("bool");
    return /[.eE]/.test(e.raw) && !/^0x/i.test(e.raw) ? F64 : I32;
  }
  return UNKNOWN;
}

// ---------- functions ----------

function emitFunction(fn: FnDecl, ctx: Ctx, comments?: Comment[]): string[] {
  const route = ctx.express?.handlers.get(fn);
  if (route) return emitRouteHandler(fn, route, ctx, comments);
  const layer = ctx.express?.layers?.get(fn);
  if (layer) return emitLayer(fn, layer, ctx, comments);
  if (ctx.express?.ws?.fn === fn) return emitWsConnection(fn, ctx.express.ws, ctx, comments);
  if (fn.generator) return emitGenerator(fn, ctx, comments);
  const out = new Out();
  out.comments(comments, { doc: fn.cAbi !== "import" });
  if (fn.testName) out.line("#[test]");
  if (fn.exported && writtenThrough(ctx.fns.get(fn.name)!)) out.line("#[allow(dead_code)]");
  const sig = ctx.fns.get(fn.name) ?? { params: [], ret: UNIT };
  if (fn.cAbi === "import") {
    if (fn.link) out.line(`#[link(name = "${fn.link}")]`);
    out.line('unsafe extern "C" {');
    out.line(`    #[link_name = "${fn.name}"]`);
    const args = sig.params.map((p, i) => {
      if (p.ty.name !== "Fn") return "arg" + i + ": " + renderType(p.ty, ctx.uses);
      const types = p.ty.args.map(t => renderType(t, ctx.uses));
      const ret = types.pop();
      return `arg${i}: extern "C" fn(${types.join(", ")}) -> ${ret}`;
    });
    const result = sig.ret.name === "()" ? "" : " -> " + renderType(sig.ret, ctx.uses);
    out.line(`    ${fn.exported ? "pub " : ""}fn ${rustName(fn.name)}(${args.join(", ")})${result};`);
    out.line("}");
    return out.lines;
  }
  if (fn.cAbi === "export") out.line(rustName(fn.name) === fn.name ? "#[unsafe(no_mangle)]" : `#[unsafe(export_name = "${fn.name}")]`);
  const vis = fn.cAbi === "export" ? 'pub extern "C" ' : fn.exported ? "pub " : fn.name === ctx.initializer ? "pub(crate) " : "";
  let ret = sig.ret;
  let name = rustName(fn.name);

  if (fn.name === "main") {
    if (fn.params.length) fail("`main` takes no parameters", fn.pos);
    if (ret.name !== "()" && ret.name !== "i32") fail("`main` must return `void` or `int` (exit code)", fn.pos);
    if (fn.async || ctx.timers) {
      ctx.features.add("rt");
      name = ctx.freshName("rust_ts_async_main");
      out.line("#[cfg(not(test))]");
      out.line("fn main() {");
      // A server spreads its requests over the cores, like a hand-written Axum program.
      const flavor = ctx.features.has("http") ? "new_multi_thread" : "new_current_thread";
      out.line(`    let runtime = tokio::runtime::Builder::${flavor}().enable_all().build().expect("Tokio runtime");`);
      // As Node.js, the program ends once its timers are done (timers.ts).
      const run = !ctx.timers ? `runtime.block_on(${name}())`
        : ret.name === "i32" ? `runtime.block_on(async {\n        let code = ${name}().await;\n        crate::rust_ts_timers_settle().await;\n        code\n    })`
        : `runtime.block_on(async {\n        ${name}().await;\n        crate::rust_ts_timers_settle().await;\n    })`;
      out.line("    " + (ret.name === "i32" ? `std::process::exit(${run});` : run + ";"));
      out.line("}");
      out.line();
      out.line("#[cfg_attr(test, allow(dead_code))]");
    } else if (ret.name === "i32") {
      // function main(): int { return 42; } → process exit code, as in C.
      out.line("fn main() {");
      out.line("    std::process::exit(rust_ts_main());");
      out.line("}");
      out.line();
      name = "rust_ts_main";
    }
  }

  ctx.currentRet = ret;
  ctx.currentFn = fn.name;
  ctx.inAsync = !!fn.async || (fn.name === "main" && ctx.timers);
  // Its errors can reach a try/catch: it returns them (see errors.ts).
  ctx.resultMode = ctx.errors.results.has(sig);
  if (ctx.resultMode && fn.cAbi)
    fail(`the errors of the exported C function \`${fn.name}\` reach a try/catch`, fn.pos, "catch them inside the function");
  if (ctx.resultMode && fn.body.contracts?.some(c => c.kind === "ensures"))
    fail(`\`${fn.name}\` has ensures contracts, and its errors reach a try/catch`, fn.pos, "catch the errors inside the function");
  if (fn.constant) {
    checkConstFunction(fn, ctx);
    if (ctx.resultMode) fail(`the errors of the @const function \`${fn.name}\` reach a try/catch`, fn.pos, "call it outside the try block");
    ctx.inConst = true;
  }
  ctx.pushScope();
  const borrow = ctx.borrowedReturns.get(fn.name);
  const params = fn.params.map((p, i) => {
    const lifetime = borrow?.record?.params.get(i);
    const kind = borrow && (borrow.param === i || lifetime) ? borrow.kind : undefined;
    return writableParam(sig, i, declareParam(p.name, sig.params[i]!, ctx, kind, lifetime));
  });
  const result = writableResult(sig, renderType(ret, ctx.uses)) ?? renderType(returnedTy(sig, ctx.errors, ret), ctx.uses);
  const retCode = borrowedReturnType(borrow, ret, ctx) ?? (ctx.resultMode ? ` -> Result<${result}, crate::RustTsError>`
    : ret.name === "()" ? "" : ` -> ${result}`);
  const texts = constTextHeader(fn, sig, params);
  const header = out.lines.length;
  beginBounds(sig, fn.typeParams, ctx);
  out.line();
  if (ctx.startup && (fn.name === "main" || fn.testName)) out.line(`    crate::${ctx.startup}();`);
  emitBody(fn.body, ret, fn.name, fn.pos, out, ctx, sig.params);
  ctx.inAsync = false;
  ctx.inConst = false;
  ctx.resultMode = false;
  ctx.genericHeaders.push(() => {
    const base = genericList(fn.typeParams, true, ctx.inferredBounds.get(sig));
    const generics = borrow && !(borrow.kind === "struct" && borrow.param < 0)
      ? withLifetime(base, borrow.record && [...borrow.record.params.values()].join(", "))
      : writableGenerics(sig, base);
    out.lines[header] = `${vis}${fn.async || (fn.name === "main" && ctx.timers) ? "async " : ""}${fn.constant ? "const " : ""}fn ${name}${texts?.lifetime ? withLifetime(generics) : generics}(${(texts?.params ?? params).join(", ")})${texts?.ret ?? retCode}${projectionClauses(fn.typeParams, ctx.inferredBounds.get(sig))} {`;
  });
  out.line("}");
  out.comments(fn.after);
  ctx.popScope();
  return out.lines;
}

export function declareParam(name: string, param: ParamInfo, ctx: Ctx, borrow?: BorrowedReturn["kind"], lifetime?: string): string {
  const { ty: t, mode } = param;
  const rn = typeofOnlyName(param, rustName(name)) ?? rustName(name);
  ctx.declare(name, { rustName: rn, ty: t, mutable: true, mode, decl: param });
  if (param.input) {
    const mut = !param.defaultValue && ctx.mutated.has(param) ? "mut " : "";
    return `${mut}${rn}: Option<${renderType(param.input, ctx.uses)}>`;
  }
  const type = t.trait && mode !== "owned" ? (t.closed || implArg(param) ? "impl " : "dyn ") + traitPath(t, ctx.uses) : renderType(callbackTy(t, param, ctx.errors), ctx.uses);
  if (borrow) return borrowedParam(rn, t, type, borrow, ctx, lifetime);
  if (t === DATA_VIEW) return viewParam(name, param, ctx);
  if (lentSlice(param)) {
    ctx.declare(name, { rustName: rn, ty: t, mutable: true, mode, decl: param, sliceView: true });
    return sliceParam(rn, param, ctx);
  }
  if (t.name === "Fn") return rn + ": " + type;
  if (mode === "ref") return rn + ": &" + (type === "String" ? "str" : type);
  if (mode === "mut") return rn + ": &mut " + type;
  return `${ctx.mutated.has(param) ? "mut " : ""}${rn}: ${type}`;
}

/**
 * `const user = users.find(...); if (!user) { return; }` → `let Some(user) = ... else { return; };`:
 * after the guard, `user` holds the value itself, as TypeScript narrows it.
 */
function emitLetElse(s: LetDecl, ret: Ty, out: Out, ctx: Ctx): boolean {
  const guard = ctx.following.get(s)?.[0];
  const declared = s.type?.kind === "TypeRef" && s.type.name === "Option";
  if (s.pattern || (s.type && !declared) || !s.init || guard?.kind !== "IfStmt" || guard.else) return false;
  if (guardedName(guard.test) !== s.name) return false;
  const t = declared ? resolveType(s.type!, ctx.types) : inferType(s.init, ctx);
  if (t.name !== "Option") return false;
  const body = guard.then.kind === "Block" ? guard.then.body : [guard.then];
  const last = body.at(-1);
  // `if (s === undefined) { s = "none"; }` gives the value instead of leaving (narrowing.ts).
  if (last?.kind === "ExprStmt" && last.expr.kind === "AssignExpr" && last.expr.target.kind === "Identifier" && last.expr.target.name === s.name) return false;
  if (!alwaysReturns(body, ctx) && body.at(-1)?.kind !== "LoopControl")
    fail(`after if (!${s.name}), the block must leave: return, throw, break or continue`, guard.pos);
  const name = rustName(s.name);
  out.comments(guard.comments);
  // `if (!name)` also drops the empty string, 0 and NaN (truthiness.ts).
  const filter = letElseFilter(guard.test, t.args[0]!, name);
  // const row = source.next(): the value lent by the source (lending.ts).
  const alias = aliasElse(s, ctx);
  const lent = alias ?? (filter ? undefined : lentLet(s, ctx));
  const init = lent?.code ?? (declared ? emitOwned(s.init, ctx, t) : emitExpr(s.init, ctx, t));
  out.line(`let Some(${s.mutable && !alias && ctx.mutated.has(s) ? "mut " : ""}${name}) = ${filter ? receiver(init) + filter : init} else {`);
  emitBlockBody(guard.then, ret, out, ctx);
  out.line("};");
  out.comments(guard.after);
  ctx.declare(s.name, { rustName: name, ty: t.args[0]!, mutable: s.mutable, ...lent?.info });
  ctx.absorbed.add(guard);
  return true;
}

// ---------- Express routes ----------

/** A Rust name for an import, unless the program already uses it. */
export function imported(name: string, path: string, ctx: Ctx): string {
  if (ctx.freshName(name) !== name || ctx.types.has(name)) return path;
  ctx.uses.add(`use ${path};`);
  return name;
}

/** `app.get("/users/:id", (req, res) => ...)` → `async fn get_users_id(Path(id): Path<String>) -> ExpressResponse`. */
function emitRouteHandler(fn: FnDecl, route: Route, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  const app = ctx.express!;
  if (!app.staticsEmitted) {
    app.staticsEmitted = true;
    emitSharedStatics(app, out, ctx);
  }
  out.comments(comments, { doc: true });
  const sig = ctx.fns.get(fn.name)!;
  ctx.currentRet = UNIT;
  ctx.currentFn = fn.name;
  ctx.inAsync = !!fn.async;
  ctx.pushScope();
  const args: string[] = [];
  if (route.params.length) {
    const path = imported("Path", "axum::extract::Path", ctx);
    const used = new Set<string>();
    forEachExpr(fn.body, e => { if (e.kind === "Identifier") used.add(e.name); });
    const names = route.params.map((name, i) => {
      const rn = rustName(name);
      ctx.declare(name, { rustName: rn, ty: ty("String"), mutable: true });
      if (!used.has(name)) return "_";
      return (ctx.mutated.has(sig.params[i]!) ? "mut " : "") + rn;
    });
    args.push(names.length === 1 ? `${path}(${names[0]}): ${path}<String>`
      : `${path}((${names.join(", ")})): ${path}<(${names.map(() => "String").join(", ")})>`);
  }
  // The request filled by the layers of app.use: ExpressLocals(req): ExpressLocals<ExpressRequest>.
  if (route.locals) {
    const param = sig.params.find(p => p.name === route.locals)!;
    const rn = rustName(route.locals);
    ctx.declare(route.locals, { rustName: rn, ty: param.ty, mutable: true });
    const t = renderType(param.ty, ctx.uses);
    args.push(`ExpressLocals(${ctx.mutated.has(param) ? "mut " : ""}${rn}): ExpressLocals<${t}>`);
  }
  // req.query, req.path, req.get(...): ExpressIncoming, under the mount path of the router.
  const incoming = route.incoming && rustName(route.incoming);
  if (incoming) {
    ctx.declare(route.incoming!, { rustName: incoming, ty: INCOMING, mutable: false });
    args.push(`${incoming}: ExpressIncoming`);
  }
  if (route.body) {
    app.bodyVar = ctx.freshName("body", [...route.shared.map(rustName), ...(route.res ? [rustName(route.res)] : [])]);
    args.push(`${app.bodyVar}: ExpressBody`);
  }
  // The body that multer reads, last, and the req.body that it fills (expressMulter.ts).
  uploadParams(route, args, ctx, app.bodyVar);
  // In an imported module, the router of the entry file calls it: products::list.
  if (app.module) {
    ctx.uses.add("use crate::rust_ts::express::ExpressResponse;");
    if (route.body) ctx.uses.add("use crate::rust_ts::express::ExpressBody;");
    if (route.locals) ctx.uses.add("use crate::rust_ts::express::ExpressLocals;");
  }
  out.line(`${app.module ? "pub(crate) " : ""}async fn ${rustName(fn.name)}(${args.join(", ")}) -> ExpressResponse {`);
  if (incoming && route.base) out.line(`    let ${incoming} = ${incoming}.under(${rustStringLiteral(route.base)});`);
  // A handler without await runs whole, as in Node: its shared variables stay locked.
  // With awaits, lockShared locks them between two awaits.
  const waits = hasAwait(fn.body.body);
  route.shared.forEach(name => {
    const param = sharedParam(route, name, ctx);
    const shared = app.shared.get(name)!;
    const rn = rustName(name);
    const mutated = ctx.mutated.has(param);
    if (shared.readOnly) {
      if (/[A-Z]/.test(rn)) out.line("    #[allow(non_snake_case)]");
      out.line(isCopy(param.ty) ? `    let ${rn} = *${shared.staticName};` : `    let ${rn} = &*${shared.staticName};`);
      ctx.declare(name, { rustName: rn, ty: param.ty, mutable: false, ...(!isCopy(param.ty) && { mode: "ref" as const }) });
    } else if (waits) {
      ctx.handlerGuards ??= new Map();
      ctx.handlerGuards.set(name, { lock: lockCall(shared, ctx), guard: ctx.freshName(rn + "_guard"), alias: rn,
        mutated, copy: isCopy(param.ty), ty: param.ty });
      // Locked by lockShared before its first use.
      ctx.declare(name, { rustName: rn, ty: param.ty, mutable: true });
    } else if (isCopy(param.ty)) {
      out.line(`    let ${mutated ? "mut " : ""}${rn} = ${lockCall(shared, ctx)};`);
      ctx.declare(name, { rustName: "*" + rn, ty: param.ty, mutable: true });
    } else {
      const guard = ctx.freshName(rn + "_guard");
      out.line(`    let ${mutated ? "mut " : ""}${guard} = ${lockCall(shared, ctx)};`);
      out.line(`    let ${rn} = &${mutated ? "mut " : ""}*${guard};`);
      ctx.declare(name, { rustName: rn, ty: param.ty, mutable: true, mode: mutated ? "mut" : "ref" });
    }
  });
  if (ctx.handlerGuards) ctx.guardSegments = guardSegments(fn.body.body, ctx.handlerGuards, ctx);
  let used = false;
  if (route.res) forEachExpr(fn.body, e => { if (e.kind === "Identifier" && e.name === route.res) used = true; });
  const res = used ? rustName(route.res!) : "ExpressResponse::new()";
  if (used) {
    ctx.declare(route.res!, { rustName: res, ty: EXPRESS_RES, mutable: true });
    out.line(`    let mut ${res} = ExpressResponse::new();`);
  }
  ctx.handlerResponse = res;
  try {
    emitBody(fn.body, UNIT, fn.name, fn.pos, out, ctx, []);
  } finally {
    ctx.handlerResponse = undefined;
    ctx.handlerGuards = undefined;
    ctx.guardSegments = undefined;
    app.bodyVar = undefined;
    ctx.inAsync = false;
    ctx.popScope();
  }
  const stmts = fn.body.body;
  if (!alwaysReturns(stmts, ctx) || stmts.at(-1)?.kind === "ReturnStmt") out.line("    " + res);
  out.line("}");
  out.comments(fn.after);
  return out.lines;
}

/**
 * `wss.on("connection", (ws) => { ... })` → `async fn ws_connection(ws: WsClient, mut events: WsEvents)`:
 * the handler's statements, then one match arm per listener in a loop over the events.
 * As in Node, each listener runs whole: it locks the shared variables it uses until it ends.
 */
function emitWsConnection(fn: FnDecl, server: WsServer, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  const app = ctx.express!;
  if (!app.staticsEmitted) {
    app.staticsEmitted = true;
    emitSharedStatics(app, out, ctx);
  }
  out.comments(comments, { doc: true });
  ctx.currentRet = UNIT;
  ctx.currentFn = fn.name;
  ctx.inAsync = true;
  ctx.pushScope();
  // Names of the source, so that the loop's own variables do not hide them.
  const written = new Set<string>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(collect);
    else if (node && typeof node === "object") for (const [key, value] of Object.entries(node)) {
      if (key === "name" && typeof value === "string") written.add(rustName(value));
      else if (key !== "comments" && key !== "after" && key !== "endComments") collect(value);
    }
  };
  collect(fn.body);
  const events = ctx.freshName("events", written);
  const event = ctx.freshName("event", [...written, events]);
  const used = new Set<string>();
  forEachExpr(fn.body, e => { if (e.kind === "Identifier") used.add(e.name); });
  const socket = rustName(server.socket);
  ctx.declare(server.socket, { rustName: socket, ty: WS_CLIENT, mutable: false });
  out.line(`async fn ${rustName(fn.name)}(${used.has(server.socket) ? socket : "_"}: WsClient, mut ${events}: WsEvents) {`);
  out.indent();
  for (const name of server.shared) {
    const param = wsSharedParam(server, name, ctx);
    const shared = app.shared.get(name)!;
    const rn = rustName(name);
    if (shared.readOnly) {
      if (/[A-Z]/.test(rn)) out.line("#[allow(non_snake_case)]");
      out.line(isCopy(param.ty) ? `let ${rn} = *${shared.staticName};` : `let ${rn} = &*${shared.staticName};`);
      ctx.declare(name, { rustName: rn, ty: param.ty, mutable: false, ...(!isCopy(param.ty) && { mode: "ref" as const }) });
      continue;
    }
    // Locked by lockShared before its first use.
    ctx.handlerGuards ??= new Map();
    ctx.handlerGuards.set(name, { lock: lockCall(shared, ctx), guard: ctx.freshName(rn + "_guard", written), alias: rn,
      mutated: ctx.mutated.has(param), copy: isCopy(param.ty), ty: param.ty });
    ctx.declare(name, { rustName: rn, ty: param.ty, mutable: true });
  }
  const guards = ctx.handlerGuards;
  const listeners = new Set(server.events.map(e => e.stmt));
  const prologue = fn.body.body.filter(s => !listeners.has(s));
  try {
    if (guards) ctx.guardSegments = guardSegments(prologue, guards, ctx);
    for (const s of prologue) emitStmt(s, UNIT, out, ctx);
    // The handler has run: the listeners lock the shared variables again.
    if (guards) for (const [name, g] of guards) {
      if (ctx.lookup("#guard " + name)?.mutable !== true) continue;
      out.line(`drop(${g.guard});`);
      ctx.declare("#guard " + name, { rustName: g.guard, ty: UNIT, mutable: false });
    }
    const header = out.lines.length;
    out.line(`while let Some(${event}) = ${events}.next().await {`);
    out.indent();
    out.line(`match ${event} {`);
    out.indent();
    const loop = { loops: ctx.loops.length, armDepth: ctx.armDepth, tries: ctx.tryLabels.length, labeled: false };
    ctx.eventLoop = loop;
    for (const { kind, arrow, stmt } of server.events) {
      const spec = WS_EVENTS[kind];
      ctx.pushScope();
      const fields = spec.params.map((p, i) => {
        const param = arrow.params[i];
        if (!param) return "_";
        const rn = rustName(param.name);
        ctx.declare(param.name, { rustName: rn, ty: p.ty, mutable: true });
        let usedHere = false;
        const body = arrow.body.kind === "Block" ? arrow.body.body : [{ kind: "ExprStmt" as const, expr: arrow.body, pos: arrow.pos }];
        forEachExpr(body, e => { if (e.kind === "Identifier" && e.name === param.name) usedHere = true; });
        return usedHere ? (ctx.mutated.has(param) ? "mut " : "") + rn : "_";
      });
      out.comments(stmt.comments);
      out.comments(arrow.comments);
      out.line(`WsEvent::${spec.variant}(${fields.join(", ")}) => {`);
      out.indent();
      const body = arrow.body.kind === "Block" ? arrow.body.body : [{ kind: "ExprStmt" as const, expr: arrow.body, pos: arrow.pos }];
      if (guards) ctx.guardSegments = guardSegments(body, guards, ctx);
      for (const s of body) emitStmt(s, UNIT, out, ctx);
      if (arrow.body.kind === "Block") out.comments(arrow.body.endComments, { blankLines: false });
      out.dedent();
      out.line("}");
      out.comments(arrow.after);
      out.comments(stmt.after);
      ctx.popScope();
    }
    const kinds = new Set(server.events.map(e => e.kind));
    // Without an error listener, Node.js ends the process on an error event.
    if (!kinds.has("error")) out.line("WsEvent::Error(error) => ws_unhandled_error(error),");
    if (!kinds.has("message") || !kinds.has("close")) out.line("_ => {}");
    out.dedent();
    out.line("}");
    out.dedent();
    out.line("}");
    if (loop.labeled) out.lines[header] = out.lines[header]!.replace("while let", "'events: while let");
    out.comments(fn.body.endComments, { blankLines: false });
  } finally {
    ctx.eventLoop = undefined;
    ctx.handlerGuards = undefined;
    ctx.guardSegments = undefined;
    ctx.inAsync = false;
    ctx.popScope();
  }
  out.dedent();
  out.line("}");
  out.comments(fn.after);
  return out.lines;
}

/** `const users: User[] = [];` used by handlers → `static USERS: LazyLock<Mutex<Vec<User>>>`. */
function emitSharedStatics(app: ExpressApp, out: Out, ctx: Ctx): void {
  emitRateLimitStatics(app, out, ctx);
  emitUploadStatics(app, out);
  if (!app.shared.size) return;
  // Without a Mutex when no handler modifies it (a pg pool, settings...).
  const ws = app.ws;
  for (const shared of app.shared.values()) {
    const name = shared.name;
    shared.readOnly = !(shared.kept && ctx.mutated.has(shared.decl)) &&
      app.routes.every(r => !r.shared.includes(name) || !ctx.mutated.has(sharedParam(r, name, ctx))) &&
      (!ws?.shared.includes(name) || !ctx.mutated.has(wsSharedParam(ws, name, ctx)));
    // The connection handler locks between its events, across the await of the next one.
    shared.asyncLock = !shared.readOnly && (app.routes.some(r => r.shared.includes(name) && hasAwait(r.fn.body.body)) || !!ws?.shared.includes(name));
  }
  const lazy = imported("LazyLock", "std::sync::LazyLock", ctx);
  const mutex = [...app.shared.values()].some(s => !s.readOnly && !s.asyncLock) ? imported("Mutex", "std::sync::Mutex", ctx) : "";
  for (const shared of app.shared.values()) {
    const t = resolveType(shared.type, ctx.types);
    ctx.pushScope();
    // const ID = /^\d+$/: the static compiles the pattern itself (regex.ts).
    const init = regexConstant(shared.decl.init!, ctx) ?? withConstantReads(shared.decl.init!, ctx, () => emitOwned(shared.decl.init!, ctx, t));
    ctx.popScope();
    if (!shared.kept) out.comments(shared.decl.comments);
    const type = renderType(t, ctx.uses);
    const lock = shared.asyncLock ? "tokio::sync::Mutex" : mutex;
    out.line(shared.readOnly ? `static ${shared.staticName}: ${lazy}<${type}> = ${lazy}::new(|| ${init});`
      : `static ${shared.staticName}: ${lazy}<${lock}<${type}>> = ${lazy}::new(|| ${lock}::new(${init}));`);
    if (!shared.kept) out.comments(shared.decl.after);
  }
  out.line();
}

/** A request that stopped with an error leaves the variable usable for the next ones (expressCaught.ts). */
function lockCall(shared: Shared, ctx: Ctx): string {
  if (shared.asyncLock) return `${shared.staticName}.lock().await`;
  return `${shared.staticName}.lock().unwrap_or_else(${imported("PoisonError", "std::sync::PoisonError", ctx)}::into_inner)`;
}

/** The parameter of a handler for a shared variable (after the path parameters, in order of use). */
function sharedParam(route: Route, name: string, ctx: Ctx): ParamInfo {
  return ctx.fns.get(route.fn.name)!.params.slice(route.params.length).find(p => p.name === name)!;
}

function wsSharedParam(ws: WsServer, name: string, ctx: Ctx): ParamInfo {
  return ctx.fns.get(ws.fn.name)!.params.slice(1).find(p => p.name === name)!;
}

/** `const pool = new pg.Pool(...)` also used in main: a reference to its static. */
function emitKeptShared(s: LetDecl, out: Out, ctx: Ctx): boolean {
  const shared = ctx.express && [...ctx.express.shared.values()].find(x => x.decl === s && x.kept);
  if (!shared) return false;
  if (!shared.readOnly) fail(`\`${s.name}\` is modified, so only the route handlers can use it`, s.pos, "keep it out of main, or do not modify it");
  const t = resolveType(shared.type, ctx.types);
  const rn = rustName(s.name);
  if (/[A-Z]/.test(rn)) out.line("#[allow(non_snake_case)]");
  out.line(isCopy(t) ? `let ${rn} = *${shared.staticName};` : `let ${rn} = &*${shared.staticName};`);
  ctx.declare(s.name, { rustName: rn, ty: t, mutable: false, ...(!isCopy(t) && { mode: "ref" as const }) });
  return true;
}

const hasAwait = (stmts: Stmt[]) => {
  let found = false;
  forEachExpr(stmts, e => { if (e.kind === "CallExpr" && e.awaited) found = true; });
  return found;
};

/** `const x = f(); if (!x) { ... }`: the `if` is emitted with the declaration (let-else). */
function letElsePartner(s: Stmt, ctx: Ctx): Stmt | undefined {
  const next = s.kind === "LetDecl" ? ctx.following.get(s)?.[0] : undefined;
  return next?.kind === "IfStmt" && !next.else && guardedName(next.test) === (s as LetDecl).name ? next : undefined;
}

/** `!x` or `x === undefined`: the variable a let-else guard tests. */
function guardedName(test: Expr): string | undefined {
  if (test.kind === "UnaryExpr" && test.op === "!" && test.operand.kind === "Identifier") return test.operand.name;
  const none = noneTest(test);
  return none && !none.present && none.subject.kind === "Identifier" ? none.subject.name : undefined;
}

/** Shared variables used by statements, in declaration order. */
function sharedNames(stmts: Stmt[], guards: Map<string, unknown>): string[] {
  const used = new Set<string>();
  forEachExpr(stmts, e => { if (e.kind === "Identifier" && guards.has(e.name)) used.add(e.name); });
  return [...guards.keys()].filter(name => used.has(name));
}

/** Statement lists inside a compound statement. */
function innerLists(s: Stmt): Stmt[][] {
  const list = (x: Stmt | undefined): Stmt[][] => !x ? [] : [x.kind === "Block" ? x.body : [x]];
  switch (s.kind) {
    case "IfStmt": return [...list(s.then), ...list(s.else)];
    case "LoopStmt": case "ForOfStmt": return list(s.body);
    case "SwitchStmt": return s.cases.map(c => c.body);
    case "Block": return [s.body];
    case "TryStmt": return [s.block, s.handler, s.finalizer].flatMap(b => b ? [b.body] : []);
    default: return [];
  }
}

/** For each statement of the lists: the shared variables it and the next ones use before an await. */
function guardSegments(stmts: Stmt[], guards: Map<string, unknown>, ctx: Ctx, map = new WeakMap<Stmt, string[]>()): WeakMap<Stmt, string[]> {
  let segment = new Set<string>();
  for (let i = stmts.length - 1; i >= 0; i--) {
    const s = stmts[i]!;
    const partner = letElsePartner(s, ctx);
    const parts = partner ? [s, partner] : [s];
    if (hasAwait(parts)) {
      segment = new Set();
      for (const inner of [...innerLists(s), ...(partner ? innerLists(partner) : [])]) guardSegments(inner, guards, ctx, map);
    } else for (const name of sharedNames(parts, guards)) segment.add(name);
    map.set(s, [...segment]);
  }
  return map;
}

/** Expressions a compound statement evaluates before its body. */
function headOf(s: Stmt): Stmt[] {
  const expr = (e: Expr | undefined): Stmt[] => e ? [{ kind: "ExprStmt", expr: e, pos: e.pos }] : [];
  switch (s.kind) {
    case "IfStmt": return [...expr(s.test), ...(s.else?.kind === "IfStmt" ? headOf(s.else) : [])];
    case "LoopStmt": return [...(s.init ? [s.init] : []), ...expr(s.test), ...expr(s.update)];
    case "ForOfStmt": return expr(s.iterable);
    case "SwitchStmt": return [...expr(s.subject), ...s.cases.flatMap(c => c.tests.flatMap(expr))];
    case "LetDecl": return expr(s.init);
    default: return [];
  }
}

/**
 * Async route handler: Node runs the code between two awaits without interruption,
 * and other requests run during an await. A shared variable is locked before the
 * first statement that uses it, and unlocked before each await.
 */
function lockShared(s: Stmt, out: Out, ctx: Ctx): void {
  const guards = ctx.handlerGuards;
  if (!guards) return;
  const partner = letElsePartner(s, ctx);
  const parts = partner ? [s, partner] : [s];
  const names = (stmts: Stmt[]) => sharedNames(stmts, guards);
  const held = (name: string) => ctx.lookup("#guard " + name)?.mutable === true;
  if (hasAwait(parts)) {
    const simple = !partner && ["ExprStmt", "LetDecl", "ReturnStmt", "ThrowStmt"].includes(s.kind);
    const [name] = names(simple ? parts : headOf(s));
    if (name) fail(simple ? `this await is in a statement that uses the shared variable \`${name}\``
      : `this statement waits in its body, so its condition cannot use the shared variable \`${name}\``, s.pos,
      simple ? "await into a const first: const value = await f(); then use it" : `read ${name} into a const before it`);
    for (const [shared, g] of guards) if (held(shared)) {
      out.line(`drop(${g.guard});`);
      ctx.declare("#guard " + shared, { rustName: g.guard, ty: UNIT, mutable: false });
    }
    return;
  }
  // The first statement that needs a variable locks every variable of its segment, in
  // declaration order: two handlers never wait for each other's locks.
  const needed = names(parts);
  if (needed.every(held)) return;
  const segment = ctx.guardSegments?.get(s) ?? needed;
  for (const name of [...guards.keys()].filter(n => segment.includes(n) || needed.includes(n))) {
    if (held(name)) continue;
    const g = guards.get(name)!;
    out.line(`let ${g.mutated ? "mut " : ""}${g.guard} = ${g.lock};`);
    out.line(`let ${g.alias} = &${g.mutated ? "mut " : ""}*${g.guard};`);
    ctx.declare(name, g.copy ? { rustName: "*" + g.alias, ty: g.ty, mutable: true }
      : { rustName: g.alias, ty: g.ty, mutable: true, mode: g.mutated ? "mut" : "ref" });
    ctx.declare("#guard " + name, { rustName: g.guard, ty: UNIT, mutable: true });
  }
}

/** `const app = express();` → the Axum router: every route of the file, then the middleware. */
function emitRouter(app: ExpressApp, out: Out, ctx: Ctx): void {
  emitRateLimitStart(app, out, ctx);
  out.comments(app.decl.comments);
  const router = imported("Router", "axum::Router", ctx);
  const name = rustName(app.app);
  ctx.declare(app.app, { rustName: name, ty: ty("axum::Router"), mutable: false });
  out.line(`let ${name} = ${router}::new()`);
  const paths = new Map<string, Route[]>();
  for (const r of app.routes) paths.set(r.axumPath, [...(paths.get(r.axumPath) ?? []), r]);
  withCatchAll(paths, app.routes);
  for (const [path, routes] of paths) {
    const [first, ...others] = routes;
    // A handler of an imported module: products::list.
    const handler = (r: Route) => (r.module ? app.moduleNames!.get(r.module) + "::" : "") + rustName(r.fn.name);
    const chain = `${imported(first!.method, "axum::routing::" + first!.method, ctx)}(${handler(first!)})` +
      others.map(r => `.${r.method}(${handler(r)})`).join("");
    // The comments of a router and of its app.use, before its first route.
    out.indent();
    for (const r of routes) out.comments(r.mountComments);
    out.dedent();
    out.line(`    .route(${rustStringLiteral(path)}, express_route(${chain}, "${allowList(routes)}")${catchAllLayer(path, ctx)})`);
  }
  const scope = requestScope(ctx);
  out.line("    .fallback(express_not_found)" + (app.middleware.some(m => m.kind !== "cookies") || scope ? "" : ";"));
  // The last layer runs first: Express runs middleware in declaration order.
  const layers = app.middleware.filter(m => m.kind !== "cookies").reverse();
  if (layers.length) {
    layers.forEach((m, i) => {
      const handler = m.layer ? rustName(m.layer) : m.format ? `express_${m.kind}_${m.format}` : "express_" + m.kind;
      const layer = m.files ? emitStaticLayer(m.files, ctx) : m.helmet ? emitHelmetLayer(m.helmet, ctx)
        : `${imported("from_fn", "axum::middleware::from_fn", ctx)}(${m.limit ? limitedLayer(handler, m.limit) : handler})`;
      out.indent();
      out.comments(m.comments);
      out.dedent();
      out.line(`    .layer(${layer})${i === layers.length - 1 && !scope ? ";" : ""}`);
    });
  }
  if (scope) out.line(`    .layer(${scope});`);
  out.comments(app.decl.after);
}

/** `app.listen(port, () => ...)`: binds the port, runs the callback, then serves forever. */
function emitListen(call: CallExpr, out: Out, ctx: Ctx): void {
  const [port, ready] = call.args;
  // const port = Number(process.env.PORT) || 3000: a double, which express_serve checks.
  const t = inferType(port!, ctx).name === "f64" && port!.kind !== "Literal" ? ty("f64") : I32;
  checkFieldValue(port!, t, "port", ctx);
  const code = emitExpr(port!, ctx, t);
  const callback = ready ? emitClosure(ready as ArrowExpr, ctx, ty("Fn", UNIT)) : "|| {}";
  const app = rustName(ctx.express!.app);
  const ws = ctx.express!.ws;
  if (ctx.express!.socketIO) for (const line of emitSocketServer(ctx.express!.socketIO, app, ctx)) out.line(line);
  if (ws) {
    // new WebSocketServer({ server }): the upgrades reach the connection handler before Express.
    out.comments(ws.comments);
    out.line(`let ${app} = ws_server(${app}, ${ws.path ? `Some(${rustStringLiteral(ws.path)})` : "None"}, ${rustName(ws.fn.name)});`);
    out.comments(ws.after);
  }
  out.line(ctx.inAsync ? `express_serve(${app}, ${code}, ${callback}).await;` : `express_listen(${app}, ${code}, ${callback});`);
}

function emitContract(c: Contract, out: Out, ctx: Ctx, ret: Ty, result?: string): void {
  ctx.pushScope();
  if (c.result) {
    if (ret.name === "()" || !result) fail("ensures requires a function that returns a value", c.pos);
    if (c.result.type && renderType(resolveType(c.result.type, ctx.types)) !== renderType(ret))
      fail("the type of the ensures result must be " + renderType(ret), c.result.pos);
    ctx.declare(c.result.name, { rustName: result, ty: ret, mutable: false });
  }
  const condition = emitExpr(c.condition, ctx);
  if (inferType(c.condition, ctx).name !== "bool")
    fail("the condition of " + c.kind + " must be a boolean", c.pos);
  checkContractPurity(c.condition, ctx);
  const message = (c.result ? "postcondition violated: " : "precondition violated: ") + c.source;
  out.comments(c.comments);
  out.line(`assert!(${condition}, "{}", ${rustStringLiteral(message)});`);
  out.comments(c.after);
  ctx.popScope();
}

/** Resolve missing arguments in declaration order before checking contracts. */
function emitDefaults(params: ParamInfo[], out: Out, ctx: Ctx): void {
  for (const p of params) {
    if (!p.defaultValue) continue;
    const name = rustName(p.name);
    checkFieldValue(p.defaultValue, p.ty, "default for " + p.name, ctx);
    const fallback = emitOwned(p.defaultValue, ctx, p.ty);
    const mut = ctx.mutated.has(p) ? "mut " : "";
    out.line(`let ${mut}${name} = match ${name} { Some(value) => value, None => ${fallback} };`);
  }
}

/** An immediately invoked closure gives early returns and `?` one shared exit. */
export function emitBody(block: Block, ret: Ty, fnName: string, pos: number, out: Out, ctx: Ctx, params: ParamInfo[]): void {
  const stmts = block.body;
  const post = block.contracts?.filter(c => c.kind === "ensures") ?? [];
  const result = post.length ? ctx.freshName("__rust_ts_result") : undefined;
  if (ret.name !== "()" && !alwaysReturns(stmts, ctx)) {
    fail(`\`${fnName}\` must return a value of type \`${renderType(ret)}\` on every path`, pos, "add a `return` at the end of the function");
  }
  out.indent();
  emitDefaults(params, out, ctx);
  emitConstantAliases(block, out, ctx);
  for (const c of block.contracts ?? []) {
    if (c.kind === "requires") emitContract(c, out, ctx, ret);
  }
  if (result) {
    out.line(`let ${result} = (|| -> ${renderType(ret, ctx.uses)} {`);
    out.indent();
    ctx.pushScope();
  }
  stmts.forEach((s, i) => {
    const last = i === stmts.length - 1;
    if (last && s.kind === "ReturnStmt") {
      out.comments(s.comments);
      if (s.value) out.line(okValue(emitReturnValue(s.value, ret, s.pos, ctx), ctx));
      else if (ctx.resultMode) out.line("Ok(())");
      out.comments(s.after);
    } else if (last && s.kind === "SwitchStmt" && ret.name !== "()" && !ctx.resultMode && tailSwitch(s, ctx)) {
      // Every case ends with its only `return`: the match itself is the function's value.
      out.comments(s.comments);
      emitSwitch(s, ret, out, ctx, true);
      out.comments(s.after);
    } else {
      emitStmt(s, ret, out, ctx);
    }
  });
  if (ctx.resultMode && !alwaysReturns(stmts, ctx)) out.line("Ok(())");
  out.comments(block.endComments, { blankLines: false });
  if (result) {
    ctx.popScope();
    out.dedent();
    out.line("})();");
    for (const c of post) emitContract(c, out, ctx, ret, result);
    out.line(result);
  }
  out.dedent();
}

function alwaysReturns(stmts: Stmt[], ctx: Ctx): boolean {
  const last = stmts[stmts.length - 1];
  if (!last) return false;
  if (last.kind === "ReturnStmt" || last.kind === "ThrowStmt") return true;
  if (last.kind === "Block") return alwaysReturns(last.body, ctx);
  // The finally block cannot return: a try/finally leaves when its try block does.
  if (last.kind === "TryStmt") return alwaysReturns(last.block.body, ctx) && (!last.handler || alwaysReturns(last.handler.body, ctx));
  if (last.kind === "IfStmt") return !!last.else && alwaysReturns([last.then], ctx) && alwaysReturns([last.else], ctx);
  // Exhaustive switch (as TypeScript checks it) where every case returns.
  if (last.kind === "SwitchStmt") return switchCovers(last, ctx) && last.cases.every(c => alwaysReturns(caseBody(c), ctx));
  return neverEnds(last); // while (true) without a break
}

/** In a function returning Result<T, RustTsError>, its values are Ok(value). */
const okValue = (code: string, ctx: Ctx) => ctx.resultMode ? `Ok(${code})` : code;

function emitReturnValue(value: Expr, ret: Ty, pos: number, ctx: Ctx): string {
  if (ctx.generatorResult && ret.name === "()") {
    const { type, slot } = ctx.generatorResult;
    checkFieldValue(value, type, "the final value of the generator", ctx);
    return `{ *${slot}.lock().unwrap() = Some(${emitOwned(value, ctx, type)}); }`;
  }
  const borrowed = emitWritableReturn(value, ctx) ?? emitBorrowedReturn(value, ret, ctx) ?? emitLentReturn(value, ctx);
  if (borrowed) return borrowed;
  if (ret.name === "Fn" && !ret.asyncFn && !ret.stored && value.kind === "ArrowExpr") return returnedArrow(value, ret, ctx) ?? "move " + emitOwned(value, ctx, ret);
  const made = emitReturnedFunction(value, ret, ctx);
  if (made !== undefined) return made;
  if (ret.name === "()") fail("this function returns nothing (`void`)", pos, "remove the value, or declare a return type");
  return emitOwned(value, ctx, ret);
}

// ---------- statements ----------

export function inlineYield(value: Expr, received: string, ctx: Ctx): string {
  const out = new Out();
  emitStmt({ kind: "YieldStmt", value, pos: value.pos, closes: ctx.closingYield }, UNIT, out, ctx);
  return "{ " + out.lines.join("\n") + " " + received + " }";
}

function emitStmt(s: Stmt, ret: Ty, out: Out, ctx: Ctx): void {
  if (ctx.absorbed.has(s)) return;
  lockShared(s, out, ctx);
  out.comments(s.comments);
  emitStmtCode(s, ret, out, ctx);
  out.comments(s.after);
  // `if (this.cache === undefined) { this.cache = load(); }`: the next statements read the value.
  for (const line of narrowAssigned(s, ctx)) out.line(line);
}

function emitStmtCode(s: Stmt, ret: Ty, out: Out, ctx: Ctx): void {
  switch (s.kind) {
    case "LoopStmt":
    case "ForOfStmt":
      return emitLoop(s, ret, out, ctx);
    case "SwitchStmt":
      return emitSwitch(s, ret, out, ctx);
    case "LoopControl": {
      if (s.label) return emitJump(s, out, ctx);
      if (s.op === "break" && ctx.switches.at(-1) === ctx.loops.length) {
        fail("`break` in the middle of a case is not supported", s.pos,
          "a case ends at its last `break`: restructure with if/else");
      }
      const loop = ctx.loops.at(-1);
      if (!loop || loop.armDepth !== ctx.armDepth) fail(s.op + " requires a loop", s.pos);
      if (s.op === "continue" && loop.update) {
        loop.needsLabel = true;
        out.line("break 'step_" + ctx.loops.length + ";");
      } else if ((s.op === "break" && loop.update) || ctx.tryLabels.length > loop.tries) {
        // Rust requires a label from inside the labeled block of a try.
        loop.hasBreak = true;
        out.line(`${s.op} ${loop.label ?? "'outer_" + ctx.loops.length};`);
      } else out.line(s.op + ";");
      return;
    }
    case "LetDecl":
      if (ctx.express?.decl === s) emitRouter(ctx.express, out, ctx);
      else if (emitKeptShared(s, out, ctx)) return;
      else if (emitConstantDecl(s, out, ctx)) return;
      else if (!emitLetElse(s, ret, out, ctx)) {
        const code = emitLet(s, ctx);
        if (code) out.line(code);
        if (!s.pattern) recordResult(ctx.lookup(s.name), s.init);
      }
      return;
    case "ThrowStmt":
      closeStreams(ctx, false).forEach(line => out.line(line));
      out.line(emitThrow(s, ctx));
      return;
    case "TryStmt":
      return emitTry(s, ret, out, ctx);
    case "ReturnStmt":
      if (ctx.eventLoop && ctx.armDepth === ctx.eventLoop.armDepth) {
        // A listener ends: the connection waits for its next event.
        const loop = ctx.eventLoop;
        if (ctx.tryLabels.slice(loop.tries).some(t => t.node.finalizer))
          fail("`return` in a try/finally of a WebSocket listener is not supported yet", s.pos, "use if/else");
        const labeled = ctx.loops.length > loop.loops || ctx.tryLabels.length > loop.tries;
        if (labeled) loop.labeled = true;
        out.line(labeled ? "continue 'events;" : "continue;");
        return;
      }
      const callback = ctx.callbackReturn;
      if (callback?.armDepth === ctx.armDepth) {
        if (ctx.tryLabels.length > callback.tries)
          fail("`return` inside a try of a callback is not supported yet", s.pos, "keep the value in a variable, and return it after the try");
        if (!s.value) {
          if (callback.type && callback.type.name !== "Option") fail("this return needs a value, like the others of the callback", s.pos);
          out.line(callbackReturnCode(callback, callback.type ? "None" : undefined));
        } else if (callback.type) out.line(callbackReturnCode(callback, emitOwned(s.value, ctx, callback.type)));
        else {
          emitStmt({ kind: "ExprStmt", expr: s.value, pos: s.pos }, ret, out, ctx);
          out.line(callbackReturnCode(callback, undefined));
        }
        return;
      }
      if (ctx.armDepth > 0) {
        fail("`return` in the middle of a match arm", s.pos, "in an arm, only a `return` on the last line is allowed: it gives the arm's value");
      }
      const streams = closeStreams(ctx, true);
      if (streams.length && s.value) {
        // The value is computed before the generator is closed.
        const value = ctx.freshName("value");
        out.line(`let ${value} = ${emitReturnValue(s.value, ret, s.pos, ctx)};`);
        streams.forEach(line => out.line(line));
        out.line(returnCode(value, ctx));
        return;
      }
      streams.forEach(line => out.line(line));
      if (!s.value) {
        if (ret.name === "Option") out.line(returnCode("None", ctx));
        else if (ret.name !== "()") fail(`missing return value (type \`${renderType(ret)}\`)`, s.pos);
        else out.line(returnCode(undefined, ctx));
      } else out.line(returnCode(emitReturnValue(s.value, ret, s.pos, ctx), ctx));
      return;
    case "IfStmt": {
      // `if (typeof x === "number")`: only the branch that runs, or a presence test (typeofCheck.ts).
      const decided = typeofBranch(s, ctx);
      if (decided && "branch" in decided) {
        const branch = decided.branch;
        if (branch?.kind === "Block" && !branch.body.some(st => st.kind === "LetDecl")) branch.body.forEach(st => emitStmt(st, ret, out, ctx));
        else if (branch) emitStmt(branch, ret, out, ctx);
        return;
      }
      if (decided) s = { ...s, test: decided.test };
      // `if (x === undefined) { return; }` → `let Some(x) = x else { return; };`
      const leaves = (body: Stmt[]) => alwaysReturns(body, ctx) || body.at(-1)?.kind === "LoopControl";
      // `if (!user) { return; }` too, with the truthiness of JavaScript (truthiness.ts).
      // A field that the next statements read is a variable from here on (narrowing.ts).
      const block = s.then.kind === "Block" ? s.then.body : [s.then];
      const nested = leaves(block) ? splitGuard(s, ctx) : undefined;
      if (nested) return nested.forEach(part => emitStmt(part, ret, out, ctx));
      const close = !s.else && leaves(block) ? openFields(s.test, ctx.following.get(s) ?? [], ctx) : undefined;
      const guard = absentValues(s, ctx, leaves) ?? absentGuard(s, ctx, leaves, e => emitExpr(e, ctx)) ?? truthyGuard(s, ctx, leaves);
      if (!guard) close?.();
      if (guard) {
        out.line(guard.head);
        emitBlockBody(s.then, ret, out, ctx);
        out.line("};");
        guard.declare();
        return;
      }
      emitIf(s, ret, out, ctx, "if");
      return;
    }
    case "Block":
      out.line("{");
      emitBlockBody(s, ret, out, ctx);
      out.line("}");
      return;
    case "YieldStmt":
      if (!s.closes) out.line(emitYield(s, ctx) + ";");
      else {
        out.line(`if ${emitYield(s, ctx)} {`);
        out.indent();
        emitStmt({ kind: "ReturnStmt", value: undefined, pos: s.pos }, ret, out, ctx);
        out.dedent();
        out.line("}");
      }
      return;
    case "ExprStmt":
      if (s.expr.kind === "CallExpr" && s.expr.callee.kind === "Identifier" &&
          s.expr.callee.name === "unsafe" && ctx.unbound("unsafe")) {
        const comment = s.comments?.at(-1);
        if (!comment || comment.trailing || comment.blankAfter || !/^\/\/\s*SAFETY:\s*\S/.test(comment.text))
          fail("unsafe requires a preceding // SAFETY: explanation", s.pos);
        const fn = s.expr.args[0];
        if (ctx.unsafeBlock || s.expr.awaited || s.expr.typeArgs || s.expr.args.length !== 1 ||
            fn?.kind !== "ArrowExpr" || fn.async || fn.params.length || fn.body.kind !== "Block")
          fail("expected unsafe(() => { ... }) as a standalone statement", s.pos);
        forEachNode(fn.body, n => {
          if (["ArrowExpr", "ReturnStmt", "LoopControl", "FnDecl"].includes(n.kind))
            fail("unsafe blocks cannot contain callbacks or control transfers", s.pos);
        });
        out.line("#[allow(unused_unsafe, unnecessary_transmutes)]");
        out.line("unsafe {");
        ctx.unsafeBlock = true;
        try { emitBlockBody(fn.body, ret, out, ctx); }
        finally { ctx.unsafeBlock = false; }
        out.line("}");
        return;
      }
      // A match used as a statement is a Rust block: no `;`.
      if (isExpressCall(s.expr, ctx, ...ROUTE_METHODS, "use")) return; // registered by emitRouter
      if (isExpressCall(s.expr, ctx, "listen")) emitListen(s.expr, out, ctx);
      else if (s.expr.kind === "MatchExpr") out.line(emitMatch(s.expr, ctx, undefined, true));
      else {
        const code = emitExprStmt(s.expr, ctx);
        // `if let ... { } else { }` (Map counter) is already a complete statement.
        // `if let ... { } else { }` (Map counter) and `{ let guard = ...; }` (Mutex) are complete statements.
        out.line(code.startsWith("if let ") || code.startsWith("{\n") ? code : code + ";");
      }
      return;
    case "FnDecl":
    case "EnumDecl":
    case "UnionDecl":
    case "ClassDecl":
    case "InterfaceDecl":
    case "KindDecl":
      fail("nested declarations are not supported", s.pos, "declare it at file level");
  }
}

/**
 * Block of a match arm `(x) => { ...; return v; }`. As in TypeScript, the final `return`
 * gives the arm's value (a Rust tail expression). No `resultTy`: the match is a statement.
 */
function emitArmBlock(block: Block, resultTy: Ty | undefined, ctx: Ctx, fails = false, callback?: { label: boolean }): string[] {
  const out = new Out();
  const stmts = block.body;
  const last = stmts[stmts.length - 1];
  const tail = last?.kind === "ReturnStmt" ? last : undefined;
  const producesValue = resultTy !== undefined && resultTy.name !== "()";

  if (tail?.value && !producesValue) {
    fail("this arm returns a value that is not used", tail.pos, "use the match value (const x = match(...)) or remove the `return`");
  }
  if (producesValue && !tail?.value && last?.kind !== "ThrowStmt" && !(callback && alwaysReturns(stmts, ctx))) {
    fail("this arm must end with `return value`", last?.pos ?? 0, `the match produces a value of type \`${renderType(resultTy)}\``);
  }

  ctx.armDepth++;
  ctx.pushScope();
  const outside = ctx.callbackReturn;
  const own = callback && returnsEarly(block)
    ? { armDepth: ctx.armDepth, tries: ctx.tryLabels.length, type: producesValue ? resultTy : undefined, fails, ...(callback.label && { label: "'" + ctx.freshName("callback") }) } : undefined;
  ctx.callbackReturn = own;
  try {
    const body = tail ? stmts.slice(0, -1) : stmts;
    for (const s of body) emitStmt(s, ctx.currentRet ?? UNIT, out, ctx);
    if (tail) out.comments(tail.comments);
    if (tail?.value) out.line(fails ? `Ok(${emitOwned(tail.value, ctx, resultTy)})` : tailValue(emitOwned(tail.value, ctx, resultTy)));
    else if (fails && !producesValue && !alwaysReturns(body, ctx)) out.line("Ok(())");
    if (tail) out.comments(tail.after);
    out.comments(block.endComments, { blankLines: false });
  } finally {
    ctx.callbackReturn = outside;
    ctx.popScope();
    ctx.armDepth--;
  }
  if (own?.label) return [`${own.label}: {`, ...out.lines.map(l => l && l.split("\n").map(x => x && "    " + x).join("\n")), "}"];
  return out.lines;
}

/** Body of a block, or a single statement (`if (x) f();`). */
// A new payload must be borrowed from the replacement value. The old pattern
// bindings are valid only up to the assignment, even for the same variant.
function emitBranchStatements(list: Stmt[], ret: Ty, out: Out, ctx: Ctx): void {
  const depth = ctx.narrowings.length;
  for (const [i, st] of list.entries()) {
    emitStmt(st, ret, out, ctx);
    if (i + 1 === list.length) continue;
    const next = assignedTag(st, ctx);
    if (!next) continue;
    const { access, variant, v } = next;
    const rest = list.slice(i + 1);
    if (!variant || !readsPayload(access, rest)) {
      ctx.declare(access.object.name, { ...v });
      continue;
    }
    const mutable = writesTo(access.object, rest, ctx);
    const arm = narrowArm(access, variant, rest, mutable, ctx);
    const subject = v.mode === "mut" ? v.rustName : (mutable ? "&mut " : "&") + v.rustName;
    out.line(`let ${arm.pattern} = ${subject} else { unreachable!() };`);
    if (arm.narrowing) ctx.narrowings.push(arm.narrowing);
    else ctx.declare(access.object.name, { ...v });
  }
  ctx.narrowings.length = depth;
}

function emitBlockBody(s: Stmt, ret: Ty, out: Out, ctx: Ctx): void {
  ctx.pushScope();
  out.indent();
  if (s.kind === "Block") {
    out.comments(s.comments);
    emitBranchStatements(s.body, ret, out, ctx);
    out.comments(s.endComments, { blankLines: false });
  } else emitStmt(s, ret, out, ctx);
  out.dedent();
  ctx.popScope();
}

/** `return`, `break` or `continue` that leaves the statements (not those of their own loops). */
/** `for (;;) { ... }` without a break: only an error or a return leaves it. */
function neverEnds(last: Stmt | undefined): boolean {
  return last?.kind === "LoopStmt" && !lastTest(last) && (!last.test || (last.test.kind === "Literal" && last.test.value === true)) && !leavesEarly(last.body, true);
}

function exitOf(stmts: Stmt[], returns: boolean, depth = 0, inSwitch = false): Stmt | undefined {
  for (const s of stmts) {
    const found = s.kind === "ReturnStmt" || (s.kind === "YieldStmt" && s.closes) ? (returns ? s : undefined)
      : s.kind === "LoopControl" ? (!jumpsOut(s, depth) || (s.op === "break" && inSwitch && !s.label) ? undefined : s)
      : s.kind === "Block" ? exitOf(s.body, returns, depth, inSwitch)
      : s.kind === "IfStmt" ? exitOf([s.then, ...(s.else ? [s.else] : [])], returns, depth, inSwitch)
      : s.kind === "LoopStmt" || s.kind === "ForOfStmt" ? exitOf([s.body], returns, depth + 1, false)
      : s.kind === "SwitchStmt" ? exitOf(s.cases.flatMap(c => c.body), returns, depth, true)
      : s.kind === "TryStmt" ? exitOf([s.block, s.handler, s.finalizer].flatMap(b => b ? [b] : []), returns, depth, inSwitch)
      : undefined;
    if (found) return found;
  }
  return undefined;
}

/**
 * The statements of a catch or finally block, at the level of the try: in their own
 * Rust block when they declare variables (or may lock the shared state of a handler).
 */
function emitClause(block: Block, ret: Ty, out: Out, ctx: Ctx, declare?: () => void): void {
  const braced = block.body.some(s => s.kind === "LetDecl") || (!!ctx.handlerGuards && sharedNames(block.body, ctx.handlerGuards).length > 0);
  if (braced) {
    out.line("{");
    out.indent();
  }
  ctx.pushScope();
  declare?.();
  out.comments(block.comments);
  for (const st of block.body) emitStmt(st, ret, out, ctx);
  out.comments(block.endComments, { blankLines: false });
  ctx.popScope();
  if (braced) {
    out.dedent();
    out.line("}");
  }
}

/**
 * try/catch: the try block is a labeled block that an error leaves with `break`:
 *
 *     let attempt: Result<(), crate::RustTsError> = 'try_1: { ...; Ok(()) };
 *     if let Err(e) = attempt { ... }
 *
 * When the try block always returns or throws, the labeled block gives the error itself.
 * try/finally runs the finally block, then passes the error on (see emitTryFinally).
 */
function emitTry(s: TryStmt, ret: Ty, out: Out, ctx: Ctx): void {
  if (s.finalizer) return emitTryFinally(s, s.finalizer, ret, out, ctx);
  const handler = s.handler!;
  // Nothing in the try block can fail: the catch block never runs.
  if (!ctx.errors.fallibleTries.has(s)) {
    out.line("{");
    emitBlockBody(s.block, ret, out, ctx);
    out.line("}");
    return;
  }
  const label = `try_${ctx.tryLabels.length + 1}`;
  const plain = alwaysReturns(s.block.body, ctx) || neverEnds(s.block.body.at(-1));
  let used = false;
  if (s.param) forEachExpr(handler, e => { if (e.kind === "Identifier" && e.name === s.param) used = true; });
  const error = used ? ctx.freshName(rustName(s.param!)) : undefined;
  const attempt = ctx.freshName("attempt");
  out.line(plain ? `let ${error ?? "_"} = '${label}: {` : `let ${attempt}: Result<(), crate::RustTsError> = '${label}: {`);
  emitLabeled(s, label, plain, undefined, ret, out, ctx);
  if (!plain) out.line("    Ok(())");
  out.line("};");
  const declare = () => { if (error) ctx.declare(s.param!, { rustName: error, ty: ERROR, mutable: false }); };
  if (plain) return emitClause(handler, ret, out, ctx, declare);
  out.line(error ? `if let Err(${error}) = ${attempt} {` : `if ${attempt}.is_err() {`);
  ctx.pushScope();
  declare();
  emitBlockBody(handler, ret, out, ctx);
  ctx.popScope();
  out.line("}");
}

function emitLabeled(s: TryStmt, label: string, plain: boolean, returns: "value" | "option" | undefined, ret: Ty, out: Out, ctx: Ctx): void {
  ctx.tryLabels.push({ node: s, label, plain, returns });
  try {
    emitBlockBody(s.block, ret, out, ctx);
  } finally {
    ctx.tryLabels.pop();
  }
}

/**
 * try/finally: the finally block runs, then the error goes on. A `return` in the try
 * block leaves the labeled block with its value, returned after the finally block:
 *
 *     let attempt: Result<Option<T>, crate::RustTsError> = 'try_1: { ...; break 'try_1 Ok(Some(v)); ...; Ok(None) };
 *     finally...
 *     match attempt { Ok(None) => {} Ok(Some(value)) => return value, Err(error) => return Err(error) }
 */
function emitTryFinally(s: TryStmt, finalizer: Block, ret: Ty, out: Out, ctx: Ctx): void {
  for (const [b, returns] of [[s.block, false], [finalizer, true]] as const) {
    const exit = exitOf(b.body, returns);
    if (exit) fail(`${exit.kind === "ReturnStmt" ? "return in a finally block" : (exit as { op: string }).op + " in a try with finally"} is not supported`,
      exit.pos, "set a variable, and act on it after the try statement");
  }
  const returns = containsReturn(s.block.body) || (ctx.closingYield && hasInlineYield(s.block.body));
  if (!ctx.errors.fallibleTries.has(s) && !returns) {
    out.line("{");
    emitBlockBody(s.block, ret, out, ctx);
    out.line("}");
    return emitClause(finalizer, ret, out, ctx);
  }
  const label = `try_${ctx.tryLabels.length + 1}`;
  const leaves = alwaysReturns(s.block.body, ctx);
  const error = ctx.freshName("error");
  const attempt = ctx.freshName("attempt");
  const value = renderType(ret, ctx.uses);
  if (!returns) {
    out.line(leaves ? `let ${error} = '${label}: {` : `let ${attempt}: Result<(), crate::RustTsError> = '${label}: {`);
    emitLabeled(s, label, leaves, undefined, ret, out, ctx);
    if (!leaves) out.line("    Ok(())");
    out.line("};");
    emitClause(finalizer, ret, out, ctx);
    if (leaves) return out.line(passOn(error, s, ctx));
    out.line(`if let Err(${error}) = ${attempt} {`);
    out.line("    " + passOn(error, s, ctx));
    out.line("}");
    return;
  }
  out.line(`let ${attempt}: Result<${leaves ? value : `Option<${value}>`}, crate::RustTsError> = '${label}: {`);
  emitLabeled(s, label, false, leaves ? "value" : "option", ret, out, ctx);
  if (!leaves) out.line("    Ok(None)");
  out.line("};");
  emitClause(finalizer, ret, out, ctx);
  const unit = ret.name === "()";
  const result = unit ? "()" : ctx.freshName("value");
  const arm = (code: string) => code.replace(/;$/, ",");
  out.line(`match ${attempt} {`);
  if (!leaves) out.line("    Ok(None) => {}");
  out.line(`    Ok(${leaves ? result : `Some(${result})`}) => ${arm(returnCode(unit ? undefined : result, ctx))}`);
  out.line(`    Err(${error}) => ${arm(passOn(error, s, ctx))}`);
  out.line("}");
}

/** `return value;`, or `break 'try_1 Ok(Some(value));` inside the try block of a try/finally. */
function returnCode(value: string | undefined, ctx: Ctx): string {
  const pending = [...ctx.tryLabels].reverse().find(t => t.returns);
  if (pending) {
    const v = value ?? "()";
    return `break '${pending.label} ${pending.returns === "option" ? `Ok(Some(${v}))` : `Ok(${v})`};`;
  }
  if (value === undefined) return ctx.handlerResponse ? `return ${ctx.handlerResponse};` : ctx.resultMode ? "return Ok(());" : "return;";
  return `return ${okValue(value, ctx)};`;
}

interface CounterLoop {
  init: LetDecl & { init: Expr };
  end: Expr;
  /** The array of `i < xs.length`. */
  length?: Expr & { kind: "Identifier" };
  used: boolean;
  /** Every use is an index of an array, or the start of an inner index. */
  indexOnly: boolean;
}

// Range bounds are evaluated once in Rust. Only lower stable bounds and
// counters that are not assigned inside the body.
/** `inner`: this loop starts from the counter of an outer loop, which is not declared yet. */
function counterLoop(s: import("../ast.js").LoopStmt, ctx: Ctx, inner = false): CounterLoop | undefined {
  const { init, test, update } = s;
  if (ctx.inConst) return; // a `const fn` has no `for`
  if (init?.kind !== "LetDecl" || !init.mutable || !init.init || init.pattern || !simpleStart(init.init) ||
      (!inner && !["i32", "usize"].includes(inferType(init.init, ctx).name)) ||
      (init.type && resolveType(init.type, ctx.types).name !== "i32") ||
      test?.kind !== "BinaryExpr" || test.op !== "<" ||
      test.left.kind !== "Identifier" || test.left.name !== init.name ||
      update?.kind !== "AssignExpr" || update.target.kind !== "Identifier" ||
      update.target.name !== init.name || update.op !== "+=" ||
      update.value.kind !== "Literal" || update.value.value !== 1) return;
  const end = test.right;
  const length = end.kind === "MemberExpr" && end.property === "length" && end.object.kind === "Identifier"
    && inferType(end.object, ctx).name === "Vec" ? end.object : undefined;
  const bound = length ?? (end.kind === "Identifier" ? end : undefined);
  if (!bound && end.kind !== "Literal") return;
  // An inner loop is examined before its variables are declared: only the length of an array is known.
  if (inner && !length) return;
  if (bound?.name === init.name || inferType(end, ctx).name !== "i32") return;
  let stable = true;
  let used = false;
  const start = init.init;
  let indexOnly = !!length && (inner || inferType(start, ctx).name === "usize" ||
    start.kind === "Literal" && /^\d+$/.test(start.raw));
  const indices = indexOnly ? innerStarts(s.body, init.name, loop => !!counterLoop(loop, ctx, true)?.indexOnly) : new Set<Expr>();
  const indexed = new Set<Expr>();
  forEachExpr([s.body], e => {
    if (e.kind === "IndexExpr") {
      indices.add(e.index);
      indexed.add(e.object);
    }
    if (e.kind !== "Identifier") return;
    // Assigning an element cannot resize its containing vector.
    if (ctx.writes.has(e) && (e.name === init.name || (e.name === bound?.name && !indexed.has(e)))) stable = false;
    if (e.name === init.name) {
      used = true;
      if (!indices.has(e)) indexOnly = false;
    }
  });
  if (!stable) return;
  return { init: init as CounterLoop["init"], end, length, used, indexOnly };
}

function rangeHeader(s: import("../ast.js").LoopStmt, ctx: Ctx): string | ParallelLoop | undefined {
  const loop = counterLoop(s, ctx);
  if (!loop) return;
  const { init, end, length, used, indexOnly } = loop;
  if (!indexOnly && inferType(init.init, ctx).name !== "i32") return;
  // Restrict the rewrite to a single expression without nested bindings.
  // Every use of both the array and counter must be the same element access.
  const body = s.body.kind === "Block" && s.body.body.length === 1 ? s.body.body[0] : s.body;
  if (length && indexOnly && used && init.init.kind === "Literal" && init.init.value === 0 && body?.kind === "ExprStmt" &&
      isCopy(inferType(length, ctx).args[0] ?? UNKNOWN)) {
    const accesses: Expr[] = [];
    const operands = new Set<Expr>();
    let safe = true;
    forEachExpr([body], e => {
      if (e.kind === "ArrowExpr" || e.kind === "MatchExpr") safe = false;
      if (e.kind === "IndexExpr" && e.object.kind === "Identifier" && e.object.name === length.name &&
          e.index.kind === "Identifier" && e.index.name === init.name) {
        operands.add(e.object);
        operands.add(e.index);
        accesses.push(e);
      }
      if (e.kind === "Identifier" && (e.name === length.name || e.name === init.name) && !operands.has(e))
        safe = false;
    });
    if (safe && accesses.length) {
      const target = body.expr.kind === "AssignExpr" ? body.expr.target : undefined;
      const mutable = target && accesses.includes(target);
      const name = ctx.freshName("value");
      for (const access of accesses)
        ctx.iteratedAccess.set(access, mutable ? access === target ? "*" + name : "(*" + name + ")" : name);
      return `for ${name} in ${emitExpr(length, ctx)}.${mutable ? "iter_mut()" : "iter().copied()"}`;
    }
  }
  const parallel = used && parallelLoop(init, end, length, body, ctx);
  if (parallel) return parallel;
  const stop = indexOnly && length ? emitExpr(length, ctx) + ".len()" : emitExpr(end, ctx);
  const rn = rustName(init.name);
  ctx.declare(init.name, { rustName: rn, ty: indexOnly ? ty("usize") : I32, mutable: false });
  return `for ${used ? rn : "_"} in ${emitExpr(init.init, ctx)}..${stop}`;
}

/** `outer` → `'outer`; the names that Rust or rust-ts uses get a suffix. */
function loopLabel(name: string): string {
  const label = rustName(name).replace(/^r#/, "");
  return "'" + (label !== rustName(name) || /^(static|events|_|(outer|step|try|callback)_\w+)$/.test(label) ? label + "_loop" : label);
}

/** `break outer`, `continue outer` (../labels.ts). */
function emitJump(s: Stmt & { kind: "LoopControl" }, out: Out, ctx: Ctx): void {
  const at = ctx.loops.length - 1 - (s.levels ?? 0), loop = ctx.loops[at];
  if (!loop || loop.armDepth !== ctx.armDepth) return fail(s.op + " requires a loop", s.pos);
  if (ctx.loops.slice(at + 1).some(l => l.stream)) fail(`\`${s.op} ${s.label}\` cannot leave a loop over a generator yet`, s.pos, "leave the inner loop with a plain break");
  if (s.op === "continue" && loop.update) {
    loop.needsLabel = true;
    return out.line(`break 'step_${at + 1};`);
  }
  loop.hasBreak = true;
  out.line(`${s.op} ${loop.label ?? "'outer_" + (at + 1)};`);
}

function emitLoop(s: import("../ast.js").LoopStmt | import("../ast.js").ForOfStmt, ret: Ty, out: Out, ctx: Ctx): void {
  ctx.pushScope();
  let header: string;
  let closes: string | undefined;
  let scoped = false;
  let update: string | undefined;
  let narrowing = false;
  let loopGuard: string | undefined;
  let loopTag: import("./context.js").Narrowing | undefined;
  if (s.kind === "ForOfStmt") {
    const stream = streamLoop(s, ctx);
    if (stream && !s.await && !s.delegate) {
      // Drop the closing guard before a subsequent call on the same iterator.
      scoped = true;
      out.line("{");
      out.indent();
    }
    if (stream) out.line(stream.before);
    closes = stream?.closes;
    header = stream ? stream.header : forOfHeader(s, ctx);
  } else {
    const range = rangeHeader(s, ctx);
    if (typeof range === "string") header = range;
    else if (range) {
      header = range.header;
      if (range.count || range.guard) {
        scoped = true;
        out.line(range.guard ?? "{");
        out.indent();
        if (range.count) out.line(range.count);
      }
    } else {
      if (s.init) {
        scoped = true;
        out.line("{");
        out.indent();
        emitStmt(s.init, ret, out, ctx);
      }
      if (s.test && inferType(s.test, ctx).name !== "bool" && !isTruthyCondition(s.test, ctx)) fail("the loop condition must be a boolean", s.test.pos);
      const tagged = unionLoop(s, ctx);
      loopTag = tagged?.narrowing;
      const loop = tagged ?? narrowedLoop(s, ctx, e => emitCondition(e, ctx));
      header = loop ? loop.header : s.test && !(s.test.kind === "Literal" && s.test.value === true)
        ? "while " + emitCondition(s.test, ctx) : !s.init && !s.update && lentLoop(s.body, ctx) || "loop";
      if (loop) {
        narrowing = true;
        ctx.pushScope();
        loop.declare();
      }
      if (tagged?.guard) loopGuard = withNarrowing(loopTag, ctx, () => emitTagGuard(tagged.guard!, ctx));
      // do { ... } while (test): the test runs after the body (doWhile.ts).
      const last = lastTest(s);
      if (last && inferType(last, ctx).name !== "bool" && !isTruthyCondition(last, ctx)) fail("the loop condition must be a boolean", last.pos);
      if (last) update = `if ${emitCondition({ kind: "UnaryExpr", op: "!", operand: last, pos: last.pos }, ctx)} { break; }`;
      else if (s.update) update = withNarrowing(loopTag, ctx, () => emitExprStmt(s.update!, ctx));
    }
  }
  const label = s.label ? loopLabel(s.label) : undefined;
  const loop = { armDepth: ctx.armDepth, update, needsLabel: false, hasBreak: false, tries: ctx.tryLabels.length, stream: closes, ...(label && { label }) };
  ctx.loops.push(loop);
  const body = new Out();
  withNarrowing(loopTag, ctx, () => emitBlockBody(s.body, ret, body, ctx));
  out.line((loop.hasBreak ? (label ?? "'outer_" + ctx.loops.length) + ": " : "") + header + " {");
  if (loopGuard) out.line(`    if !(${loopGuard}) { break; }`);
  const apart = s.kind === "LoopStmt" && !!lastTest(s) && hidesTested(s);
  if (loop.needsLabel || apart) {
    out.line(loop.needsLabel ? "    'step_" + ctx.loops.length + ": {" : "    {");
    out.indent();
  }
  for (const line of body.lines) out.line(line);
  if (loop.needsLabel || apart) {
    out.dedent();
    out.line("    }");
  }
  const leaves = s.kind === "LoopStmt" && lastTest(s);
  // The test of a do...while that no iteration reaches is left out.
  const end = s.body.kind === "Block" ? s.body.body : [s.body];
  if (update && !(leaves && !loop.needsLabel && (alwaysReturns(end, ctx) || end.at(-1)?.kind === "LoopControl"))) out.line("    " + update.replace(/\n/g, "\n    ") + (leaves ? "" : ";"));
  ctx.loops.pop();
  if (narrowing) ctx.popScope();
  out.line("}");
  // A break: the generator still has its finally blocks to run.
  if (closes) out.line(`${closes}.close().await;`);
  if (scoped) {
    out.dedent();
    out.line("}");
  }
  ctx.popScope();
}

const fullyKnown = (t: Ty): boolean => isKnown(t) && t.args.every(fullyKnown);

/**
 * `for (const x of xs)` → `for x in xs.iter()`; also Set, `m.keys()`, `m.values()` and
 * `for (const [k, v] of m)` → `for (k, v) in m.iter()`. Declares the loop variables.
 */
function forOfHeader(s: ForOfStmt, ctx: Ctx): string {
  const words = splitLoop(s, ctx);
  if (words) return words;
  // Over an iterator chain, or an array chain fused into one iterator (lazyChains.ts).
  const lazy = lazyForOf(s, ctx);
  if (lazy) return lazy;
  // Over a class iterator (classIterators.ts).
  const own = iteratorForOf(s, ctx);
  if (own) return own;
  // The array would keep its disposed elements in JavaScript, and Rust would dispose the ones a break leaves.
  if (s.using) fail("for (using ... of ...) reads a generator or an iterator class", s.pos, "function* open(): Generator<Resource> { yield new Resource(); }");
  const source = iterSource(s.iterable, ctx);
  if (!source || !fullyKnown(source.item)) fail("for...of requires a typed array, Set or Map", s.pos);
  const what = source.kind === "vec" ? "array" : source.kind === "set" ? "Set" : "Map";
  if (writesTo(source.collection, [s.body], ctx) && !leavesWithElement(source.collection, s.body, ctx)) {
    const name = source.collection.kind === "Identifier" ? source.collection.name : "xs";
    fail(`\`${name}\` is modified while it is iterated`, s.pos, source.kind === "vec"
      ? `iterate over a copy: for (const x of [...${name}])`
      : `iterate over a copy: for (const k of Array.from(${name}.keys()))`);
  }
  const recv = wrap(source.collection, ctx, ATOM);
  const mutableSource = (): boolean => {
    let base = source.collection;
    while (base.kind === "IndexExpr" || base.kind === "MemberExpr") base = base.object;
    if (base.kind === "Identifier" && !ctx.lookup(base.name)?.mutable)
      fail(`cannot modify the elements of a constant ${what}`, s.pos, `declare the ${what} with let`);
    return true;
  };
  if (source.kind === "indices" || source.kind === "indexed") return indexedHeader(s, source, recv, ctx);
  if (source.kind === "entries") return entriesHeader(s, source, recv, mutableSource, ctx);
  if (source.kind === "channel") return receiverHeader(s, source, recv, ctx);
  const method = source.kind === "vec" || source.kind === "set" ? "iter" : source.kind;
  if (s.pattern?.kind === "ArrayPattern" && source.item.name === "Vec") return rowHeader(s, s.pattern, source, `${recv}.${method}()`, ctx);
  if (s.pattern) {
    // for (const [n, name] of pairs) → for &(n, ref name) in pairs.iter()
    const p = rustPattern(s.pattern, source.item, true, s.mutable, ctx);
    for (const [b, v] of p.bindings) ctx.declare(b.name, v);
    return `for &${p.code} in ${recv}.${method}()`;
  }
  const item = source.item;
  const rn = rustName(s.name);
  // for (const h of handles) h.join() → `for h in handles`: joining consumes each handle.
  if (item.name === "JoinHandle") {
    const handles = source.collection;
    const v = handles.kind === "Identifier" ? ctx.lookup(handles.name) : undefined;
    if (source.kind !== "vec" || handles.kind !== "Identifier" || !v || v.mode || ctx.reused.has(handles))
      fail("a loop over thread handles consumes them", s.pos, "loop once over a local array of handles, and do not use the array afterwards");
    ctx.declare(s.name, { rustName: rn, ty: item, mutable: s.mutable });
    return `for ${rn} in ${v.rustName}`;
  }
  const copy = isCopy(item);
  const mutated = ctx.mutated.has(s);
  // Move whole partitions to by-value consumers only on the source's last use.
  const xs = source.collection;
  if (source.kind === "vec" && item.name === "Vec" && !mutated && ctx.consumed.has(s) &&
      xs.kind === "Identifier" && !ctx.reused.has(xs)) {
    const v = ctx.lookup(xs.name);
    if (v && (!v.mode || v.mode === "owned")) {
      ctx.declare(s.name, { rustName: rn, ty: item, mutable: s.mutable });
      return `for ${rn} in ${recv}.into_iter()`;
    }
  }
  let used = false;
  forEachExpr([s.body], e => {
    if (e.kind === "Identifier" && e.name === s.name) used = true;
  });
  const local = copy || (item.name === "String" && mutated);
  const byMut = mutated && !local && s.mutable;
  if (byMut && source.kind !== "vec" && source.kind !== "values")
    fail(`the elements of a ${source.kind === "keys" ? "Map's keys" : "Set"} cannot be modified`, s.pos, "copy the element: let y = x; then modify y");
  if (byMut) mutableSource();
  const pattern = !used ? "_" : (local && mutated ? "mut " : "") + rn;
  const box = !byMut && givesBox([s.body], s.name, item, ctx);
  const adapter = copy ? ".copied()" : local ? ".cloned()" : box ? "" : isBoxed(item) ? (byMut ? ".map(Box::as_mut)" : ".map(Box::as_ref)")
    : item.name === "String" ? ".map(String::as_str)" : "";
  ctx.declare(s.name, { rustName: rn, ty: item, mutable: s.mutable, mode: local ? undefined : byMut ? "mut" : "ref", ...(box && { boxRef: true }) });
  return `for ${pattern} in ${recv}.${byMut ? method + "_mut" : method}()${adapter}`;
}

/** `for (const [i, x] of xs.entries())` → `for (i, x) in (0_i32..).zip(xs.iter())`, `for (const i of xs.keys())` → `for i in 0..xs.len() as i32`. */
function indexedHeader(s: ForOfStmt, source: IterSource, recv: string, ctx: Ctx): string {
  const reads = (name: string): boolean => {
    let used = false;
    forEachExpr([s.body], e => { if (e.kind === "Identifier" && e.name === name) used = true; });
    return used;
  };
  const bind = (b: { name: string }, decl: object, t: Ty): string => {
    const changed = s.mutable && ctx.mutated.has(decl);
    if (changed && !isCopy(t)) fail(`\`${b.name}\` is modified, but it is read from the array`, s.pos, `copy it first: let x = ${b.name}; then modify x`);
    ctx.declare(b.name, { rustName: rustName(b.name), ty: t, mutable: s.mutable, mode: isCopy(t) ? undefined : "ref" });
    return !reads(b.name) ? "_" : (changed ? "mut " : "") + rustName(b.name);
  };
  if (source.kind === "indices") {
    if (s.pattern) fail("keys() gives the indices of an array", s.pos, "for (const i of xs.keys())");
    return `for ${bind(s, s, I32)} in ${indexedIterator("indices", recv, I32)}`;
  }
  const item = source.item.args[1]!;
  const p = s.pattern;
  if (p?.kind !== "ArrayPattern" || p.elems.length > 2) return fail("iterate entries() with a [index, value] pattern", s.pos, "for (const [i, x] of xs.entries())");
  const [i, x] = p.elems;
  const names = [i ? bind(i, i, I32) : "_", x ? bind(x, x, item) : "_"];
  if (names[1] === "_") return `for ${names[0]} in ${indexedIterator("indices", recv, I32)}`;
  const view = isString(item) ? ".map(String::as_str)" : isBoxed(item) ? ".map(Box::as_ref)" : "";
  return `for (${names.join(", ")}) in ${indexedIterator("indexed", recv, item).slice(0, -1)}${view})`;
}

/** `for (const [k, v] of m)` → `for (&k, v) in m.iter()` (Copy parts copied, the others borrowed). */
function entriesHeader(s: ForOfStmt, source: IterSource, recv: string, mutableSource: () => boolean, ctx: Ctx): string {
  const p = s.pattern;
  if (p?.kind !== "ArrayPattern") {
    fail("iterate a Map with a [key, value] pattern", s.pos, `for (const [key, value] of ${source.collection.kind === "Identifier" ? source.collection.name : "m"}) { ... }`);
  }
  if (p.elems.length > 2) fail(`a Map entry has 2 elements, the pattern expects ${p.elems.length}`, p.pos);
  const [keyTy = UNKNOWN, valueTy = UNKNOWN] = source.item.args;
  const [kb, vb] = p.elems;
  let byMut = false;
  const part = (b: typeof kb, t: Ty, isValue: boolean): string => {
    if (!b) return "_";
    const rn = rustName(b.name);
    const mutated = s.mutable && ctx.mutated.has(b);
    if (isCopy(t)) {
      ctx.declare(b.name, { rustName: rn, ty: t, mutable: s.mutable });
      return mutated ? `&(mut ${rn})` : `&${rn}`;
    }
    if (mutated && (!isValue || isString(t))) {
      fail(`\`${b.name}\` is modified, but it is read from the Map`, b.pos, `copy it first: let x = ${b.name}; then modify x`);
    }
    if (mutated) byMut = mutableSource();
    ctx.declare(b.name, { rustName: rn, ty: t, mutable: s.mutable, mode: mutated ? "mut" : "ref" });
    return rn;
  };
  const key = part(kb, keyTy, false);
  const value = part(vb, valueTy, true);
  if (value === "_") {
    const copied = key.startsWith("&");
    return `for ${copied ? key.replace(/^&\((.*)\)$/, "$1").replace(/^&/, "") : key} in ${recv}.keys()${copied ? ".copied()" : ""}`;
  }
  return `for (${key}, ${value}) in ${recv}.${byMut ? "iter_mut" : "iter"}()`;
}

/**
 * `const [a, b] = pair;` → `let (a, b) = pair;`, `const { x, y } = p;` → `let Point { x, y } = p;`.
 * On an array: one indexed copy per element (`let a = xs[0];`), which panics if it is too short.
 */
function emitLetPattern(s: LetDecl, pattern: BindingPattern, ctx: Ctx): string {
  const init = s.init;
  if (!init) fail("a destructuring declaration needs a value", s.pos);
  // The bindings that nothing reads are left out (TypeScript does not report them, rustc would).
  const read = readPattern(s, pattern, ctx);
  if (!read) return unusedPattern(init, ctx);
  pattern = read;
  const declared = s.type ? resolveType(s.type, ctx.types) : undefined;
  if (declared) checkFieldValue(init, declared, "this declaration", ctx);
  const t = declared ?? inferType(init, ctx);
  if (!fullyKnown(t)) fail("the type of this value is unknown", init.pos, "annotate it: const [a, b]: [int, string] = ...;");
  if (pattern.kind === "ObjectPattern" && t.name === "serde_json::Value") {
    const src = ctx.freshName("json_source", pattern.props.map(b => rustName(b.name)));
    const lines = [`let ${src} = &(${emitExpr(init, ctx)});`];
    for (const b of pattern.props) {
      const rn = rustName(b.name);
      const mut = s.mutable && ctx.mutated.has(b) ? "mut " : "";
      lines.push(`let ${mut}${rn} = ${src}[${rustStringLiteral(b.key)}].clone();`);
      ctx.declare(b.name, { rustName: rn, ty: t, mutable: s.mutable });
    }
    return lines.join("\n");
  }
  if (pattern.kind === "ArrayPattern" && t.name === "Vec") {
    const item = t.args[0] ?? UNKNOWN;
    if (containsTrait(item)) fail("cannot copy a trait object out of an array", init.pos);
    requireBound(item, "Clone", ctx);
    const lines: string[] = [];
    let src = emitExpr(init, ctx);
    if (init.kind !== "Identifier" && init.kind !== "MemberExpr" && init.kind !== "ThisExpr") {
      const tmp = ctx.freshName("items", pattern.elems.flatMap(b => (b ? [rustName(b.name)] : [])));
      lines.push(`let ${tmp} = ${emitOwned(init, ctx, declared)};`);
      src = tmp;
    } else src = wrap(init, ctx, ATOM);
    pattern.elems.forEach((b, i) => {
      if (!b) return;
      const rn = rustName(b.name);
      const mut = s.mutable && ctx.mutated.has(b) ? "mut " : "";
      lines.push(`let ${mut}${rn} = ${src}[${i}]${isCopy(item) ? "" : ".clone()"};`);
      ctx.declare(b.name, { rustName: rn, ty: item, mutable: s.mutable });
    });
    return lines.join("\n");
  }
  // A place (variable, field, element) stays in use: only its Copy parts are copied out.
  let mode: VarInfo["mode"];
  let code: string;
  let borrowed = isCopy(t);
  if (init.kind === "Identifier") {
    mode = varOf(init, ctx)?.mode;
    borrowed ||= mode === "ref" || mode === "mut" || ctx.reused.has(init);
    code = emitExpr(init, ctx);
  } else if (init.kind === "MemberExpr" || init.kind === "IndexExpr") {
    mode = init.kind === "MemberExpr" ? narrowedField(init, ctx)?.mode : undefined;
    borrowed = true;
    code = emitExpr(init, ctx);
  } else if (init.kind === "ThisExpr") {
    borrowed = true;
    code = "*" + emitExpr(init, ctx);
  } else code = emitOwned(init, ctx, declared);
  // The rest of the block modifies the source: copy each part out instead of borrowing it.
  if (borrowed && !isCopy(t) && writtenAfter(init, ctx.following.get(s) ?? [], ctx)) {
    const types = new Map(patternTypes(pattern, t, ctx));
    const src = init.kind === "ThisExpr" ? "self" : wrap(init, ctx, ATOM);
    const parts = pattern.kind === "ArrayPattern"
      ? pattern.elems.flatMap((b, i) => (b ? [[b, String(i)] as const] : []))
      : pattern.props.map(b => [b, rustName(b.key)] as const);
    return parts.map(([b, path]) => {
      const bty = types.get(b)!;
      if (containsTrait(bty)) fail("cannot copy a trait object out of a value", b.pos);
      requireBound(bty, "Clone", ctx);
      const rn = rustName(b.name);
      ctx.declare(b.name, { rustName: rn, ty: bty, mutable: s.mutable });
      const mut = s.mutable && ctx.mutated.has(b) ? "mut " : "";
      return `let ${mut}${rn} = ${src}.${path}${isCopy(bty) ? "" : ".clone()"};`;
    }).join("\n");
  }
  const p = rustPattern(pattern, t, borrowed, s.mutable, ctx);
  for (const [b, v] of p.bindings) ctx.declare(b.name, v);
  const prefix = mode === "ref" ? "&" : mode === "mut" ? "&mut " : "";
  return `let ${prefix}${p.code} = ${code};`;
}

/** The variable (or `this`) under `place` is modified in `stmts`. */
function writtenAfter(place: Expr, stmts: Stmt[], ctx: Ctx): boolean {
  let root = place;
  while (root.kind === "MemberExpr" || root.kind === "IndexExpr") root = root.object;
  if (root.kind !== "Identifier" && root.kind !== "ThisExpr") return false;
  let found = false;
  forEachExpr(stmts, e => {
    if (!ctx.writes.has(e)) return;
    if (root.kind === "ThisExpr" ? e.kind === "ThisExpr" : e.kind === "Identifier" && e.name === (root as { name: string }).name) found = true;
  });
  return found;
}

function emitIf(s: Stmt & { kind: "IfStmt" }, ret: Ty, out: Out, ctx: Ctx, keyword: string): void {
  const decided = typeofBranch(s, ctx);
  if (decided && "test" in decided) s = { ...s, test: decided.test };
  s = splitBranch(presentBranchFirst(s, ctx), ctx);
  ctx.pushScope();
  const close = openFields(s.test, [s.then], ctx);
  try {
    emitOpenIf(s, ret, out, ctx, keyword);
  } finally {
    close();
    ctx.popScope();
  }
}

function emitOpenIf(s: Stmt & { kind: "IfStmt" }, ret: Ty, out: Out, ctx: Ctx, keyword: string): void {
  const t = inferType(s.test, ctx);
  if (isKnown(t) && t.name !== "bool" && !isTruthyCondition(s.test, ctx)) {
    fail(`the condition must be a boolean, not \`${renderType(t)}\``, s.test.pos, "compare explicitly, e.g. `if (x != 0)`");
  }
  // if (typeof id === "string") { ... } else { ... } of a union of primitives → match (primitiveUnions.ts).
  if (emitTypeofMatch(s, ret, out, ctx, keyword, emitBlockBody)) return;
  // `if (s.kind === "circle")` → `if let Shape::Circle { r, .. } = &s`: `s` is narrowed in the branch.
  const test = tagBranches(s.test, ctx);
  if (test?.guard) {
    const { access, guard } = test;
    const positive = !!test.then;
    const yes = positive ? s.then : s.else;
    const no = positive ? s.else : s.then;
    const parts: Stmt[] = [{ kind: "ExprStmt", expr: guard, pos: guard.pos }, ...(yes ? [yes] : [])];
    const mutable = writesTo(access.object, parts, ctx);
    const arm = narrowArm(access, test.then ?? test.otherwise!, parts, mutable, ctx);
    const condition = withNarrowing(arm.narrowing, ctx, () => emitTagGuard(guard, ctx));
    if (keyword !== "if") { out.line("} else {"); out.indent(); }
    out.line(`match ${subjectCode(access.object, mutable, ctx)} {`);
    out.indent();
    out.line(`${arm.pattern} if ${positive ? condition : "!(" + condition + ")"} => {`);
    if (yes) withNarrowing(arm.narrowing, ctx, () => emitBlockBody(yes, ret, out, ctx));
    out.line("}");
    out.line("_ => {");
    if (no) emitBlockBody(no, ret, out, ctx);
    out.line("}");
    out.dedent();
    out.line("}");
    if (keyword !== "if") { out.dedent(); out.line("}"); }
    return;
  }
  const present = presentBranch(s, ctx) ?? (test ? undefined : truthyBranch(s, ctx));
  if (test?.otherwise && s.else && readsPayload(test.access, [s.else])) {
    const { access, otherwise } = test;
    const other = s.else;
    const both = test.then && readsPayload(access, [s.then]);
    const mutable = writesTo(access.object, both ? [s.then, other] : [other], ctx);
    const subject = subjectCode(access.object, mutable, ctx);
    const arm = narrowArm(access, otherwise, [other], mutable, ctx);
    if (tagExits.has(s) && keyword === "if") {
      out.line(`let ${arm.pattern} = ${subject} else {`);
      emitBlockBody(s.then, ret, out, ctx);
      out.line("};");
      withNarrowing(arm.narrowing, ctx, () => {
        if (other.kind === "Block") emitBranchStatements(other.body, ret, out, ctx);
      });
    } else if (both && test.then) {
      const first = narrowArm(access, test.then, [s.then], mutable, ctx);
      if (keyword !== "if") { out.line("} else {"); out.indent(); }
      out.line(`match ${subject} {`);
      out.indent();
      out.line(first.pattern + " => {");
      withNarrowing(first.narrowing, ctx, () => emitBlockBody(s.then, ret, out, ctx));
      out.line("}");
      out.line(arm.pattern + " => {");
      withNarrowing(arm.narrowing, ctx, () => emitBlockBody(other, ret, out, ctx));
      out.line("}");
      out.dedent();
      out.line("}");
      if (keyword !== "if") { out.dedent(); out.line("}"); }
    } else {
      out.line(`${keyword} let ${arm.pattern} = ${subject} {`);
      withNarrowing(arm.narrowing, ctx, () => emitBlockBody(other, ret, out, ctx));
      out.line("} else {");
      emitBlockBody(s.then, ret, out, ctx);
      out.line("}");
    }
    return;
  }
  if (test?.then) {
    const mutable = writesTo(test.access.object, [s.then], ctx);
    const arm = narrowArm(test.access, test.then, [s.then], mutable, ctx);
    out.line(`${keyword} let ${arm.pattern} = ${subjectCode(test.access.object, mutable, ctx)} {`);
    withNarrowing(arm.narrowing, ctx, () => emitBlockBody(s.then, ret, out, ctx));
  } else if (present) {
    // `if (x !== undefined)` → `if let Some(x) = x`: `x` holds the value in the branch.
    out.line(`${keyword} ${present.head} {`);
    ctx.pushScope();
    present.declare();
    emitBlockBody(s.then, ret, out, ctx);
    ctx.popScope();
  } else {
    out.line(`${keyword} ${emitCondition(s.test, ctx)} {`);
    emitBlockBody(s.then, ret, out, ctx);
  }
  if (!s.else) {
    out.line("}");
  } else if (s.else.kind === "IfStmt") {
    // `} else if cond {` on a single line; the recursive call closes the chain.
    out.comments(s.else.comments);
    emitIf(s.else, ret, out, ctx, "} else if");
  } else {
    out.line("} else {");
    emitBlockBody(s.else, ret, out, ctx);
    out.line("}");
  }
}

export function emitExprStmt(e: Expr, ctx: Ctx): string {
  if (e.kind === "AssignExpr") return emitAssign(e, ctx);
  // i++, j--; (expressionStatements.ts)
  if (isSequence(e)) return emitExprStmt(e.left, ctx) + ";\n" + emitExprStmt(e.right, ctx);
  // new Server(8080); the constructor does the work.
  if (e.kind === "NewExpr" && ctx.types.get(e.className)?.isClass) return emitExpr(e, ctx);
  // cb?.(1); a call at the end of an optional chain (optionalChain.ts).
  if (e.kind === "CallExpr" || isOptionalCall(e)) {
    ctx.discarded = e;
    try {
      return emitExpr(e, ctx);
    } finally {
      ctx.discarded = undefined;
    }
  }
  // delete r[key]; (records.ts)
  if (e.kind === "UnaryExpr" && e.op === "delete") return emitStatementDelete(e, ctx);
  return fail("this expression has no effect", e.pos, "use its value: let x = ...; or remove it");
}

// A single write followed by a consuming read can use Rust's definite initialization.
function emitSlot(s: LetDecl, ctx: Ctx): string {
  const init = s.init;
  if (init?.kind !== "NewExpr" || init.args.length || init.typeArgs?.length !== 1 || s.type || s.pattern || s.using)
    fail("expected const slot = new MaybeUninit<T>()", s.pos);
  const inner = resolveType(init.typeArgs[0]!, ctx.types);
  let written = false, consumed = false;
  for (const stmt of ctx.following.get(s) ?? []) {
    const call = stmt.kind === "ExprStmt" ? stmt.expr : stmt.kind === "LetDecl" ? stmt.init :
      stmt.kind === "ReturnStmt" ? stmt.value : undefined;
    const receiver = call?.kind === "CallExpr" && call.callee.kind === "MemberExpr" ? call.callee.object : undefined;
    if (receiver?.kind === "Identifier" && receiver.name === s.name && call?.kind === "CallExpr" && call.callee.kind === "MemberExpr") {
      if (call.typeArgs || call.awaited) fail("invalid MaybeUninit call", call.pos);
      if (call.callee.property === "write" && stmt.kind === "ExprStmt" && call.args.length === 1 && !written)
        written = true;
      else if (call.callee.property === "assumeInit" && stmt.kind !== "ExprStmt" && !call.args.length && written && !consumed)
        consumed = true;
      else fail("MaybeUninit requires one write followed by one assumeInit in a binding or return", call.pos);
    }
    forEachExpr([stmt], e => {
      if (e.kind === "Identifier" && e.name === s.name && e !== receiver)
        fail("MaybeUninit cannot escape or be used in a nested expression", e.pos);
    });
  }
  if (!consumed) fail("MaybeUninit requires write and assumeInit in the same block", s.pos);
  const name = rustName(s.name);
  ctx.declare(s.name, { rustName: name, ty: ty("$slot", inner), mutable: false, decl: s });
  return `let ${name}: ${renderType(inner, ctx.uses)};`;
}

export function emitLet(s: LetDecl, ctx: Ctx): string {
  if (s.init?.kind === "NewExpr" && s.init.className === "MaybeUninit" && ctx.unbound("MaybeUninit"))
    return emitSlot(s, ctx);
  if (s.pattern) return emitLetPattern(s, s.pattern, ctx);
  const localView = s.init?.kind === "NewExpr" && s.init.className === "DataView" && ctx.unbound("DataView")
    && s.type?.kind === "TypeRef" && s.type.name === "DataView" && !s.type.args.length;
  let declared: Ty | undefined = localView ? DATA_VIEW : s.type ? resolveType(s.type, ctx.types) : undefined;
  checkUsing(s, declared, ctx);
  // `let x: number = 1.5` → f64 (rule: number becomes double when initialized with a decimal)
  if (declared && s.type?.kind === "TypeRef" && s.type.name === "number" && s.init?.kind === "Literal" && /[.eE]/.test(s.init.raw)) {
    declared = F64;
  }
  if (!declared && !s.init) fail(`variable \`${s.name}\` has neither a type nor a value`, s.pos, `let ${s.name}: int;`);
  // Views and borrowed results, without a copy (borrows.ts, views.ts).
  if (declared && declared.name !== "Fn") declared = asStored(declared);
  const kept = keptArrow(s, ctx);
  if (kept) declared = boxedArrowType(s, declared, ctx);
  if (ctx.threadInputs.has(s) && s.init) {
    const value = declared ?? inferType(s.init, ctx);
    if (holdsFunction(value) && (value.name !== "Fn" || value.stored)) declared = sentFunctions(value);
  }
  const view = emitStoredLet(s, ctx, declared) ?? emitConstLet(s, ctx) ?? emitAliasLet(s, ctx.reassigned.has(s), ctx) ?? emitDataViewLet(s, declared, ctx) ?? emitBorrowedLet(s, declared, ctx) ?? emitViewLet(s, declared, ctx) ?? emitLentLet(s, declared, ctx);
  if (view) return view;
  // const timer = setInterval(...): the callback may clear the timer it is in (timers.ts).
  const init = s.init ? leavingArrow(s, withTimerName(s, () => emitOwned(s.init!, ctx, declared)), ctx) : undefined;
  const inferred = s.init ? inferType(s.init, ctx) : UNKNOWN;
  if (declared && inferred.generatorName && declared.name === inferred.name)
    declared = { ...declared, generatorName: inferred.generatorName };
  const t = declared ?? inferred;
  if (s.init && inferred.name === "()") fail("this expression produces no value", s.init.pos);
  // `let r = None;` / `let r = Ok(1);`: Rust cannot infer the missing type.
  if (!declared && (t.name === "Option" || t.name === "Result") && t.args.some((a) => !isKnown(a))) {
    const example = t.name === "Option" ? "Option<int>" : `Result<${isKnown(t.args[0] ?? UNKNOWN) ? renderType(t.args[0] ?? UNKNOWN) : "int"}, string>`;
    fail(`cannot infer the full type of \`${s.name}\``, s.pos, `annotate it: let ${s.name}: ${example} = ...;`);
  }

  // A timer that only its own callback reads: `_poll` (timers.ts).
  // A variable that only typeof reads: `_count` (typeofCheck.ts).
  const rn = timerVariable(s, ctx) ?? typeofOnlyName(s, rustName(s.name)) ?? rustName(s.name);
  // `let` (mutable) only becomes `let mut` when the variable is actually mutated;
  // a `const` pg client too: its queries borrow the connection mutably.
  // let size = 0; size = n;: the first value is never read (unreadFirstValues.ts).
  const first = firstValue(s, ctx);
  if (first?.deferred(t)) {
    ctx.declare(s.name, { rustName: rn, ty: t, mutable: s.mutable, decl: s });
    return `${/[A-Z]/.test(rn) ? "#[allow(non_snake_case)]\n" : ""}let ${first.mutable ? "mut " : ""}${rn}: ${renderType(t, ctx.uses)};`;
  }
  const mut = ((s.mutable || t.typedBytes || s.using || t.name === "RustTsArena" || hasMutableNext(t, ctx) || t.name === PG_CLIENT.name) && ctx.mutated.has(s)) || (s.init?.kind === "ArrowExpr" && ctx.mutated.has(s.init)) ? "mut " : "";
  ctx.declare(s.name, { rustName: rn, ty: t, mutable: s.mutable, decl: s, using: s.using });
  // `let m = new Map<string, int>()` → `let m: HashMap<String, i32> = HashMap::new();`
  const shown = declared ?? (s.init?.kind === "NewExpr" && isCollection(t) ? t : undefined);
  const annotation = shown && (shown.name !== "Fn" || shown.stored) ? `: ${renderType(generatorOutput(shown, ctx), ctx.uses)}` : "";
  const guard = s.patternConstant ? "#[allow(unused_variables, non_snake_case)]\n" : s.using ? "#[allow(unused_variables)]\n"
    : /[A-Z]/.test(rn) ? "#[allow(non_snake_case)]\n" : "";
  return (first ? "#[allow(unused_assignments)]\n" : "") + guard + `let ${mut}${rn}${annotation}${init !== undefined ? ` = ${init}` : ""};`;
}

// ---------- interfaces and classes ----------

const STRUCT_TRAITS = ["std::fmt::Debug", "Clone", "PartialEq"];

// Struct fields and generic instantiations share the same fixed-point analysis.
// Public types and union payloads keep their externally required capabilities.
function prepareDerives(program: Program, ctx: Ctx): void {
  for (const s of program.body) {
    if (s.kind !== "ClassDecl" && s.kind !== "InterfaceDecl") continue;
    if (!ctx.types.get(s.name)?.isTrait) {
      const traits = new Set(s.exported ? STRUCT_TRAITS : []);
      for (const trait of explicitDerives(s, ctx).traits) {
        if (trait === "Debug") traits.add("std::fmt::Debug");
        else if (STRUCT_TRAITS.includes(trait)) traits.add(trait);
      }
      if (declaresDispose(s)) traits.delete("Clone");
      ctx.derives.set(s.name, traits);
    }
  }
  for (const [name, info] of ctx.types) {
    const source = ctx.derives.get(name);
    function link(t: Ty): void {
      const target = closedBounds(t, ctx) ?? ctx.derives.get(t.name);
      if (target && source) ctx.boundLinks.push({ source, target });
      t.args.forEach(link);
    }
    if (source) for (const f of info.fields.values()) {
      link(f.ty);
      if (f.boxedLink) requireBound(f.ty, "Clone", ctx);
    }
    for (const v of info.unionInfo?.variants.values() ?? []) {
      for (const bound of STRUCT_TRAITS) {
        if (v.struct) requireBound(ty(v.struct), bound, ctx);
        for (const f of v.fields.values()) requireBound(f.ty, bound, ctx);
      }
    }
  }
}

function emitStruct(
  name: string, info: TypeInfo, exported: boolean, privateFields: Set<string>, decls: FieldDecl[], endComments: Comment[] | undefined, out: Out, ctx: Ctx, derives: string[] = [], attrs: string[] = [],
): void {
  // The enum of an interface of another module names this class (closedTraits.ts).
  const lent = [...info.traits].some(t => ctx.importedTypes.has(t) && ctx.types.get(t)?.closed);
  const vis = exported ? "pub " : lent ? "pub(crate) " : "";
  if (info.layout) {
    out.line(layoutAttribute(info.layout));
    if (!exported) out.line("#[allow(dead_code)]");
  }
  const fieldDecls = new Map(decls.map((d) => [d.name, d]));
  for (const [field, f] of info.fields) {
    if (info.layout?.packed && !isCopy(f.ty))
      fail("@packed requires Copy fields: " + name + "." + field, fieldDecls.get(field)?.pos ?? 0);
    if (isThreadType(f.ty) && !isAtomic(f.ty) && !["Mutex", "RwLock", "SpinLock"].includes(f.ty.name))
      fail(`this thread resource cannot be stored in a field yet: \`${name}.${field}\``, fieldDecls.get(field)?.pos ?? 0, "keep it in a local variable");
  }
  const position = out.lines.length;
  for (const attr of attrs) out.line(attr);
  const renames: [number, string][] = [];
  const optionals: number[] = [];
  const pgText: [number, string[]][] = [];
  ctx.finishStructs.push(() => {
    const serde = [ctx.jsonTypes.has(name) && "serde::Deserialize", (ctx.serializeTypes.has(name) || sharedForJson(info)) && "serde::Serialize"].filter(Boolean);
    const row = ctx.rowTypes.has(name);
    if (serde.length || row) {
      // The field attributes, from the last field up so that the line numbers stay right.
      const attributes: [number, string[]][] = renames.map(([index, key]) => [index, [
        ...(row ? [`    #[sqlx(rename = ${rustStringLiteral(key)})]`] : []),
        ...(serde.length ? [`    #[serde(rename = ${rustStringLiteral(key)})]`] : []),
      ]]);
      // An undefined field is left out of the JSON, as JSON.stringify does (optionalOutput.ts).
      if (row && pgText.length) {
        ctx.features.add("pgText");
        attributes.push(...pgText);
      }
      if (serde.includes("serde::Serialize")) attributes.push(...optionals.map((index): [number, string[]] => [index, [SKIP_UNDEFINED]]));
      attributes.sort((a, b) => b[0] - a[0]);
      for (const [index, lines] of attributes) for (const line of lines) out.lines.splice(index, 0, line);
      out.lines.splice(position, 0, `#[derive(${[...serde, ...(row ? ["sqlx::FromRow"] : [])].join(", ")})]`);
      // Decoded from outside data: TypeScript does not report the fields this program never reads.
      if ((row || ctx.jsonTypes.has(name)) && !exported) out.lines.splice(position, 0, "#[allow(dead_code)]");
    }
    // `req.query as BookQuery`: the values are read one by one, the struct documents them.
    if (isQueryInterface(decls) && !exported) out.lines.splice(position, 0, "#[allow(dead_code)]");
    // A struct of a rest property (restStructs.ts): the program may read only some of its fields.
    if (isRestStruct(decls) && !exported) out.lines.splice(position, 0, "#[allow(dead_code)]");
    const required = ctx.derives.get(name);
    checkDisposableClone(name, required, decls[0]?.pos ?? 0, ctx);
    const traits = STRUCT_TRAITS.filter(b => required?.has(b) && !(b === "PartialEq" && info.standard?.equality));
    // The ExpressRequest of the layers of app.use starts empty (expressLayers.ts).
    const all = new Set([...traits.map(b => b.replace("std::fmt::", "")), ...derives.filter(d => !serde.includes(d))]);
    if (!all.size) return;
    // The enum of an interface only derives Clone, for the copies of a private struct.
    const closed = [...info.fields.values()].some(f => holdsClosed(f.ty));
    if (closed && !exported && !info.derive && all.has("Clone")) {
      all.clear();
      all.add("Clone");
    }
    if ((closed && (exported || !all.has("Clone") || info.derive)) || [...info.fields.values()].some(f => containsTrait(f.ty) || (exported && holdsStored(f.ty, ctx)))) {
      if (!exported && all.has("Clone") && [...info.fields.values()].some(f => holdsFunction(f.ty)))
        fail(`\`${name}\` holds a function and cannot be copied, but the program copies it`, decls[0]?.pos ?? 0, "read the values where they are (for...of, forEach), or share them with Rc");
      if (info.derive) fail("cannot derive on trait object fields", decls[0]?.pos ?? 0);
      return;
    }
    out.lines.splice(position, 0, `#[derive(${[...all].join(", ")})]`);
  });
  if (info.fields.size === 0) {
    out.line(`${vis}struct ${name};`);
    out.comments(endComments, { blankLines: false });
    return;
  }
  const borrowedField = ctx.borrowedFields.get(name);
  out.line(`${vis}struct ${name}${borrowedField ? "<" + [...borrowedField.values()].join(", ") + ">" : genericList(info.typeParams, info.typeParams?.some(p => p.const) || [...info.fields.values()].some(f => namesProjection(f.ty) || appliesKind(f.ty)))} {`);
  out.indent();
  for (const [fname, f] of info.fields) {
    const fvis = exported && !privateFields.has(fname) ? "pub " : exported && iteratedField(info, fname) ? "pub(crate) " : "";
    // Optional data may be supplied even when this program never reads it.
    // A field read only by typeof (typeofCheck.ts) is not read by the Rust code.
    if ((f.optional || typeofField(name, fname, ctx)) && !fvis) out.line("#[allow(dead_code)]");
    out.comments(fieldDecls.get(fname)?.comments, { doc: true });
    fieldAttributes(name, fieldDecls.get(fname)?.comments, fieldDecls.get(fname)?.pos ?? 0, ctx).forEach(attr => out.line(attr));
    const storage = f.boxedLink ? ty("Option", ty("Box", f.ty.args[0]!)) : f.ty;
    if (rustName(fname) !== fname) renames.push([out.lines.length, fname]);
    if (storage.name === "Option") optionals.push(out.lines.length);
    if (ctx.pgDateText && (isString(storage) || (storage.name === "Option" && isString(storage.args[0]!)))) {
      const wrapper = isString(storage) ? "PgText" : "PgNullableText";
      pgText.push([out.lines.length, [`    #[sqlx(try_from = "crate::rust_ts::postgres::${wrapper}")]`]]);
    }
    const fieldTypeName = borrowedField?.has(fname)
      ? "&" + borrowedField.get(fname) + " " + (isString(storage) ? "str" : renderType(storage, ctx.uses))
      : renderType(storage, ctx.uses);
    out.line(`${fvis}${rustName(fname)}: ${f.generatorShared ? "std::sync::Arc<std::sync::Mutex<" + fieldTypeName + ">>" : fieldTypeName},`);
    out.comments(fieldDecls.get(fname)?.after);
  }
  out.dedent();
  out.line("}");
}

function emitInterface(s: InterfaceDecl, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  out.comments(comments, { doc: !s.error });
  const info = ctx.types.get(s.name);
  if (s.error) {
    for (const f of s.fields) out.comments(f.comments);
    out.comments(s.endComments);
    out.line(errorInterfaceLine(info!));
    return out.lines;
  }
  if (info?.isTrait) {
    enterGenerics(s.typeParams, ctx);
    const params = s.typeParams?.filter(p => !p.associated);
    out.line((s.exported ? "pub " : "") + "trait " + s.name + genericList(params, true) + supertraits(info) + " {");
    out.indent();
    const projected = s.typeParams?.map(p => {
      if (!p.associated) return ty(p.name);
      if (p.kind) {
        out.line(`type ${p.name}<${kindArgument(s.typeParams)}>;`);
        return { ...ty(p.name), path: "Self::" + p.name };
      }
      out.line("type " + p.name + (p.lends ? "<'a> where Self: 'a" : "") + (p.bounds ? ": " + boundText(p).join(" + ") : "") + ";");
      return ty("Self::" + p.name);
    });
    const receiver = projected && ty(s.name, ...projected);
    ctx.currentClass = info;
    for (const m of s.methods) emitMethod(m, info, false, out, ctx, receiver && methodSig(receiver, m.name, ctx));
    ctx.currentClass = undefined;
    const own = { ...ty(s.name, ...projected ?? []), ...(s.typeParams?.some(p => p.associated) && { associated: s.typeParams.map(p => p.associated ? p.name : undefined) }) };
    selfViewMethods(info, own, false, ctx.uses).forEach(line => out.line(line));
    leaveGenerics(s.typeParams, ctx);
    out.comments(s.endComments, { blankLines: false });
    out.dedent();
    out.line("}");
    writeTraitClauses(s, out.lines);
  } else if (info) {
    const { traits, attrs } = explicitDerives(s, ctx);
    if (s.requestDefault) traits.add("Default");
    emitStruct(s.name, info, s.exported, new Set(), s.fields, s.endComments, out, ctx, [...traits], attrs);
  }
  return out.lines;
}

function emitClass(s: ClassDecl, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  out.comments(comments, { doc: true });
  const info = ctx.types.get(s.name);
  if (!info) return out.lines;
  const privateFields = new Set(s.fields.filter((f) => f.isPrivate).map((f) => f.name));
  const explicit = explicitDerives(s, ctx);
  emitStruct(s.name, info, s.exported, privateFields, s.fields, undefined, out, ctx, [...explicit.traits], explicit.attrs);
  out.line();
  const target = s.name + genericList(s.typeParams);
  const generics = genericList(s.typeParams, true);
  out.line(`impl${generics} ${target} {`);
  out.indent();
  ctx.currentClass = info;
  emitConstructor(s, info, out, ctx);
  // Blanket implementations are emitted once, never again on each class.
  const traits = s.implements.map(ref => ctx.types.get(ref.name)!);
  const shared = new Set<string>();
  for (const m of s.methods) {
    if (m.name === DISPOSE || isIteratorNext(info, m.name)) continue;
    const owners = traits.filter(t => t.methods.has(m.name));
    if (owners.length === 1) continue;
    if (owners.length > 1) shared.add(m.name);
    out.line();
    if (m.name === info.operators?.index || m.name === info.operators?.indexMut || isIndexSetter(info, m.name))
      out.line("#[allow(dead_code)]");
    emitMethod(m, info, s.exported, out, ctx);
  }
  out.comments(s.endComments, { blankLines: false });
  out.dedent();
  out.line("}");
  emitIndexImpls(s, info, generics, target, out, ctx);
  emitIndexSetter(s, info, generics, target, out, ctx);
  emitAssignImpls(info, target, out, ctx);
  emitDropImpl(s, generics, target, out, m => emitMethod(m, info, false, out, ctx));
  emitIteratorImpl(s, info, generics, target, out, ctx, m => emitMethod(m, info, false, out, ctx));
  for (const trait of traits) {
    out.line();
    const impl = info.implementedTypes!.get(trait.name)!;
    const header = out.lines.length;
    const path = traitPath(impl, ctx.uses, true);
    out.line(`impl${generics} ${path} for ${target} {`);
    // Rust requires the implementation itself to satisfy all bounds used by its methods.
    if (s.typeParams) ctx.genericHeaders.push(() => {
      const extra = new Map<string, Set<string>>();
      for (const name of trait.methods.keys()) {
        const sig = info.methods.get(name)!;
        for (const [param, bounds] of ctx.inferredBounds.get(sig) ?? [])
          extra.set(param, new Set([...(extra.get(param) ?? []), ...bounds]));
      }
      out.lines[header] = `impl${genericList(s.typeParams, true, extra)} ${path} for ${target} {`;
    });
    out.indent();
    impl.associated?.forEach((name, i) => {
      const lent = impl.lent?.[i];
      if (name && isKindTy(impl.args[i]!)) out.line(kindBinding(name, impl.args[i]!, s.typeParams, ctx));
      else if (name && lent) out.line(`type ${name}<'a> = ${lentType(impl.args[i]!, lent, ctx.uses)}${s.typeParams ? " where Self: 'a" : ""};`);
      else if (name) out.line(`type ${name} = ${renderType(impl.args[i]!, ctx.uses)};`);
    });
    for (const m of s.methods) {
      if (trait.methods.has(m.name)) emitMethod(m, info, false, out, ctx, undefined, shared.has(m.name));
    }
    selfViewMethods(trait, impl, true, ctx.uses).forEach(line => out.line(line));
    out.dedent();
    out.line("}");
  }
  out.lines.push(...emitFromImpl(s, ctx));
  ctx.currentClass = undefined;
  return out.lines;
}

export function methodHeader(head: string, info: TypeInfo, sig: FnSig, out: Out, ctx: Ctx, end = " {"): void {
  const header = out.lines.length;
  out.line(head + end);
  if (!info.typeParams && !sig.typeParams) return;
  beginBounds(sig, info.typeParams, ctx);
  beginBounds(sig, sig.typeParams, ctx);
  ctx.genericHeaders.push(() => {
    const clauses: string[] = [];
    for (const [name, bounds] of ctx.inferredBounds.get(sig.origin ?? sig) ?? []) {
      if (bounds.size) clauses.push(name + ": " + [...bounds].join(" + "));
    }
    clauses.push(...operatorClauses(sig.typeParams));
    if (clauses.length) out.lines[header] = "    " + head + " where " + clauses.join(", ") + end;
  });
}

function emitMethod(m: MethodDecl, info: TypeInfo, exported: boolean, out: Out, ctx: Ctx, signature?: MethodInfo, delegate = false): void {
  enterGenerics(m.typeParams, ctx);
  const mi = signature ?? info.methods.get(m.name)!;
  const body = m.body ?? { kind: "Block" as const, body: [], pos: m.pos };
  ctx.currentRet = mi.ret;
  ctx.currentFn = m.name;
  ctx.pushScope();
  const dispose = m.name === DISPOSE;
  const self = dispose || isIteratorNext(info, m.name) || mi.receiver === "mut" ? ["&mut self"] : mi.receiver === "ref" ? ["&self"] : [];
  const params = m.params.map((p, i) => declareParam(delegate ? "arg" + i : p.name, mi.params[i]!, ctx));
  const vis = exported && !m.isPrivate ? "pub " : "";
  const lent = lentMethod(mi);
  ctx.currentLent = lent;
  const returnsErrors = fallible(mi, ctx);
  if (returnsErrors) checkFallible(m, info, mi);
  const value = mi.lends ? "" : writableResult(mi, renderType(mi.ret, ctx.uses)) ?? renderType(returnedTy(mi, ctx.errors, generatorOutput(mi.ret, ctx)), ctx.uses);
  const retCode = returnsErrors ? ` -> Result<${value}, crate::RustTsError>` : lent ? borrowedReturnType(lent, mi.ret, ctx)!.replace("&'a ", "&") : mi.lends ? lentReturnType(mi.lends, mi.ret, info.isTrait || !!info.typeParams, ctx) : mi.ret.name === "()" ? "" : ` -> ${value}`;
  out.comments(m.comments, { doc: true });
  if (writtenThrough(mi) && !info.isTrait) out.line("#[allow(dead_code)]");
  const display = m.name === "toString" && info.standard?.display &&
    ![...info.traits].some(t => ctx.types.get(t)?.methods.has(m.name));
  const method = dispose ? "drop" : display ? "__rust_ts_display" :
    m.name === "default" && info.standard?.factory ? "__rust_ts_default" : rustName(m.name);
  const head = `${vis}${asyncPrefix(mi)}fn ${method}${genericList(m.typeParams, true)}(${[...self, ...params].join(", ")})${retCode}`;
  if (info.isTrait) closedMethod(m, info, mi, ctx, !!lent);
  if (info.isTrait && !m.body) methodHeader(head, info, mi, out, ctx, ";");
  else {
    methodHeader(head, info, mi, out, ctx);
    if (delegate) {
      out.indent();
      out.line(`Self::${method}(${["self", ...params.map((_, i) => "arg" + i)].join(", ")})`);
      out.dedent();
    } else {
      enterMethod(mi, ctx);
      ctx.resultMode = returnsErrors;
      emitBody(body, mi.ret, m.name, m.pos, out, ctx, mi.params);
      ctx.resultMode = false;
      leaveMethod(ctx);
    }
    out.line("}");
  }
  ctx.currentLent = undefined;
  out.comments(m.after);
  ctx.popScope();
  leaveGenerics(m.typeParams, ctx);
}

/**
 * `constructor(...) { this.a = x; ... }` → `fn new(...) -> Self { Self { a: x, ... } }`.
 * If the constructor does more than assignments, fields become local variables
 * that are gathered at the end: `let a = ...; ...; Self { a, ... }`.
 */
function emitConstructor(s: ClassDecl, info: TypeInfo, out: Out, ctx: Ctx): void {
  const ctor = s.ctor;
  const sig = info.ctor ?? { params: [], ret: UNIT };
  const vis = s.exported && !ctor?.isPrivate ? "pub " : "";
  const body = ctor?.body?.body ?? [];
  ctx.currentRet = UNIT;
  ctx.currentFn = "constructor";
  ctx.pushScope();
  const params = (ctor?.params ?? []).map((p, i) => declareParam(p.name, sig.params[i]!, ctx));
  out.comments(ctor?.comments, { doc: true });
  // The errors of the constructor reach a try/catch: it returns them (methodErrors.ts).
  ctx.resultMode = !!info.ctor && fallible(info.ctor, ctx);
  methodHeader(`${vis}fn new(${params.join(", ")}) -> ${ctx.resultMode ? "Result<Self, crate::RustTsError>" : "Self"}`, info, sig, out, ctx);
  out.indent();
  emitDefaults(sig.params, out, ctx);
  emitConstantAliases(body, out, ctx);
  for (const c of ctor?.body?.contracts ?? []) {
    forEachExpr([{ kind: "ExprStmt", expr: c.condition, pos: c.pos }], e => {
      if (e.kind === "ThisExpr") fail("this is not initialized at the start of the constructor", e.pos);
    });
    emitContract(c, out, ctx, UNIT);
  }

  const fieldAssign = (st: Stmt): { field: string; value: Expr; op: string } | undefined => {
    if (st.kind !== "ExprStmt" || st.expr.kind !== "AssignExpr") return undefined;
    const t = st.expr.target;
    if (t.kind !== "MemberExpr" || t.object.kind !== "ThisExpr") return undefined;
    return { field: t.property, value: st.expr.value, op: st.expr.op };
  };
  const usesThis = (e: Expr): boolean => {
    let found = false;
    forEachExpr([{ kind: "ExprStmt", expr: e, pos: 0 }], (x) => {
      if (x.kind === "ThisExpr") found = true;
    });
    return found;
  };

  // this.rename(name): the object is built before (constructorCalls.ts).
  const { head, tail } = splitConstructor(body, s.fields, ctx);

  // Simple case: only `this.field = expr` (no `this` on the right), each field once.
  const assigns = head.map(fieldAssign);
  const simple = assigns.every((a) => a && a.op === "=" && !usesThis(a.value)) && new Set(assigns.map((a) => a?.field)).size === assigns.length;

  const values = new Map<string, string>();
  if (simple) {
    // `Self { a: x, ... }`: the assignments disappear, their comments are kept before it.
    for (const st of head) {
      out.comments(st.comments);
      out.comments(st.after);
    }
    for (const a of assigns) {
      if (!a) continue;
      if (!info.fields.has(a.field)) fail(`class \`${s.name}\` has no field \`${a.field}\``, ctor?.pos ?? s.pos, `declare it: ${a.field}: int;`);
      values.set(a.field, emitOwned(a.value, ctx, info.fields.get(a.field)?.ty));
    }
  } else {
    const locals = new Set<string>();
    ctx.ctorLocals = locals;
    const assignCount = new Map<string, number>();
    for (const a of assigns) if (a) assignCount.set(a.field, (assignCount.get(a.field) ?? 0) + 1);
    // `items: int[] = [1];` then `this.n = this.items.length`: the field has its first value before the body.
    for (const name of readBeforeAssigned(head, fieldAssign)) {
      const decl = s.fields.find(f => f.name === name), f = info.fields.get(name);
      if (!decl?.init || !f || sig.params.some(p => rustName(p.name) === rustName(name))) continue;
      const mut = assignCount.has(name) || isFieldMutatedInCtor(head, name) ? "mut " : "";
      out.line(`let ${mut}${rustName(name)}${decl.init.kind === "ArrayExpr" && !decl.init.items.length ? `: ${renderType(f.ty, ctx.uses)}` : ""} = ${emitOwned(decl.init, ctx, f.ty)};`);
      locals.add(name);
      values.set(name, rustName(name));
    }
    for (const st of head) {
      const a = fieldAssign(st);
      if (a && a.op === "=" && !locals.has(a.field)) {
        const f = info.fields.get(a.field);
        if (!f) fail(`class \`${s.name}\` has no field \`${a.field}\``, st.pos);
        const value = emitOwned(a.value, ctx, f.ty);
        const mut = (assignCount.get(a.field) ?? 0) > 1 || isFieldMutatedInCtor(head, a.field) ? "mut " : "";
        out.comments(st.comments);
        out.line(`let ${mut}${rustName(a.field)} = ${value};`);
        out.comments(st.after);
        locals.add(a.field);
        values.set(a.field, rustName(a.field));
      } else {
        emitStmt(st, UNIT, out, ctx);
      }
    }
    ctx.ctorLocals = undefined;
  }

  // Remaining fields: declared initializer, otherwise None for an optional field.
  const fieldDecls = new Map(s.fields.map((f) => [f.name, f]));
  const inits: string[] = [];
  // Keep constructor evaluation order so a move follows any earlier clones.
  const fields = simple && values.size > 1 ? new Set([...values.keys(), ...info.fields.keys()]) : info.fields.keys();
  for (const fname of fields) {
    const f = info.fields.get(fname)!;
    let v = values.get(fname);
    const decl = fieldDecls.get(fname);
    if (v === undefined && decl?.init) v = emitOwned(decl.init, ctx, f.ty);
    if (v === undefined && f.optional) v = "None";
    if (v === undefined) {
      fail(`field \`${fname}\` is never initialized`, decl?.pos ?? s.pos, `give it a value: ${fname}: ... = value; or assign this.${fname} in the constructor${tail.length ? ", before it calls a method" : ""}`);
    }
    const rn = rustName(fname);
    if (f.generatorShared) v = `std::sync::Arc::new(std::sync::Mutex::new(${v}))`;
    inits.push(v === rn ? rn : `${rn}: ${v}`);
  }
  const object = inits.length ? `Self { ${inits.join(", ")} }` : "Self";
  if (tail.length) {
    out.line(`let ${changesThis(tail) ? "mut " : ""}this = ${object};`);
    ctx.builtThis = true;
    for (const st of tail) emitStmt(st, UNIT, out, ctx);
    ctx.builtThis = false;
  }
  out.comments(ctor?.body?.endComments, { blankLines: false });
  out.line(okValue(tail.length ? "this" : object, ctx));
  ctx.resultMode = false;
  out.dedent();
  out.line("}");
  out.comments(ctor?.after);
  ctx.popScope();
}

/** The fields that a constructor reads or changes before a statement assigns them. */
function readBeforeAssigned(body: Stmt[], assigned: (s: Stmt) => { field: string; value: Expr; op: string } | undefined): Set<string> {
  const found = new Set<string>(), done = new Set<string>();
  for (const st of body) {
    const a = assigned(st), whole = a?.op === "=" ? a : undefined;
    forEachExpr(whole ? [{ kind: "ExprStmt", expr: whole.value, pos: st.pos }] : [st], e => {
      if (e.kind === "MemberExpr" && e.object.kind === "ThisExpr" && !done.has(e.property)) found.add(e.property);
    });
    if (whole) done.add(whole.field);
  }
  return found;
}

function isFieldMutatedInCtor(body: Stmt[], field: string): boolean {
  let n = 0;
  forEachExpr(body, (e) => {
    if (e.kind === "AssignExpr" && e.target.kind === "MemberExpr" && e.target.object.kind === "ThisExpr" && e.target.property === field) {
      if (e.op !== "=") n += 2;
    }
    // this.items.push(x) and this.items[i] = x change the local that holds the field.
    const ofField = (x: Expr): boolean => x.kind === "MemberExpr" && x.object.kind === "ThisExpr" && x.property === field;
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && ofField(e.callee.object) && mutators.has(e.callee.property)) n++;
    if (e.kind === "AssignExpr" && (e.target.kind === "IndexExpr" || e.target.kind === "MemberExpr") && ofField(e.target.object)) n++;
  });
  return n > 0;
}

// ---------- enums ----------

function enumInfo(s: EnumDecl): EnumInfo {
  const kind = s.members.some(m => typeof m.value === "string") ? "string" : "number";
  const members: EnumInfo["members"] = new Map();
  const variants = new Map<string, string>();
  let next = 0;
  for (const m of s.members) {
    const variant = variantName(m.name);
    const clash = variants.get(variant);
    if (clash) fail(`members ${clash} and ${m.name} produce the same Rust variant: ${variant}`, m.pos, "rename one member");
    variants.set(variant, m.name);
    const value = m.value ?? next;
    const repr = s.layout?.repr;
    if (repr && kind === "string") fail("@repr requires numeric enum values", m.pos);
    if (repr && repr !== "C" && typeof value === "number") {
      const signed = repr.startsWith("i");
      const limit = 2 ** (Number(repr.slice(1)) - Number(signed));
      if (value < (signed ? -limit : 0) || value >= limit)
        fail(`enum value ${value} is outside the range of ${repr}`, m.pos);
    }
    if (typeof value === "number") next = value + 1;
    members.set(m.name, { variant, value });
  }
  const values = [...members.values()].map(m => m.value);
  if (kind === "number" && new Set(values).size !== values.length) fail("two enum members have the same value", s.pos);
  return { kind, members, displayed: false, constructed: new Set() };
}

const ENUM_DERIVE = "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]";

/** `enum Color { Red, Green = 5 }` → Rust enum (explicit numeric values kept as discriminants). */
function emitEnum(s: EnumDecl, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  const info = ctx.types.get(s.name)?.enumInfo;
  out.comments(comments, { doc: true });
  if (s.layout) out.line(layoutAttribute(s.layout));
  out.line(ENUM_DERIVE);
  const extra = explicitDerives(s, ctx);
  const additional = [...extra.traits].filter(t => !["Debug", "Clone", "Copy", "PartialEq", "Eq", "Hash"].includes(t));
  if (additional.length) out.line(`#[derive(${additional.join(", ")})]`);
  for (const attr of extra.attrs) out.line(attr);
  out.line(`${s.exported ? "pub " : ""}enum ${s.name} {`);
  out.indent();
  for (const m of s.members) {
    const variant = info?.members.get(m.name)?.variant ?? m.name;
    out.comments(m.comments, { doc: true });
    out.line(typeof m.value === "number" ? `${variant} = ${m.value},` : `${variant},`);
    out.comments(m.after);
  }
  out.comments(s.endComments, { blankLines: false });
  out.dedent();
  out.line("}");
  return out.lines;
}

/** Adds `#[allow(dead_code)]` (TS does not report unused members) and `Display` when values are printed. */
function finishEnum(s: EnumDecl, info: EnumInfo | undefined, lines: string[]): void {
  if (!info) return;
  const derive = lines.indexOf(ENUM_DERIVE);
  if (!s.exported && [...info.members.keys()].some(m => !info.constructed.has(m))) lines.splice(derive, 0, "#[allow(dead_code)]");
  if (!info.displayed) return;
  // Printed like TypeScript: a numeric enum shows its value, a string enum its text.
  const body = info.kind === "number"
    ? [`        write!(f, "{}", *self as ${s.layout?.repr === "u32" ? "u32" : "i32"})`]
    : [
        "        f.write_str(match self {",
        ...[...info.members.values()].map(m => `            ${s.name}::${m.variant} => ${rustStringLiteral(String(m.value))},`),
        "        })",
      ];
  lines.push(
    "",
    `impl std::fmt::Display for ${s.name} {`,
    "    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {",
    ...body,
    "    }",
    "}",
  );
}

// ---------- switch ----------

/** Statements of a case: `case A: { ... }` is unwrapped. */
function caseBody(c: SwitchCase): Stmt[] {
  const only = c.body[0];
  return c.body.length === 1 && only?.kind === "Block" ? only.body : c.body;
}

/** The case cannot continue into the next one: it ends with break, return or continue. */
function terminates(stmts: Stmt[]): boolean {
  const last = stmts.at(-1);
  if (!last) return false;
  if (last.kind === "LoopControl" || last.kind === "ReturnStmt" || last.kind === "ThrowStmt") return true;
  if (last.kind === "Block") return terminates(last.body);
  if (last.kind === "IfStmt") return !!last.else && terminates([last.then]) && terminates([last.else]);
  if (last.kind === "TryStmt") return terminates(last.block.body) && (!last.handler || terminates(last.handler.body));
  return false;
}

function containsReturn(stmts: Stmt[]): boolean {
  return stmts.some(st => {
    switch (st.kind) {
      case "ReturnStmt": return true;
      case "YieldStmt": return !!st.closes;
      case "Block": return containsReturn(st.body);
      case "IfStmt": return containsReturn([st.then]) || (!!st.else && containsReturn([st.else]));
      case "LoopStmt": case "ForOfStmt": return containsReturn([st.body]);
      case "SwitchStmt": return st.cases.some(c => containsReturn(c.body));
      case "TryStmt": return [st.block, st.handler, st.finalizer].some(b => b && containsReturn(b.body));
      default: return false;
    }
  });
}

/** Final switch of a function: each case's only `return` is its last statement. */
function tailSwitch(s: SwitchStmt, ctx: Ctx): boolean {
  return switchCovers(s, ctx) && s.cases.every(c => {
    const body = caseBody(c);
    const last = body.at(-1);
    return last?.kind === "ReturnStmt" && !!last.value && !containsReturn(body.slice(0, -1));
  });
}

/** Rust pattern for a `case` label. */
function casePattern(test: Expr, subject: Ty, ctx: Ctx): string {
  if (subject.enum) {
    const member = enumMember(test, ctx);
    if (!member || member.owner !== subject.name || test.kind !== "MemberExpr") {
      fail(`expected case: a member of enum \`${subject.name}\``, test.pos, `e.g. case ${subject.name}.${[...(ctx.types.get(subject.name)?.enumInfo?.members.keys() ?? [])][0]}:`);
    }
    return enumVariant(test, member.owner, member.info);
  }
  const literal = test.kind === "UnaryExpr" && test.op === "-" && test.operand.kind === "Literal" ? test.operand : test;
  if (literal.kind !== "Literal") fail("a case must be a constant value", test.pos, "use a literal (1, \"a\", true) or an enum member");
  if (isString(subject)) {
    if (literal.litKind !== "string" || literal !== test) fail("expected case: a string literal", test.pos);
    return rustStringLiteral(String(literal.value));
  }
  if (subject.name === "bool") {
    if (literal.litKind !== "boolean" || literal !== test) fail("expected case: true or false", test.pos);
    return String(literal.value);
  }
  if (literal.litKind !== "number" || /[.eE]/.test(literal.raw) && !/^0[xX]/.test(literal.raw)) {
    fail(`expected case: an integer (the switch is on \`${renderType(subject)}\`)`, test.pos);
  }
  return (literal === test ? "" : "-") + literal.raw;
}

/**
 * `switch` → `match`. Consecutive labels share an arm (`A | B`), `default` becomes `_` (last),
 * the final `break` of each case disappears. `tail`: the cases end with `return v`, and the match
 * is the function's value.
 */
function emitSwitch(s: SwitchStmt, ret: Ty, out: Out, ctx: Ctx, tail = false): void {
  const access = tagAccess(s.subject, ctx);
  if (access) return emitUnionSwitch(s, access, ret, out, ctx, tail);
  const t = inferType(s.subject, ctx);
  if (!isKnown(t)) fail("unknown type for the switch", s.subject.pos);
  if (isFloat(t)) fail("a switch on a floating-point number is not supported", s.subject.pos, "use if/else");
  if (!t.enum && !isInt(t) && !isString(t) && t.name !== "bool" && t.name !== "char") {
    fail(`a switch on \`${renderType(t)}\` is not supported`, s.subject.pos, "switch on an enum, an integer, a string or a boolean; otherwise use match(...)");
  }
  const covered = switchCovers({ ...s, cases: s.cases.filter(c => !c.isDefault) }, ctx);
  const seen = new Set<string>();
  const arms: { pattern: string; c: SwitchCase }[] = [];
  let fallback: SwitchCase | undefined;
  s.cases.forEach((c, i) => {
    const patterns = c.tests.map(test => {
      const p = casePattern(test, t, ctx);
      if (seen.has(p)) fail("this case appears twice", test.pos);
      seen.add(p);
      return p;
    });
    if (i < s.cases.length - 1 && c.body.length && !terminates(caseBody(c))) {
      fail("this case falls through into the next one, which is not supported", c.pos,
        "end it with break, return or continue");
    }
    // `case A: default:` → the labels are redundant with `_`.
    if (c.isDefault) fallback = c;
    else arms.push({ pattern: patterns.join(" | "), c });
  });
  // `_` would be unreachable (a rustc warning) when the labels already cover every value.
  if (fallback && !covered) arms.push({ pattern: "_", c: fallback });

  const code = emitExpr(s.subject, ctx);
  const subject = isString(t) ? asStr(s.subject, code, ctx) : code;
  out.line(`match ${subject} {`);
  out.indent();
  ctx.switches.push(ctx.loops.length);
  for (const { pattern, c } of arms) {
    out.comments(c.comments);
    emitCaseArm(pattern, c, ret, out, ctx, tail);
    out.comments(c.after);
  }
  ctx.switches.pop();
  if (!fallback && !covered) out.line("_ => {}");
  out.comments(s.endComments, { blankLines: false });
  out.dedent();
  out.line("}");
}

/** A call used as a statement whose result Rust would take as the value of the arm: it needs its `;`. */
function leavesValue(s: Stmt | undefined, code: string, ctx: Ctx): boolean {
  if (s?.kind !== "ExprStmt" || s.expr.kind !== "CallExpr" || /^\w+!\(/.test(code) || /\.(push|push_str)\([^()]*\)$/.test(code)) return false;
  // `m.set(k, v)` is void in TypeScript, and `insert` returns the previous value.
  return /\.insert\(/.test(code) || inferType(s.expr, ctx).name !== "()";
}

function emitCaseArm(pattern: string, c: SwitchCase, ret: Ty, out: Out, ctx: Ctx, tail: boolean): void {
  let body = caseBody(c);
  const wrapper = c.body.length === 1 && c.body[0]?.kind === "Block" ? c.body[0] : undefined;
  const last = body.at(-1);
  const dropped = last?.kind === "LoopControl" && last.op === "break" && !last.label ? last : undefined;
  if (dropped) body = body.slice(0, -1);
  const value = tail && last?.kind === "ReturnStmt" ? last : undefined;
  if (value) body = body.slice(0, -1);
  const inner = new Out();
  ctx.pushScope();
  inner.comments(wrapper?.comments);
  for (const st of body) emitStmt(st, ret, inner, ctx);
  if (value?.value) {
    inner.comments(value.comments);
    inner.line(emitReturnValue(value.value, ret, value.pos, ctx));
    inner.comments(value.after);
  }
  inner.comments(dropped?.comments);
  inner.comments(dropped?.after);
  inner.comments(wrapper?.endComments, { blankLines: false });
  ctx.popScope();

  const lines = inner.lines;
  const only = lines[0];
  // One simple line: `Color::Red => println!("red"),` / `Color::Red => 1,`
  if (lines.length === 1 && only && !only.startsWith("//") && !only.startsWith("/*")) {
    const single = value ? only : only.endsWith(";") && !only.startsWith("let ") && !only.startsWith("return") ? only.slice(0, -1) : undefined;
    if (single !== undefined && (value || !leavesValue(body[0], single, ctx))) {
      out.line(`${pattern} => ${single},`);
      return;
    }
  }
  if (!lines.length) {
    out.line(`${pattern} => {}`);
    return;
  }
  out.line(`${pattern} => {`);
  for (const l of lines) out.line("    " + l);
  out.line("}");
}

/**
 * `switch (s.kind)` on a union → `match &s { Shape::Circle { r, .. } => ..., Shape::Rect(s) => ... }`.
 * A case with one label narrows `s` to its variant: only the fields the case reads are bound.
 */
function emitUnionSwitch(s: SwitchStmt, access: TagAccess, ret: Ty, out: Out, ctx: Ctx, tail: boolean): void {
  const covered = switchCovers({ ...s, cases: s.cases.filter(c => !c.isDefault) }, ctx);
  const mutable = writesTo(access.object, s.cases.flatMap(caseBody), ctx);
  const seen = new Set<string>();
  const arms: { pattern: string; c: SwitchCase; narrowing?: import("./context.js").Narrowing }[] = [];
  let fallback: SwitchCase | undefined;
  s.cases.forEach((c, i) => {
    const variants = c.tests.map(test => {
      const v = variantOf(access, test);
      if (seen.has(v.tagValue)) fail("this case appears twice", test.pos);
      seen.add(v.tagValue);
      return v;
    });
    if (i < s.cases.length - 1 && c.body.length && !terminates(caseBody(c))) {
      fail("this case falls through into the next one, which is not supported", c.pos, "end it with break, return or continue");
    }
    if (c.isDefault) fallback = c;
    else if (variants.length === 1) arms.push({ ...narrowArm(access, variants[0]!, caseBody(c), mutable, ctx), c });
    else arms.push({ pattern: variants.map(v => plainPattern(access.name, v)).join(" | "), c });
  });
  if (fallback && !covered) arms.push({ pattern: "_", c: fallback });

  out.line(`match ${subjectCode(access.object, mutable, ctx)} {`);
  out.indent();
  ctx.switches.push(ctx.loops.length);
  for (const { pattern, c, narrowing } of arms) {
    out.comments(c.comments);
    withNarrowing(narrowing, ctx, () => emitCaseArm(pattern, c, ret, out, ctx, tail));
    out.comments(c.after);
  }
  ctx.switches.pop();
  if (!fallback && !covered) out.line("_ => {}");
  out.comments(s.endComments, { blankLines: false });
  out.dedent();
  out.line("}");
}
