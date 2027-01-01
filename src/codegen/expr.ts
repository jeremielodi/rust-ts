// Rust expression generation + lightweight type inference.

import type { ArrowExpr, AssignExpr, Block, CallExpr, Commented, Expr, Literal, MatchArm, MatchExpr, MemberExpr, Pattern } from "../ast.js";
import { applyComments } from "./comments.js";
import { arithmeticType, emitArithmeticOperator, emitIndexOperator, emitNegOperator, indexType, negationType } from "./operators.js";
import { ownsDestructor, emitDrop, refuseDisposableClone, refuseUsingMove } from "./dispose.js";
import { emitSubarrayCall, mutableSlice, textView } from "./views.js";
import { blanketPath } from "./blankets.js";
import { lendsArgument, readTexts } from "./lentReturns.js";
import { borrowOf, borrowedCallCode, borrowedFieldRead, borrowedFieldValue } from "./borrows.js";
import { lentSlice } from "./lentSlices.js";
import { constText, constTextTest, givesConstText } from "./constTexts.js";
import { checkPrintedArgs } from "./printedArgs.js";
import { heldCall, heldField, heldMethod } from "./optionalWrites.js";
import { emitAliasAssign } from "./mutableAliases.js";
import { chosenPlace, emitChosen, lendsForWriting, ownedChain } from "./mutableReturns.js";
import { emitNonNull, isNonNull, nonNullValue } from "./nonNull.js";
import { emitAssignCall } from "./assignOperators.js";
import { emitOperatorCall, operatorCallPrecedence } from "./operatorInterfaces.js";
import { emitIteratorResult, hasMutableNext, isIteratorNext, iteratorCollect } from "./classIterators.js";
import { borrowedUnionArg } from "./primitiveUnions.js";
import { pathHelper, pathSignature, variadicPath } from "./nodePath.js";
import { bufferStatic, emitBuffer, emitBufferString } from "./buffer.js";
import { emitFence } from "./sync.js";
import { arenaMethod, arenaType, emitArena, emitArenaMethod, leakSig } from "./arenas.js";
import { emitVolatile, emitVolatileCall, volatileSig, volatileType } from "./volatile.js";
import { simdCall, emitSimd, vectorMethod, emitVectorMethod } from "./simd.js";
import { emitLibc, emitSocketOp, libcSig, socketFactory, socketMethod } from "./nativeSockets.js";
import { emitFileMethod, emitOpenFile, fileMethod, openFileSig } from "./mappedFiles.js";
import { emitProcess, emitSignalWait, processField, processSig } from "./processes.js";
import { rawSig, emitRaw, pointerSig, emitPointer } from "./rawPointers.js";
import { binaryValue, DATA_VIEW, dataViewMethod, emitDataViewCall, emitUint8Array } from "./binaryData.js";
import { ARRAY_BUFFER, BYTES, UINT8_ARRAY, DATE, ERROR, ERROR_TYPES, isBytes, NUMBER_FORMAT, REGEXP, RESPONSE } from "./types.js";
import { errorFields, isErrorCast } from "./errorFields.js";
import { emitCallbackLoop, throwsOut } from "./fallibleCallbacks.js";
import { failingFuture, isWholeCall, joinedFails } from "./promiseErrors.js";
import { callResult, catches, emitInstanceof, errorMemberType, fallible, fallibleGenerator, generatorStep, propagate } from "./errors.js";
import { boxedShape, shapeOf, storedFails } from "./storedErrors.js";
import { adaptMade, madeBy, movesFunction } from "./returnedFunctions.js";
import { callbackFails, givenTo, heldFails, heldFunction } from "./callbackParams.js";
import { EXPRESS_APP, EXPRESS_RES, isResponse } from "./express.js";
import { passedErrors, unhandledErrors } from "./expressErrors.js";
import { emitWsCall, isWs, wsCallSig, wsMemberType, wsState } from "./ws.js";
import { PG_CLIENT, PG_RESULT, emitPgCall, emitPgNew, emitRowCount, isPg, isPgNew, isRowsAccess, pgCallSig, pgListener, pgResultMember, requireRowType, type PgEmitters } from "./postgres.js";
import { fieldType, instantiate, linkBounds, methodSig, requireBound, specializedFields, turbofish } from "./generics.js";
import {
  checkChaining, collectionCallSig, collectionMemberType, collectionNewType, emitCollectionCall, emitCollectionNew, isCollection, isCollectionNew,
} from "./collections.js";
import { heldInterface } from "./unsizedParams.js";
import { copyType, indexedIterator } from "./arrayCopies.js";
import { emitTextSearch, textSearchSig } from "./textSearch.js";
import { orderFormat } from "./formatOrder.js";
import { closedVariant } from "./closedTraits.js";
import { checkImplementation } from "./traits.js";
import { iterSource, patternTypes } from "./iteration.js";
import { emitJoin, emitMutexCall, emitMutexNew, emitSpawn, isMutexNew, isSpawn, isThreadType, mutexNewType, spawnSig, threadMethodSig } from "./threads.js";
import { narrowedField, narrowedFieldInfo, plainPattern, tagAccess, tagTest, tagBranches, readsPayload, narrowArm, subjectCode, withNarrowing, unionVariantOf, varOf } from "./unions.js";
import { checkFixed, checkSize, emitFilled, refuseResize, widens } from "./constGenerics.js";
import { sameProjection } from "./projections.js";
import { appendBeforeWrite, blockCalls, orderArguments, readBeforeWrite } from "./argumentOrder.js";
import { assignIndicesFirst, callIndicesFirst } from "./indexOrder.js";
import { outerTarget } from "./loopNarrowing.js";
import { mutators, consumingMethods, type Ctx, type EnumInfo, type FieldInfo, type FnSig, type ParamInfo, fail, forEachExpr, rustName } from "./context.js";
import { emitNoneTest, emitOptional, emitOptionalCompare, isNone } from "./optional.js";
import { borrowedRead, emitRequestRead, requestReadType } from "./expressRequest.js";
import { emitCookieSecrets } from "./expressCookieParser.js";
import { HEADER_METHODS, emitReplyCall } from "./expressReply.js";
import { URI_FUNCTIONS, emitUriCall } from "./uri.js";
import { constEnumTest, isConstExtremum } from "./constMath.js";
import { emitMath, mathBesideLiteral, mathConstant, mathFunction, mathType } from "./math.js";
import { doubleToString, shownDouble } from "./doubleText.js";
import { appendFormat, numberText, splitConstant } from "./fastForms.js";
import { emitOptionalChain, emitOptionalComparison, omittedArgument, optionalChainType } from "./optionalChain.js";
import { hasOptionalField, optionalJsonObject, shownOptional } from "./optionalOutput.js";
import { emitPromiseCall, future, promiseSig } from "./promises.js";
import { emitTimerCall, timerSig } from "./timers.js";
import { dateArithmeticType, dateSig, emitDateBinary, emitDateCall, emitDateNew, isDateNew, refuseDateText } from "./dates.js";
import { floatConstant, emitNumberTest, floatArithmetic, isLiteralArithmetic, numberTestSig } from "./numbers.js";
import { emitIntegerMethod, emitShift, integerConstant, integerMethod, shiftCode, shifts } from "./integers.js";
import { emitRegexCall, emitRegexValue, regexBorrow, regexSig } from "./regex.js";
import { emitRegExpNew, isRegExpNew } from "./regexNew.js";
import { accumulatorParam, accumulatorType, ownAccumulator, typedStart } from "./accumulators.js";
import { emitRadix, radixSig } from "./radix.js";
import { returnedType, returnsEarly, returnsValue } from "./callbackReturns.js";
import { defaultSort } from "./defaultSort.js";
import { emitOptionalEqual } from "./optionalEquality.js";
import { emitTextOrder, textOrderSig } from "./textOrder.js";
import { emitPromiseHandle, promiseHandleSig } from "./promiseHandles.js";
import { emitNumberFormatCall, emitNumberFormatNew, isNumberFormatNew, numberFormatSig } from "./numberLocales.js";
import { emitValueOr, isValueOr, valueOrType } from "./valueOr.js";
import { emitEnvRead, emitEnvWrite, envType } from "./processEnv.js";
import { dotenvSig, emitDotenvConfig } from "./dotenv.js";
import { authSig, emitAuth } from "./auth.js";
import { builtinSig, emitBuiltin, emitHash, HASH, hashSig, osEol } from "./nodeBuiltins.js";
import { rustCall, emitRustCall } from "./rustImports.js";
import { emitSocketCall, socketSig } from "./socketIO.js";
import { asyncStoreSig, emitAsyncStore } from "./asyncLocal.js";
import { emitNumberParse, numberParseSig } from "./numberParse.js";
import { isRecord, emitDelete, emitIn, emitKeyCount, emitObjectCall, emitRecordLiteral, emitRecordRead, emitRecordWrite, objectSig, recordReadType } from "./records.js";
import { asCondition, logicalCode } from "./plainTruth.js";
import { emitCondition, emitTagGuard, emitNegatedCondition, isTruthyCondition, narrowedChain, narrowedType, receiver, truthyTernary } from "./truthiness.js";
import { awaitMethod, callsMethod } from "./asyncMethods.js";
import { emitSharedCall, emitSharedNew, emitSharedValue, isSharedNew, isSharedType, isSharedValue, sharedMemberType, sharedMethodSig, sharedNewType, sharedPrintError } from "./shared.js";
import { channelSig, emitChannel, emitSyncCall, emitSyncNew, isChannelCall, isSyncNew, isSyncType, syncConsumes, syncMethodSig, syncNewType, syncPrintError } from "./sync.js";
import { checkLikeArms, isLikeMatch, likeSubject, matchSubjectType, shapeBindings, shapeCode } from "./likePatterns.js";
import { arrayMethodSig, emitArrayMember, emitFilledArray, emitLength, filledType } from "./arrayMethods.js";
import { checkListArms, checkStructuredArms, guardCode, isStructuredMatch, patternLeaf } from "./matchPatterns.js";
import { emitExchange, emitReceived, exchangeSig, receivedType } from "./sentValues.js";
import { inlineYield } from "./stmt.js";
import { iteratorValues } from "../iteratorResults.js";
import { emitLazyCall, emitLazyCollect, emitLazyLength, lazyCallType } from "./lazyChains.js";
import { convertsError, emitWrapperExtra, wrapperConsumes, wrapperMethodNames, wrapperMethodType } from "./wrapperMethods.js";
import { sharedForJson } from "./moduleConstants.js";
import { emitObjectSpread, jsonObjectSpread, objectSpreadType } from "./objectSpread.js";
import { lentCallCode, readLent } from "./lending.js";
import { emitPatternDefault, patternDefaultType } from "./patterns.js";
import { typeofRewrite } from "./typeofCheck.js";
import { textMethodSig } from "./textMethods.js";
import { openFields, presentFirst, splitTernary } from "./narrowing.js";
import { emitSqlValue } from "./sqlValues.js";
import { arraySpreadType, emitArraySpread, emitConcat, emitPush, emitRestSlice, hasSpread, restArgs, spreadError } from "./arraySpread.js";
import { checkStored, emitSearchRef, storedSearch, lendFilter, emitStored, emitStoredCall, refuseFunctionCopy, refuseStateCopy, spreadCopy, storedCallee, storedCallSig } from "./storedFunctions.js";
// By this module: importing it directly from the spread modules changes the load order.
export { spreadCopy };
import { bigIntBinaryType, bigIntSig, emitBigIntAssign, emitBigIntBinary, emitBigIntCall, emitBigIntLiteral, emitBigIntUnary } from "./bigInts.js";
import { BIGINT, CELL_VALUE, WORD, isBigInt, BOOL, F64, I32, STRING, UNIT, UNKNOWN, asStored, containsTrait, enumTy, isBoxed, lentValue, isCopy, isDisplay, isFloat, isInt, isKnown, isNumeric, isString, renderType, resolveType, ty, type Ty } from "./types.js";
import { selfView } from "./selfViews.js";
import { declareBoxes, keepsBox } from "./boxedArgs.js";
import { emitFromEntries, fromEntriesSig } from "./entries.js";
import { STATS, emitFiles, emitStatsCall, emitStatsMember, filesSig, statsCallSig, statsMember } from "./files.js";
import { resolveGetter } from "./getters.js";
import { isTypedValue } from "./typedValues.js";
import { emitJsonText, jsonTextSig } from "./jsonText.js";
import { collectionLoopSig, emitCollectionLoop } from "./collectionLoops.js";
import { emitGroupBy, groupBySig } from "./groupBy.js";
import { NO_KEY, assertRecordValue, defaultedType, emitDefaulted, emitRecordPlace, emitRecordRef, isDefaulted, isRecordAssertion, isRecordPlace } from "./recordValues.js";
// Read from here by the modules loaded before recordValues.ts.
export { NO_KEY, emitRecordPlace, emitRecordRef, isRecordAssertion, isRecordPlace };
import { emitUriText, uriTextSig } from "./uriText.js";
import { emitExitCode, isExitCode } from "./processExit.js";
import { emitStep, isStep, namedField, presentAnd, stepType } from "./valueForms.js";
import { emitStructuredClone, structuredCloneSig } from "./structuredClones.js";
import { emitUrlCall, emitUrlNew, refuseUrlPrint, urlNewType, urlStaticSig } from "./urls.js";
import { countsRounded, refuseNumberMix } from "./numberMix.js";
import { emitStaticRead, emitStaticWrite, staticCellType } from "./staticFields.js";
import { emitHandlebars, handlebarsSig } from "./handlebars.js";
import { csvSig, emitCsv } from "./csv.js";
import { emitCellValue, lowerCell, emitExcel, emitExcelNew, excelNewType, excelSig, refuseExcelPrint, resolveExcelRead } from "./excel.js";
import { emitPuppeteer, puppeteerSig, refuseBrowserPrint, resolveBrowserRead } from "./puppeteer.js";
import { emitWord, emitWordLiteral, refuseWordRead, wordSig } from "./word.js";
import { doubleElements } from "./numberLists.js";

// ---------- Rust precedence (to place parentheses) ----------

const PREC: Record<string, number> = {
  "*": 12, "/": 12, "%": 12,
  "+": 11, "-": 11,
  "<<": 10, ">>": 10, ">>>": 10, "&": 9, "^": 8, "|": 7,
  "==": 6, "!=": 6, "===": 6, "!==": 6, "<": 6, ">": 6, "<=": 6, ">=": 6,
  "&&": 5, "||": 4,
  // `e.name == "TypeError"`
  instanceof: 6,
};
const COMPARISON = new Set(["==", "!=", "===", "!==", "<", ">", "<=", ">="]);
export const ATOM = 100;
export const UNARY = 14;

function precOf(e: Expr, ctx: Ctx): number {
  if (blockCalls.has(e)) return 0;
  // typeof, decided at compile time (typeofCheck.ts).
  const decided = typeofRewrite(e, ctx);
  if (decided) return precOf(decided, ctx);
  // (e as Error) is the caught error itself.
  if (isNonNull(e)) return inferType(e.value, ctx).name === "Option" ? ATOM : precOf(e.value, ctx);
  if (isTypedValue(e, ctx)) return ATOM;
  if (e.kind === "CastExpr") return resolveType(e.target, ctx.types).name === ERROR.name ? ATOM : 0;
  if (e.kind === "ConditionalExpr") return 0;
  if (e.kind === "BinaryExpr" && e.op === ">>>") return 0;
  if (e.kind === "BinaryExpr" && e.op === "??") return cheapDefault(e.right) ? ATOM : 0;
  if (e.kind === "BinaryExpr" && isValueOr(e, ctx)) return 0;
  if (e.kind === "BinaryExpr") return isStringConcat(e, ctx) ? ATOM : PREC[e.op] ?? ATOM;
  if (e.kind === "UnaryExpr") return e.op === "+" ? precOf(e.operand, ctx) : UNARY;
  // Parenthesize casts as operands (especially before <), never as standalone values.
  if (e.kind === "MemberExpr" && (e.property === "byteLength" || e.property === "byteOffset")) return 0;
  if (e.kind === "MemberExpr" && e.property === "length") return inferType(e.object, ctx).name === "Tuple" ? ATOM : 0;
  // A Copy field of a narrowed variant reads as `*binding`.
  if (e.kind === "MemberExpr" && narrowedField(e, ctx)?.rustName.startsWith("*")) return UNARY;
  // A generic element of a Copy type reads as `*first(&items)`.
  if (e.kind === "CallExpr" && !ctx.readInPlace.has(e) && borrowOf(e, ctx) && isCopy(inferType(e, ctx))) return UNARY;
  // a.add(b) of an Add implementation reads as `&a + &b` (operatorInterfaces.ts).
  const operator = e.kind === "CallExpr" ? operatorCallPrecedence(e, ctx) : undefined;
  if (operator !== undefined) return operator;
  // m.get() on a Mutex of Copy values reads as `*m.lock().unwrap()`.
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "get" && !e.args.length) {
    const t = inferType(e.callee.object, ctx);
    if ((t.name === "Mutex" || t.name === "RwLock" || t.name === "RefCell") && isCopy(t.args[0] ?? UNKNOWN)) return UNARY;
  }
  if (isConstExtremum(e, ctx)) return 0;
  // A block: `{ let at = ...; i32::from_le_bytes(...) }`, `{ xs.push(x); xs.len() as i32 }`.
  if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && (e.callee.property === "push" || e.callee.property.startsWith("get"))) {
    const t = inferType(e.callee.object, ctx);
    if (t === DATA_VIEW || (e.callee.property === "push" && t.name === "Vec")) return 0;
  }
  if (e.kind === "AssignExpr") return isStep(e) ? 0 : 1;
  if (e.kind === "MatchExpr") return 0; // `match x { ... }`: parenthesized when used as an operand
  return ATOM;
}

export function wrap(e: Expr, ctx: Ctx, minPrec: number, expected?: Ty): string {
  const code = emitExpr(e, ctx, expected);
  // `!n` of a number reads as `n == 0`.
  if (e.kind === "UnaryExpr" && e.op === "!" && minPrec > 6 && receiver(code) !== code) return `(${code})`;
  return precOf(e, ctx) < minPrec ? `(${code})` : code;
}

/** Constant index of a tuple element: `t[1]`. */
function tupleIndex(e: Expr): number | undefined {
  return e.kind === "Literal" && e.litKind === "number" && Number.isInteger(e.value) && Number(e.value) >= 0 ? Number(e.value) : undefined;
}

/** A type as written in rust-ts (for hints). */
function tsName(t: Ty): string {
  const names: Record<string, string> = { i32: "int", i64: "long", f64: "double", f32: "float", bool: "boolean", String: "string" };
  if (t.name === "Vec") return tsName(t.args[0] ?? UNKNOWN) + "[]";
  if (t.name === "Tuple") return `[${t.args.map(tsName).join(", ")}]`;
  return names[t.name] ?? (t.args.length ? `${t.name}<${t.args.map(tsName).join(", ")}>` : t.name);
}

/** `Array.from(x)` (or `[...x]`), unless the file declares its own `Array`. */
export function arrayFrom(e: CallExpr, ctx: Ctx): Expr | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.property !== "from" || c.object.kind !== "Identifier" || c.object.name !== "Array") return undefined;
  if (ctx.lookup("Array") || ctx.types.has("Array")) return undefined;
  if (e.args.length !== 1) fail("`Array.from` expects one argument", e.pos, "Array.from(m.keys())");
  return e.args[0];
}

/** `Array.from(s)` → `s.iter().cloned().collect::<Vec<_>>()`: a copy of the elements, in order. */
/** The index of an array, as a `usize`. */
export function indexCode(e: Expr & { kind: "IndexExpr" }, ctx: Ctx): string {
  const t = inferType(e.index, ctx);
  if (!isInt(t)) fail("the index must be an integer", e.index.pos);
  return t.name === "usize" || e.index.kind === "Literal" ? emitExpr(e.index, ctx) : wrap(e.index, ctx, UNARY) + " as usize";
}

function emitArrayFrom(arg: Expr, pos: number, ctx: Ctx): string {
  const source = iterSource(arg, ctx);
  // [...text]: its code points, as for...of gives them.
  if (!source && isString(inferType(arg, ctx))) return wrap(arg, ctx, ATOM) + ".chars().map(|c| c.to_string()).collect::<Vec<_>>()";
  if (!source) fail("`Array.from` expects an array, a Set, a Map or keys()/values()/entries()", pos);
  if (containsTrait(source.item)) fail("cannot copy a trait object", pos);
  if (source.kind === "vec") return spreadCopy(source.collection, ctx, () => emitOwned(source.collection, ctx));
  if (source.kind === "indices" || source.kind === "indexed") {
    const values = indexedIterator(source.kind, wrap(source.collection, ctx, ATOM), source.item.args[1] ?? source.item);
    const item = source.item.args[1];
    if (item) requireBound(item, "Clone", ctx);
    if (!item) return `(${values}).collect::<Vec<_>>()`;
    return values + (isCopy(item) ? "" : ".map(|(i, x)| (i, x.clone()))") + ".collect::<Vec<_>>()";
  }
  if (source.kind === "lazy") return emitLazyCollect(source.collection, ctx); // Array.from(xs.values().map(f)) (lazyChains.ts)
  const collected = iteratorCollect(source, ctx); // [...it] of a class iterator (classIterators.ts)
  if (collected) return collected;
  requireBound(source.item, "Clone", ctx);
  const recv = wrap(source.collection, ctx, ATOM);
  const copy = isCopy(source.item);
  if (source.kind === "entries") {
    const [k = UNKNOWN, v = UNKNOWN] = source.item.args;
    const key = isCopy(k) ? "*k" : "k.clone()";
    const value = isCopy(v) ? "*v" : "v.clone()";
    return `${recv}.iter().map(|(k, v)| (${key}, ${value})).collect::<Vec<_>>()`;
  }
  const method = source.kind === "set" ? "iter" : source.kind;
  return `${recv}.${method}()${copy ? ".copied()" : ".cloned()"}.collect::<Vec<_>>()`;
}

// ---------- type inference ----------

export function inferType(e: Expr, ctx: Ctx): Ty {
  if (lowerCell(e, ctx)) return inferType(e, ctx);
  switch (e.kind) {
    case "ArrowExpr": {
      if (e.params.some(p => !p.type)) return UNKNOWN;
      const types = e.params.map(p => resolveType(p.type!, ctx.types));
      return { ...ty("Fn", ...types, callbackType(e, types, ctx, true)), ...(e.async && { asyncFn: true }) };
    }
    case "ObjectExpr": return UNKNOWN; // The enclosing declaration, argument or return supplies the interface.
    case "ObjectSpreadExpr": return objectSpreadType(e, ctx);
    case "TemplateExpr": return STRING;
    case "IndexExpr": {
      if (namedField(e, ctx)) return inferType(e, ctx);
      assertRecordValue(e, ctx);
      const env = envType(e, ctx) ?? recordReadType(e, ctx);
      if (env) return env;
      const t = inferType(e.object, ctx);
      if (t.name === "Tuple") return t.args[tupleIndex(e.index) ?? -1] ?? UNKNOWN;
      const indexed = indexType(t, ctx);
      if (indexed) return indexed;
      return t.args[0] ?? UNKNOWN;
    }
    case "ArrayExpr":
      if (hasSpread(e)) return arraySpreadType(e, ctx);
      // [key, value] of a list of entries (entryPairs.ts).
      if (e.tuple) return e.tuple === true ? ty("Tuple", ...e.items.map(i => asStored(inferType(i.value, ctx)))) : resolveType(e.tuple, ctx.types);
      return ty("Vec", doubleElements(e.items, item => inferType(item, ctx)) ?? (e.items[0] ? asStored(inferType(e.items[0].value, ctx)) : UNKNOWN));
    case "SpreadExpr": return UNKNOWN; // Only arrays and calls accept it (arraySpread.ts).
    case "OptionalExpr": return optionalChainType(e, ctx); // u?.name (optionalChain.ts)
    case "RegexExpr": return REGEXP;
    case "Literal":
      if (e.litKind === "string") return STRING;
      if (e.litKind === "boolean") return BOOL;
      if (e.litKind === "bigint") return BIGINT;
      return isFloatLiteral(e) ? F64 : I32;
    case "Identifier": {
      const v = varOf(e, ctx);
      if (v) return v.ty.name === "RustTsOutcome" && iteratorValues.has(e) ? ty("Option", v.ty.args[0]!) : v.ty;
      if (e.name === "os:EOL" || (e.moduleDir && ctx.unbound(e.name))) return STRING;
      const fn = ctx.fns.get(e.name);
      if (fn) return ty("Fn", ...fn.params.map(p => p.ty), fn.ret);
      if (floatConstant(e, ctx)) return F64;
      return e.name === "None" ? ty("Option", UNKNOWN) : UNKNOWN;
    }
    case "ThisExpr":
      return ctx.currentClass ? ty(ctx.currentClass.name, ...(ctx.currentClass.typeParams ?? []).filter(p => !p.associated).map(p => ty(p.name))) : UNKNOWN;
    case "MatchExpr":
      return matchResultType(e, ctx);
    case "ConditionalExpr": {
      const decided = typeofRewrite(e, ctx);
      if (decided) return inferType(decided, ctx);
      // `name ? name : "x"`: `name` holds its value in the first branch (truthiness.ts).
      // `u.city === undefined ? "-" : u.city`: the value is read in the other branch (narrowing.ts).
      const c = splitTernary(presentFirst(e, ctx), ctx);
      if (c !== e) return inferType(c, ctx);
      ctx.pushScope();
      const close = openFields(e.test, [e.then], ctx);
      const a = narrowedType(e.test, e.then, ctx, () => inferType(e.then, ctx));
      close();
      ctx.popScope();
      const b = inferType(e.else, ctx);
      if (isFloat(b) && isInt(a) && e.then.kind === "Literal") return b;
      // `flag ? "yes" : undefined` → Option<String>.
      if (a.name === "Option" && !isKnown(innerOf(a)) && isKnown(b) && b.name !== "Option") return ty("Option", b);
      if (b.name === "Option" && !isKnown(innerOf(b)) && isKnown(a) && a.name !== "Option") return ty("Option", a);
      return fullyKnown(a) || !isKnown(b) ? a : b;
    }
    case "BinaryExpr": {
      if (presentAnd(e, ctx)) return inferType(e, ctx);
      if (isDefaulted(e)) return defaultedType(e, ctx);
      // `text || "default"`: the value of `||` (valueOr.ts).
      const chosen = e.op === "||" ? valueOrType(e, ctx) : undefined;
      if (chosen) return chosen;
      if (e.op === "in") return BOOL;
      if (COMPARISON.has(e.op) || e.op === "&&" || e.op === "||" || e.op === "instanceof") return BOOL;
      if (isStringConcat(e, ctx)) return STRING;
      const l = inferType(e.left, ctx);
      if (shifts.has(e.op)) return l;
      const r = inferType(e.right, ctx);
      const big = bigIntBinaryType(e.op, l, r);
      if (big) return big;
      const overloaded = arithmeticType(l, e.op, ctx);
      if (overloaded) return overloaded;
      if (e.op === "??") {
        const kept = patternDefaultType(e, ctx);
        if (kept) return kept;
        const inner = innerOf(l);
        return !isKnown(inner) || (r.name === "Option" && inner.name !== "Option") ? r : inner;
      }
      // b - a with two dates: a double (dates.ts).
      const dated = dateArithmeticType(e.op, l, r);
      if (dated) return dated;
      if (isFloat(l)) return l;
      if (isFloat(r)) return r;
      if (e.left.kind === "Literal" && isInt(r)) return r;
      return isKnown(l) ? l : r;
    }
    case "CastExpr": return isNonNull(e) ? nonNullValue(e, ctx) : resolveType(e.target, ctx.types);
    case "UnaryExpr":
      return negationType(e, ctx) ??
        (e.op === "!" || e.op === "delete" ? BOOL : e.op === "typeof" ? STRING : inferType(e.operand, ctx));
    case "AssignExpr":
      return isStep(e) ? stepType(e, ctx) : UNIT;
    case "NewExpr": {
      if (ERROR_TYPES.has(e.className) && !ctx.types.has(e.className)) return ERROR;
      if (e.className === "Uint8Array" && ctx.unbound(e.className)) return UINT8_ARRAY;
      if (e.className === "ArrayBuffer" && ctx.unbound(e.className)) return ARRAY_BUFFER;
      if (e.className === "DataView" && ctx.unbound(e.className)) return DATA_VIEW;
      if (e.className === "MaybeUninit" && ctx.unbound(e.className) && e.typeArgs?.length === 1)
        return ty("$slot", resolveType(e.typeArgs[0]!, ctx.types));
      if (e.className === "CString" && ctx.unbound(e.className)) return ty("std::ffi::CString");
      if (e.className === "Arena" && ctx.unbound(e.className)) return arenaType(e, ctx);
      if (e.className === "Volatile" && ctx.unbound(e.className)) return volatileType(e, ctx);
      if (isDateNew(e, ctx)) return DATE;
      const url = urlNewType(e, ctx) ?? excelNewType(e);
      if (url) return url;
      if (isRegExpNew(e, ctx)) return REGEXP;
      if (isNumberFormatNew(e, ctx)) return NUMBER_FORMAT;
      if (isPgNew(e)) return resolveType({ kind: "TypeRef", name: "pg:Pool", args: [], pos: e.pos }, ctx.types);
      if (isCollectionNew(e, ctx)) return collectionNewType(e, ctx);
      if (isMutexNew(e, ctx)) return mutexNewType(e, ctx);
      if (isSyncNew(e, ctx)) return syncNewType(e, ctx);
      if (isSharedNew(e, ctx)) return sharedNewType(e, ctx);
      const info = ctx.types.get(e.className);
      if (!info?.typeParams) return ty(e.className);
      return constructorInstance(e, ctx).sig.ret;
    }
    case "MemberExpr":
      if (resolveExcelRead(e, ctx) || resolveBrowserRead(e, ctx) || resolveGetter(e, ctx, inferType)) return inferType(e, ctx);
      { const cell = staticCellType(e, ctx); if (cell) return cell; }
      if (mathConstant(e, ctx) || floatConstant(e, ctx)) return F64; // Math.PI (math.ts)
      return memberType(e, ctx);
    case "CallExpr":
      const result = receivedType(e) ?? requestReadType(e, ctx) ?? callSig(e, ctx)?.ret ?? UNKNOWN;
      return result.name === "RustTsOutcome" && iteratorValues.has(e) ? ty("Option", result.args[0]!) : result;
  }
}

function isFloatLiteral(e: Literal): boolean {
  return e.litKind === "number" && !/^0[xXbBoO]/.test(e.raw) && /[.eE]/.test(e.raw);
}

/** `Color.Red`: member of a file enum (the object is the enum's name, not a variable). */
export function enumMember(e: Expr, ctx: Ctx): { owner: string; info: EnumInfo; member: string } | undefined {
  if (e.kind !== "MemberExpr" || e.object.kind !== "Identifier" || ctx.lookup(e.object.name)) return undefined;
  const info = ctx.types.get(e.object.name)?.enumInfo;
  if (info && ctx.typeOnly.has(e.object.name)) fail(e.object.name + " was imported as a type only", e.pos);
  return info ? { owner: e.object.name, info, member: e.property } : undefined;
}

/** `Color::Red`, after checking that the member exists. */
export function enumVariant(e: MemberExpr, owner: string, info: EnumInfo): string {
  const m = info.members.get(e.property);
  if (!m) fail(`enum \`${owner}\` has no member \`${e.property}\``, e.pos, `members: ${[...info.members.keys()].join(", ")}`);
  return `${owner}::${m.variant}`;
}

function processArgv(e: MemberExpr, ctx: Ctx): boolean {
  if (e.object.kind !== "Identifier" || e.object.name !== "process" || !ctx.unbound("process")) return false;
  if (e.property === "env" || e.property === "exitCode") return false;
  if (e.property !== "argv") fail("unsupported process property " + e.property, e.pos);
  return true;
}

function memberType(e: MemberExpr, ctx: Ctx): Ty {
  if (isExitCode(e, ctx)) return I32;
  assertRecordValue(e, ctx);
  const constant = integerConstant(e, ctx);
  if (constant) return constant.type;
  // process.env.PORT (processEnv.ts)
  const env = envType(e, ctx) ?? recordReadType(e, ctx);
  if (env) return env;
  if (processArgv(e, ctx)) return ty("Vec", STRING);
  if (wsState(e, ctx)) return I32;
  const member = enumMember(e, ctx);
  if (member) return member.info.members.has(member.member) ? enumTy(member.owner) : UNKNOWN;
  const narrowed = narrowedFieldInfo(e, ctx);
  if (narrowed) return narrowed.ty;
  const objTy = isPresent(e, ctx) ? nonNullType(e, ctx) : inferType(e.object, ctx);
  const shared = sharedMemberType(e, objTy);
  if (shared) return shared;
  refuseWordRead(objTy, e.pos, e.property);
  const stats = statsMember(objTy, e);
  if (stats) return stats;
  if (objTy.name === PG_RESULT.name) return pgResultMember(e.property, e.pos);
  if (objTy.name === ERROR.name && !errorFields(ctx)?.has(e.property)) return errorMemberType(e.property, e.pos);
  if (isWs(objTy)) return wsMemberType(e.property, e.pos);
  if (objTy.name === processSig.ret.name) return processField(e.property, e.pos);
  if (objTy.name === RESPONSE.name) {
    if (e.property === "status") return I32;
    if (e.property === "ok") return BOOL;
    if (e.property === "url") return STRING;
    fail("unsupported Response property " + e.property, e.pos);
  }
  if ((objTy.typedBytes || objTy === DATA_VIEW) && ["byteLength", "byteOffset"].includes(e.property) || isBytes(objTy) && e.property === "byteLength") return I32;
  if (e.property === "length" && (isString(objTy) || objTy.name === "Vec" || objTy.name === "Tuple")) return I32;
  const collection = collectionMemberType(objTy, e.property);
  if (collection) return collection;
  return fieldType(objTy, e.property, ctx);
}

const isPresent = (e: MemberExpr, ctx: Ctx): boolean => !!e.nonNull || heldField(inferType(e.object, ctx), e.property, ctx);

/** `x!.field`: the type of the optional object once set. */
function nonNullType(e: MemberExpr, ctx: Ctx): Ty {
  const t = inferType(e.object, ctx);
  if (t.name !== "Option") fail("the non-null assertion ! applies to an optional value", e.object.pos, "remove the !");
  return t.args[0]!;
}

function constructorInstance(e: Extract<Expr, { kind: "NewExpr" }>, ctx: Ctx, validate = false, expected?: Ty) {
  const info = ctx.types.get(e.className)!;
  const sig = info.ctor ?? { params: [], ret: ty(info.name) };
  return instantiate(sig, info.typeParams, e, ctx, inferType, validate, expected);
}

function isStringy(e: Expr, ctx: Ctx): boolean {
  return isString(inferType(e, ctx));
}

/** `a + b` where either side is a string → concatenation (`format!`). */
function isStringConcat(e: Expr, ctx: Ctx): boolean {
  return e.kind === "BinaryExpr" && e.op === "+" && (isStringy(e.left, ctx) || isStringy(e.right, ctx));
}

// ---------- strings and format! ----------

export function rustStringLiteral(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (c === 0) out += "\\0";
    else if (c < 0x20 || c === 0x7f) out += `\\u{${c.toString(16)}}`;
    else out += ch;
  }
  return out + '"';
}

/** Pieces of a format string: literal text or an expression to interpolate. */
type Part = { text: string } | (Commented & { expr: Expr; printed?: boolean });

/** Flattens `"a" + x + "b"` into format pieces. */
function concatParts(e: Expr, ctx: Ctx): Part[] {
  // typeof decided at compile time: its text goes into the format string (typeofCheck.ts).
  const decided = typeofRewrite(e, ctx);
  if (decided) return concatParts(decided, ctx);
  if (e.kind === "TemplateExpr") {
    const parts: Part[] = [{ text: e.head }];
    for (const { expr: written, text, comments, after } of e.spans) {
      const known = typeofRewrite(written, ctx);
      const expr = known ?? written;
      if (!comments && !after && expr.kind === "TemplateExpr") parts.push(...concatParts(expr, ctx));
      else if (!comments && !after && expr.kind === "Literal" && expr.litKind === "string") parts.push({ text: String(expr.value) });
      else parts.push({ expr, comments, after });
      parts.push({ text });
    }
    return parts;
  }
  if (e.kind === "BinaryExpr" && isStringConcat(e, ctx)) return [...concatParts(e.left, ctx), ...concatParts(e.right, ctx)];
  if (e.kind === "Literal" && e.litKind !== "number") return [{ text: String(e.value) }];
  if (e.kind === "Literal") return [{ text: isFloatLiteral(e) ? String(e.value) : e.raw }];
  return [{ expr: e }];
}

/** A `String` seen as `&str` (to match string literals). A borrowed parameter already is one. */
export function asStr(e: Expr, code: string, ctx: Ctx): string {
  const v = e.kind === "Identifier" ? ctx.lookup(e.name) : undefined;
  // req.path is a &str already (expressRequest.ts).
  return v?.mode === "ref" || v?.mode === "mut" || borrowedRead(e) ? code : code + ".as_str()";
}

export function markDisplayed(t: Ty, ctx: Ctx): void {
  const info = ctx.types.get(t.name)?.enumInfo;
  if (info) info.displayed = true;
}

export function emitPanic(message: Expr, ctx: Ctx): string {
  checkFieldValue(message, STRING, "Error message", ctx);
  // Rust 2015 treats a single panic argument as literal text. Use an
  // explicit format argument even when the message only captures locals.
  if (message.kind === "Literal") return `panic!("{}", ${rustStringLiteral(String(message.value))})`;
  return `panic!("{}", format_args!(${buildFormat(concatParts(message, ctx), ctx)}))`;
}

/** Builds `"fmt", args` for format!/println!. Plain local variables are inlined: `{x}`. */
function buildFormat(parts: Part[], ctx: Ctx): string {
  let fmt = "";
  const args: string[] = [];
  readTexts(parts.flatMap(p => "text" in p ? [] : [p.expr]), ctx);
  for (const part of parts) {
    if ("text" in part) {
      fmt += part.text.replace(/\{/g, "{{").replace(/\}/g, "}}");
      continue;
    }
    const t = inferType(part.expr, ctx);
    if (t.name === "()") fail("an expression without a value cannot be printed", part.expr.pos);
    if (isSyncType(t) || isSharedType(t)) {
      const [message, hint] = isSyncType(t) ? syncPrintError(t) : sharedPrintError(t);
      fail(message, part.expr.pos, hint);
    }
    if (isThreadType(t)) {
      fail(t.name === "JoinHandle" ? "a thread handle cannot be printed" : t.name === "Mutex" ? "a Mutex cannot be printed" : "a value containing a Mutex or a thread handle cannot be printed",
        part.expr.pos, t.name === "JoinHandle" ? "print its result: h.join()" : "print the value it holds: m.get()");
    }
    const held = heldInterface(t, ctx);
    if (held) fail(`a value of the interface ${held} cannot be printed: its class is only known at run time`, part.expr.pos, `print what its methods give, such as value.${[...ctx.types.get(held)?.methods.keys() ?? ["name"]][0]}()`);
    if (t.enum) markDisplayed(t, ctx);
    // console.log(d) shows the ISO text; `${d}` would be the text of toString (dates.ts).
    if (t.name === DATE.name && !part.printed) refuseDateText(part.expr);
    if (part.printed) refuseUrlPrint(t, part.expr.pos);
    refuseExcelPrint(t, part.expr.pos);
    refuseBrowserPrint(t, part.expr.pos);
    refuseWordRead(t, part.expr.pos);
    // An optional value shows `undefined` or the value (optionalOutput.ts).
    const optional = shownOptional(part.expr, t, ctx, !!part.printed);
    if (optional?.inner.enum) markDisplayed(optional.inner, ctx);
    // A double has the digits of JavaScript (doubleText.ts).
    const big = !optional && part.printed && isBigInt(t);
    const double = optional ? undefined : shownDouble(part.expr, t, !!part.printed, ctx);
    const shown = optional ?? (double ? { spec: "", code: double } : undefined);
    const printed = !shown && ctx.types.get(t.name)?.parameter?.printed;
    if (printed) requireBound(t, "std::fmt::Display", ctx);
    const spec = printed ? "" : shown ? shown.spec : isDisplay(t) || ctx.types.get(t.name)?.standard?.display ? "" : ":?";
    if (spec && !shown) requireBound(t, "std::fmt::Debug", ctx);
    const v = part.expr.kind === "Identifier" ? ctx.lookup(part.expr.name) : undefined;
    if (v && !shown && !part.comments && !part.after && /^[a-z_][a-z0-9_]*$/.test(v.rustName)) {
      fmt += `{${v.rustName}${spec}}${big ? "n" : ""}`;
    } else {
      fmt += `{${spec}}${big ? "n" : ""}`;
      const read = shown ? shown.code : emitExpr(part.expr, ctx);
      const code = ctx.copiedFirst.has(part.expr) ? `{ ${read} }` : read;
      if (part.comments || part.after) {
        const lines: string[] = [];
        applyComments(lines, part.comments);
        lines.push(code);
        applyComments(lines, part.after);
        args.push("\n" + indent(lines.join("\n")) + "\n");
      } else args.push(code);
    }
  }
  const lit = rustStringLiteral(fmt);
  return args.length ? `${lit}, ${args.join(", ")}` : lit;
}

/** An enum is not a number nor a string in rust-ts: reject the TS implicit conversions. */
function checkEnumValue(e: Expr, expected: Ty, ctx: Ctx): void {
  const actual = inferType(e, ctx);
  if (actual.enum && expected.name !== actual.name) {
    fail(`mismatched types: expected ${renderType(expected)}, found enum \`${actual.name}\``, e.pos,
      isNumeric(expected) || isString(expected) ? "in rust-ts an enum is neither a number nor a string: keep the enum type" : undefined);
  }
  if (expected.enum && isKnown(actual) && actual.name !== expected.name) {
    const first = [...(ctx.types.get(expected.name)?.enumInfo?.members.keys() ?? [])][0];
    fail(`mismatched types: expected enum \`${expected.name}\`, found ${renderType(actual)}`, e.pos, first ? `use a member: ${expected.name}.${first}` : undefined);
  }
}

// ---------- emission ----------

/**
 * Emits an expression. `expected` is the type the context expects
 * (parameter, annotated variable...): it turns `2` into `2.0` for a `double`.
 */
// A value context consumes its operand. Reads, receivers and formatting borrow it.
export function emitOwned(e: Expr, ctx: Ctx, expected?: Ty): string {
  const text = constText(e, ctx);
  if (text !== undefined) return text;
  const decided = typeofRewrite(e, ctx);
  if (decided) return emitOwned(decided, ctx, expected);
  if (e.kind === "CastExpr" && isErrorCast(e, ctx)) return emitOwned(e.value, ctx, ERROR);
  if (expected?.name === CELL_VALUE.name && inferType(e, ctx).name !== CELL_VALUE.name) return emitCellValue(e, ctx);
  if (expected?.name === WORD.name && ["ObjectExpr", "ObjectSpreadExpr"].includes(e.kind)) return emitWordLiteral(e, ctx);
  // A value of an array of SQL parameters of several types (sqlValues.ts).
  if (expected?.name === "crate::RustTsPgValue" && inferType(e, ctx).name !== expected.name) return emitSqlValue(e, ctx);
  if (e.kind === "ConditionalExpr") return emitExpr(e, ctx, expected);
  // process.env[name] is a new value, not a place.
  const env = expected?.name === "Option" || !expected ? emitEnvRead(e, ctx) ?? emitRecordRead(e, ctx) : undefined;
  if (env) return env;
  // `T | undefined` expected: `undefined` → None, a value → Some(value).
  const optional = expected?.name === "Option" ? (e.kind === "ObjectExpr" && emitIteratorResult(e, expected, ctx)) || emitOptional(e, expected, ctx, inferType(e, ctx), inner => emitOwned(e, ctx, inner)) : undefined;
  if (optional) return optional;
  if (expected && isKnown(expected)) checkEnumValue(e, expected, ctx);
  // A named member where its union is expected: `Shape::Rect(rect)`.
  const union = expected && ctx.types.get(expected.name)?.unionInfo ? ctx.types.get(expected.name) : undefined;
  if (union && expected && e.kind !== "ObjectExpr") {
    const actual = inferType(e, ctx);
    if (isKnown(actual) && actual.name !== expected.name) {
      const variant = unionVariantOf(union, actual.name);
      if (!variant) {
        const members = [...union.unionInfo!.variants.values()].map(v => v.struct ?? JSON.stringify(v.tagValue)).join(", ");
        fail(`mismatched types: expected \`${expected.name}\`, found \`${renderType(actual)}\``, e.pos, `members of ${expected.name}: ${members}`);
      }
      union.unionInfo!.constructed.add(variant.variant);
      return `${expected.name}::${variant.variant}(${emitOwned(e, ctx, actual)})`;
    }
  }
  if (expected?.trait && e.kind !== "MatchExpr") {
    const actual = inferType(e, ctx);
    checkImplementation(actual, expected, e.pos, ctx);
    if (expected.closed && !actual.trait) return `${closedVariant(actual, expected, e.pos, ctx)}(${emitOwned(e, ctx)})`;
    if (!actual.trait && !expected.closed) return "Box::new(" + emitOwned(e, ctx) + ")";
  }
  const boxed = expected && emitStored(e, expected, ctx);
  if (boxed) return boxed;
  if (expected) checkFixed(e, expected, ctx);
  const lent = e.kind === "CallExpr" && ctx.readInPlace.has(e) && !!borrowOf(e, ctx);
  const code = lent ? borrowedCallCode(e, emitExpr(e, ctx, expected), ctx, true) : emitExpr(e, ctx, expected);
  refuseNumberMix(e, expected, ctx);
  const actual = inferType(e, ctx);
  if (actual === DATA_VIEW) fail("a DataView is a local borrow and cannot be copied or returned", e.pos);
  if (widens(actual, expected)) return wrap(e, ctx, ATOM) + ".to_vec()";
  if (borrowedRead(e)) return code + ".to_owned()";
  if (borrowedFieldRead(e, ctx)) return code + ".to_owned()";
  if (isCopy(actual)) return code;
  function cloneValue(): string {
    refuseDisposableClone(actual, e.pos, ctx);
    refuseFunctionCopy(actual, e.pos, ctx);
    if (!ctx.stateLets.has(e)) refuseStateCopy(actual, e.pos, ctx);
    requireBound(actual, "Clone", ctx);
    // A parameter `&impl Store` is not the enum.
    const borrowedStore = !!actual.closed && e.kind === "Identifier" && !!varOf(e, ctx)?.decl && "ty" in varOf(e, ctx)!.decl!;
    if (containsTrait(actual) || borrowedStore) fail("cannot copy a trait object", e.pos, "borrow the value, or move it at its last use");
    return code + ".clone()";
  }
  // A field of a narrowed variant is borrowed from the matched value.
  if (e.kind === "MemberExpr" && narrowedField(e, ctx)) return cloneValue();
  if (isRecursiveLink(e, ctx)) return code;
  if (e.kind === "Identifier") {
    const v = varOf(e, ctx);
    refuseUsingMove(v, e.pos);
    const init = v?.decl && "init" in v.decl ? v.decl.init as Expr | undefined : undefined;
    if (init && ctx.stateLets.has(init)) refuseStateCopy(actual, e.pos, ctx);
    if (v?.sliceView) return code + ".to_vec()";
    if (v?.mode === "ref" && isString(v.ty)) return code + ".to_owned()";
    if (v?.mode === "ref" || v?.mode === "mut" || ctx.reused.has(e)) return cloneValue();
    if (v?.generatorSlot) return v.generatorSlot + ".take().unwrap()";
  }
  if (e.kind === "IndexExpr") return cloneValue();
  if (e.kind === "ThisExpr") return cloneValue();
  if (e.kind === "MemberExpr") {
    let root: Expr = e;
    while (root.kind === "MemberExpr") root = root.object;
    // Rust forbids moving a field out of a value whose destructor still needs it.
    const owner = root.kind === "Identifier" ? ctx.lookup(root.name) : undefined;
    if (root.kind === "IndexExpr" || root.kind === "ThisExpr" || storedSearch(root, ctx) || (root.kind === "CallExpr" && borrowOf(root, ctx)?.kind === "field") || (root.kind === "Identifier" &&
        (ctx.reused.has(root) || ownsDestructor(owner, ctx) || owner?.mode === "ref" || owner?.mode === "mut"))) return cloneValue();
  }
  return code;
}

export function emitExpr(e: Expr, ctx: Ctx, expected?: Ty): string {
  // `typeof x === "string"`: a constant, or a presence test for an optional value (typeofCheck.ts).
  if (lowerCell(e, ctx, true)) return emitExpr(e, ctx, expected); // excelValues.ts
  const decided = typeofRewrite(e, ctx);
  if (decided) return emitExpr(decided, ctx, expected);
  switch (e.kind) {
    case "TemplateExpr": return numberText(e, ctx) ?? orderFormat(concatParts(e, ctx), ctx, parts => `format!(${buildFormat(parts, ctx)})`);
    case "ObjectExpr": return emitIteratorResult(e, expected, ctx) ?? emitObject(e, ctx, expected);
    case "ObjectSpreadExpr": return emitObjectSpread(e, ctx, expected);
    case "ArrowExpr": return emitClosure(e, ctx, expected, undefined, undefined, ctx.errors.results.has(givenTo(e)!), true);
    case "RegexExpr": return emitRegexValue(e, ctx);
    case "IndexExpr": {
      const env = emitEnvRead(e, ctx) ?? emitRecordRead(e, ctx);
      if (env) return env;
      const element = ctx.iteratedAccess.get(e);
      if (element) return element;
      const objTy = inferType(e.object, ctx);
      // pair[1] → pair.1: the index of a tuple is a constant.
      if (objTy.name === "Tuple") {
        const i = tupleIndex(e.index);
        if (i === undefined) fail("the index of a tuple must be an integer constant", e.index.pos, "t[0], t[1]...");
        if (i >= objTy.args.length) fail(`index ${i} is out of bounds: this tuple has ${objTy.args.length} element(s)`, e.index.pos, `type: ${renderType(objTy)}`);
        return wrap(e.object, ctx, ATOM) + "." + i;
      }
      const indexed = emitIndexOperator(e, objTy, ctx);
      if (indexed) return indexed;
      if (objTy.name !== "Vec") fail("indexing is only allowed on arrays and tuples or indexable classes", e.pos);
      return wrap(e.object, ctx, ATOM) + "[" + (ctx.firstIndices.get(e) ?? indexCode(e, ctx)) + "]";
    }
    case "SpreadExpr": return spreadError(e);
    case "OptionalExpr": return emitOptionalChain(e, ctx, expected);
    case "ArrayExpr": {
      // [id, ...cols]: the elements of cols in place.
      if (hasSpread(e)) return emitArraySpread(e, ctx, expected);
      // [1, "a"] where a tuple is expected → (1, String::from("a"))
      const pair = expected?.name === "Tuple" ? expected : e.tuple && inferType(e, ctx);
      if (pair) {
        if (e.items.length !== pair.args.length)
          fail(`this tuple has ${pair.args.length} element(s), ${e.items.length} given`, e.pos, `type: ${renderType(pair)}`);
        e.items.forEach((item, i) => checkFieldValue(item.value, pair.args[i]!, `element ${i} of the tuple`, ctx));
        const values = e.items.map((item, i) => emitOwned(item.value, ctx, pair.args[i]));
        return `(${values.join(", ")}${values.length === 1 ? "," : ""})`;
      }
      const elem = expected?.name === "Vec" && expected.args[0] && isKnown(expected.args[0]) ? expected.args[0] : doubleElements(e.items, item => inferType(item, ctx))
        ?? (expected?.name === "Vec" ? expected.args[0] : undefined);
      if (!elem && !e.items.length) fail("an empty array needs a type", e.pos, "const xs: int[] = [];");
      if (!elem) {
        const types = e.items.map(item => inferType(item.value, ctx));
        const first = types[0]!;
        const other = types.find(t => isKnown(t) && isKnown(first) && t.name !== first.name && !(isNumeric(t) && isNumeric(first)));
        if (other) fail(`the elements of an array must have the same type: found \`${renderType(first)}\` and \`${renderType(other)}\``, e.pos,
          `for a pair of values, declare a tuple: const p: [${tsName(first)}, ${tsName(other)}] = [...];`);
      }
      const open = expected?.size ? "[" : "vec![";
      if (expected?.size) checkSize(e.items.length, expected, e.pos);
      const values = e.items.map(item => emitOwned(item.value, ctx, elem));
      if (!e.endComments && !e.items.some(i => i.comments || i.after)) return open + values.join(", ") + "]";
      const lines = [open];
      e.items.forEach((item, i) => {
        applyComments(lines, item.comments, { pad: "    " });
        lines.push("    " + values[i] + ",");
        applyComments(lines, item.after, { pad: "    " });
      });
      applyComments(lines, e.endComments, { pad: "    " });
      return [...lines, "]"].join("\n");
    }
    case "Literal":
      return emitLiteral(e, expected);
    case "Identifier": {
      const v = varOf(e, ctx);
      if (v) return (v.place?.code ?? v.rustName) + (v.ty.name === "RustTsOutcome" && iteratorValues.has(e) ? ".value" : "");
      if (e.name === "os:EOL") return osEol;
      if (e.moduleDir && ctx.unbound(e.name)) return `String::from(${rustStringLiteral(e.moduleDir)})`;
      if (ctx.fns.get(e.name)?.async) fail("async functions must be called directly with await", e.pos);
      if (ctx.importedFns.get(e.name)?.source === "node:path") fail("call node:path functions directly", e.pos);
      if (ctx.errors.results.has(ctx.fns.get(e.name)!))
        fail(`the errors of \`${e.name}\` reach a try/catch: it cannot be used as a value`, e.pos, `call it directly: ${e.name}(...)`);
      if (ctx.fns.get(e.name)?.foreignC) fail("call the C function directly inside unsafe", e.pos);
      if (ctx.fns.has(e.name)) return ctx.functionPath(e.name);
      const constant = floatConstant(e, ctx);
      if (constant) return constant;
      if (e.name === "None") return "None";
      if (e.name === "Some" || e.name === "Ok" || e.name === "Err") fail(`\`${e.name}\` must be called with a value`, e.pos, `${e.name}(value)`);
      if (ctx.types.has(e.name)) fail(`\`${e.name}\` is a type, not a value`, e.pos, `to create an instance: new ${e.name}(...)`);
      return fail(`unknown variable \`${e.name}\``, e.pos, `declare it before use: let ${e.name} = ...;`);
    }
    case "MatchExpr":
      return emitMatch(e, ctx, expected, false);
    case "ConditionalExpr": {
      const condition = inferType(e.test, ctx);
      // `user ? user.name : "anonymous"`: an optional value tested as in JavaScript (truthiness.ts).
      if (isKnown(condition) && condition.name !== "bool" && !isTruthyCondition(e.test, ctx)) fail("a ternary condition must be boolean", e.test.pos);
      const t = expected && isKnown(expected) && !expected.impl ? expected : inferType(e, ctx);
      const branch = (v: Expr) => {
        // A value where an Option is expected: Some(value).
        const vt = t.name === "Option" && !isNone(v, ctx) && inferType(v, ctx).name !== "Option" ? innerOf(t) : t;
        if (isKnown(t) && v.kind !== "ConditionalExpr") checkFieldValue(v, vt, "ternary branch", ctx);
        // `{ let argv = ...; argv }[2]`: at the start of a branch, Rust reads the block as a statement.
        const code = emitOwned(v, ctx, t);
        return code.startsWith("{") && !code.endsWith("}") ? `let value = ${code}; value` : code;
      };
      const c = splitTernary(presentFirst(e, ctx), ctx);
      if (c !== e) return emitExpr(c, ctx, expected);
      ctx.pushScope();
      const close = openFields(e.test, [e.then], ctx);
      try {
        const present = truthyTernary(e.test, e.then, ctx);
        if (present) {
          const head = present.head;
          ctx.pushScope();
          present.declare();
          const then = branch(e.then);
          ctx.popScope();
          return `if ${head} { ${then} } else { ${branch(e.else)} }`;
        }
      } finally {
        close();
        ctx.popScope();
      }
      return `if ${emitCondition(e.test, ctx)} { ${branch(e.then)} } else { ${branch(e.else)} }`;
    }
    case "ThisExpr":
      if (!ctx.currentClass) fail("`this` only exists inside class methods", e.pos);
      if (ctx.ctorLocals) fail("bare `this` cannot be used in a constructor", e.pos, "access the fields: this.x");
      return ctx.builtThis ? "this" : "self";
    case "BinaryExpr":
      if (isDefaulted(e)) return emitDefaulted(e, ctx);
      // 24 * 3600 * 1000 where a double is expected → 24.0 * 3600.0 * 1000.0 (numbers.ts).
      if (expected && isFloat(expected) && isLiteralArithmetic(e)) return floatArithmetic(e, x => emitLiteral(x, expected));
      return emitBinary(e, ctx, expected);
    case "CastExpr": {
      if (isNonNull(e)) return emitNonNull(e, ctx, expected);
      if (isRowsAccess(e.value, x => inferType(x, ctx))) return emitRows(e.value, resolveType(e.target, ctx.types), ctx);
      if (e.value.kind === "CallExpr" && e.value.callee.kind === "Identifier" && e.value.callee.name === "auth:verify")
        return emitCall(e.value, ctx, resolveType(e.target, ctx.types));
      const to = resolveType(e.target, ctx.types);
      const filled = emitFilled(e, to, ctx);
      if (filled) return filled;
      if (isTypedValue(e, ctx)) {
        if (e.value.kind === "ArrayExpr" && !e.value.items.length && to.name === "Vec") return `Vec::<${renderType(innerOf(to), ctx.uses)}>::new()`;
        checkFieldValue(e.value, to, "`as`", ctx);
        return emitOwned(e.value, ctx, to);
      }
      const from = inferType(e.value, ctx);
      // (e as Error).message: a caught error already is one.
      if (to.name === ERROR.name) {
        if (from.name !== ERROR.name) fail("only a caught error can be seen as an Error", e.pos);
        return emitExpr(e.value, ctx, expected);
      }
      if (sameProjection(from, to)) return emitOwned(e.value, ctx, expected);
      if (!isNumeric(from) || !isNumeric(to)) fail("as requires two numeric types", e.pos);
      return wrap(e.value, ctx, UNARY) + " as " + renderType(to);
    }
    case "UnaryExpr": {
      const big = emitBigIntUnary(e, ctx);
      if (big) return big;
      if (e.op === "~") {
        if (!isInt(inferType(e.operand, ctx))) fail("~ requires an integer", e.pos);
        return "!" + wrap(e.operand, ctx, UNARY, expected);
      }
      if (e.op === "+") return emitExpr(e.operand, ctx, expected);
      // delete r[key] (records.ts).
      if (e.op === "delete") return emitDelete(e, ctx)!;
      // `!user` → `user.is_none()` (truthiness.ts).
      const negated = emitNegatedCondition(e, ctx);
      if (negated) return negated;
      const t = inferType(e.operand, ctx);
      const negative = emitNegOperator(e, t, ctx);
      if (negative) return negative;
      if (e.op === "!" && isKnown(t) && t.name !== "bool") {
        fail(`\`!\` applies to a boolean, not to \`${renderType(t)}\``, e.pos, "compare explicitly, e.g. `x == 0`");
      }
      if (e.op === "!") return "!" + asCondition(e.operand, () => wrap(e.operand, ctx, UNARY, expected));
      return `${e.op}${wrap(e.operand, ctx, UNARY, expected)}`;
    }
    case "AssignExpr":
      if (isStep(e)) return emitStaticWrite(e, ctx) ?? emitStep(e, emitAssignment({ ...e, gives: undefined }, ctx), ctx);
      return fail("an assignment cannot be used as a value", e.pos, "write it as a separate statement");
    case "MemberExpr":
      if (resolveExcelRead(e, ctx) || resolveBrowserRead(e, ctx) || resolveGetter(e, ctx, inferType)) return emitExpr(e, ctx, expected);
      { const cell = emitStaticRead(e, ctx); if (cell) return cell; }
      if (isExitCode(e, ctx)) return "crate::rust_ts_exit_code()";
      { const constant = floatConstant(e, ctx); if (constant) return constant; }
      // Math.PI → std::f64::consts::PI (math.ts)
      if (mathConstant(e, ctx)) return mathConstant(e, ctx)!;
      // const users: User[] = result.rows;
      if (isRowsAccess(e, x => inferType(x, ctx))) return emitRows(e, expected, ctx);
      return emitMember(e, ctx);
    case "CallExpr":
      return borrowedCallCode(e, callIndicesFirst(e, ctx, () => readBeforeWrite(e, ctx, call => emitCall(call, ctx, expected))), ctx) + (ownedChain(e, ctx) ? ownedChainCopy(e, ctx) : "");
    case "NewExpr": {
      if (ERROR_TYPES.has(e.className) && !ctx.types.has(e.className)) {
        if (e.args.length > 1 || e.typeArgs) fail("expected new Error(message)", e.pos);
        const msg = e.args[0];
        if (msg) checkFieldValue(msg, STRING, "Error message", ctx);
        return `crate::RustTsError::new(${rustStringLiteral(e.className)}, ${msg ? emitOwned(msg, ctx, STRING) : "String::new()"})`;
      }
      // new Date(...): dates.ts.
      if ((e.className === "Uint8Array" || e.className === "ArrayBuffer") && ctx.unbound(e.className)) return emitUint8Array(e, ctx);
      if (e.className === "DataView" && ctx.unbound(e.className)) fail("declare DataView as a local variable", e.pos);
      if (e.className === "MaybeUninit" && ctx.unbound(e.className)) fail("declare MaybeUninit as a local", e.pos);
      if (e.className === "CString" && ctx.unbound(e.className)) {
        const a = e.args[0];
        if (e.typeArgs || e.args.length !== 1 || !a || !isString(inferType(a, ctx)))
          fail("expected new CString(text)", e.pos);
        return 'std::ffi::CString::new(' + emitOwned(a, ctx, STRING) + ').expect("interior NUL in CString")';
      }
      if (e.className === "Arena" && ctx.unbound(e.className)) return emitArena(e, ctx);
      if (e.className === "Volatile" && ctx.unbound(e.className)) return emitVolatile(e, ctx);
      if (isDateNew(e, ctx)) return emitDateNew(e, ctx);
      const url = emitUrlNew(e, ctx) ?? emitExcelNew(e, ctx);
      if (url) return url;
      if (isRegExpNew(e, ctx)) return emitRegExpNew(e, ctx);
      if (isNumberFormatNew(e, ctx)) return emitNumberFormatNew(e, ctx);
      if (isPgNew(e)) return emitPgNew(e, ctx, value => inferType(value, ctx),
        value => value.kind === "Literal" ? rustStringLiteral(String(value.value)) : "&" + wrap(value, ctx, UNARY),
        value => emitExpr(value, ctx),
        pgListener(e, ctx, arrow => emitClosure(arrow, ctx, ty("Fn", ERROR, UNIT))));
      if (isCollectionNew(e, ctx)) return emitCollectionNew(e, ctx, expected);
      if (isMutexNew(e, ctx)) return emitMutexNew(e, ctx);
      if (isSyncNew(e, ctx)) return emitSyncNew(e, ctx);
      if (isSharedNew(e, ctx)) return emitSharedNew(e, ctx, expected);
      if (ctx.typeOnly.has(e.className)) fail(e.className + " was imported as a type only", e.pos);
      const info = ctx.types.get(e.className);
      if (!info) fail(`unknown class \`${e.className}\``, e.pos);
      if (e.typeArgs?.length && !info.typeParams) fail(`class \`${e.className}\` is not generic`, e.pos);
      if (info.enumInfo) fail(`\`${e.className}\` is an enum: \`new\` is not allowed`, e.pos, `use a member: ${e.className}.${[...info.enumInfo.members.keys()][0]}`);
      if (info.abstractBase) fail("cannot instantiate abstract class " + e.className, e.pos, "construct a concrete subclass");
      if (!info.isClass) fail(`\`${e.className}\` is an interface: \`new\` is not allowed`, e.pos, "declare a `class` with a constructor");
      checkAccess(ctx, info.name, "constructor", e.pos);
      const { sig, args } = constructorInstance(e, ctx, true, expected);
      const made = `${info.name}${turbofish(args, ctx)}::new(${emitArgs(e.args, sig, `new ${e.className}`, e.pos, ctx)})`;
      return info.ctor ? callResult(made, e, info.ctor, ctx) : made;
    }
  }
}

/** Check field values before Rust generation, allowing context-typed numeric literals. */
export function checkFieldValue(value: Expr, expected: Ty, label: string, ctx: Ctx): void {
  // An SQL parameter of several types: emitSqlValue checks the value (sqlValues.ts).
  if (expected.name === "crate::RustTsPgValue" || expected.name === CELL_VALUE.name || expected.name === WORD.name && ["ObjectExpr", "ObjectSpreadExpr"].includes(value.kind)) return;
  if (value.kind === "ArrayExpr" && expected.name === "Vec") {
    for (const element of value.items) checkFieldValue(element.value, innerOf(expected), label, ctx);
    return;
  }
  if (value.kind === "ArrayExpr" && expected.name === "Tuple") {
    if (value.items.length !== expected.args.length)
      fail(`this tuple has ${expected.args.length} element(s), ${value.items.length} given`, value.pos, `type: ${renderType(expected)}`);
    value.items.forEach((element, i) => checkFieldValue(element.value, expected.args[i]!, label, ctx));
    return;
  }
  const actual = inferType(value, ctx);
  if (!isKnown(actual) || expected.trait) return;
  const union = ctx.types.get(expected.name);
  if (union?.unionInfo && unionVariantOf(union, actual.name)) return;
  if (value.kind === "UnaryExpr" && (value.op === "-" || value.op === "+") && value.operand.kind === "Literal")
    return checkFieldValue(value.operand, expected, label, ctx);
  if (value.kind === "Literal" && isNumeric(expected) &&
      (isInt(actual) || (isFloat(actual) && isFloat(expected)))) return;
  if (value.kind === "CallExpr" && value.callee.kind === "Identifier" && value.args[0] &&
      ctx.unbound(value.callee.name) && ["Some", "Ok", "Err"].includes(value.callee.name) && actual.name === expected.name) {
    return checkFieldValue(value.args[0], innerOf(expected, value.callee.name === "Err" ? 1 : 0), label, ctx);
  }
  if (widens(actual, expected) || checkStored(value, actual, expected, label, ctx)) return;
  if (actual.name !== expected.name || (fullyKnown(actual) && renderType(actual) !== renderType(expected)))
    fail(`mismatched types for ${label}: expected ${renderType(expected)}, found ${renderType(actual)}`, value.pos);
}

export function emitFieldValue(value: Expr, field: FieldInfo, label: string, ctx: Ctx): string {
  // A copied optional property already has its outer Option wrapper.
  const optionalSource = value.kind === "MemberExpr" &&
    ctx.types.get(inferType(value.object, ctx).name)?.fields.get(value.property)?.optional;
  // `label: undefined`, `label: name` (`name: string | undefined`): already an Option.
  const optionValue = inferType(value, ctx).name === "Option" && (field.boxedLink || (field.optional && innerOf(field.ty).name !== "Option"));
  const wrapSome = field.optional && !optionalSource && !optionValue;
  const expected = wrapSome ? innerOf(field.ty) : field.ty;
  checkFieldValue(value, expected, label, ctx);
  if (field.boxedLink) {
    const child = value.kind === "CallExpr" && value.callee.kind === "Identifier" && value.callee.name === "Some"
      ? value.args[0] : value;
    if (child?.kind === "Identifier" && ctx.reused.has(child))
      fail("shared recursive link " + label, child.pos, "each child must have a single owner");
  }
  const code = emitOwned(value, ctx, expected);
  if (field.boxedLink && code !== "None") return wrapSome ? `Some(Box::new(${code}))` : `${code}.map(Box::new)`;
  return wrapSome ? `Some(${code})` : code;
}

type ObjectLiteral = Extract<Expr, { kind: "ObjectExpr" }>;

function emitObject(e: ObjectLiteral, ctx: Ctx, expected?: Ty): string {
  if (expected?.name === WORD.name) return emitWordLiteral(e, ctx);
  if (expected?.name === "serde_json::Value") return jsonReference(e, ctx, jsonCaller).slice(1);
  // {} where a Record is expected (records.ts).
  const record = e.kind === "ObjectExpr" ? emitRecordLiteral(e, ctx, expected) : undefined;
  if (record) return record;
  const info = expected && ctx.types.get(expected.name);
  if (info?.unionInfo) return emitVariant(e, info, ctx);
  if (expected?.name === ERROR.name) fail("an object literal is not an error", e.pos, "Object.assign(new Error(message), { status: 404 })");
  if (!info || info.isTrait || info.isClass)
    fail("an object literal needs an interface of fields", e.pos,
      info?.isClass ? `use new ${info.name}(...)` : "give the type: const user: User = { ... };");
  if (info.typeParams && expected) {
    const fields = specializedFields(expected, info.fields, ctx);
    return structLiteral(e, info.name + turbofish(expected.args, ctx), info.name, fields, info.tags, ctx);
  }
  return structLiteral(e, info.name, info.name, info.fields, info.tags, ctx);
}

/** `{ kind: "circle", r: 1 }` where a `Shape` is expected: the tag selects the variant. */
function emitVariant(e: ObjectLiteral, info: import("./context.js").TypeInfo, ctx: Ctx): string {
  const u = info.unionInfo!;
  const tags = [...u.variants.keys()].map(t => JSON.stringify(t)).join(", ");
  const tagField = e.fields.find(f => f.name === u.tag);
  if (!tagField) fail(`missing tag field: ${info.name}.${u.tag}`, e.pos, `add ${u.tag}: one of ${tags}`);
  const tag = tagField.value;
  if (tag.kind !== "Literal" || tag.litKind !== "string") fail(`the tag \`${u.tag}\` must be a string literal`, tag.pos, `one of ${tags}`);
  const variant = u.variants.get(String(tag.value));
  if (!variant) fail(`${JSON.stringify(tag.value)} is not a tag of \`${info.name}\``, tag.pos, `tags: ${tags}`);
  u.constructed.add(variant.variant);
  const path = `${info.name}::${variant.variant}`;
  if (variant.struct) {
    const member = ctx.types.get(variant.struct)!;
    return `${path}(${structLiteral(e, variant.struct, variant.struct, member.fields, member.tags, ctx)})`;
  }
  return structLiteral(e, path, path, variant.fields, new Map([[u.tag, variant.tagValue]]), ctx);
}

/** `Name { a: x, b: y }`. Tag fields (string literal types) are checked, then left out of the Rust value. */
function structLiteral(e: ObjectLiteral, path: string, label: string, fields: Map<string, FieldInfo>, tags: Map<string, string> | undefined, ctx: Ctx): string {
  // Preserve evaluation order, including moves and calls with side effects.
  const remaining = new Map(fields);
  const entries: { code?: string; field?: ObjectLiteral["fields"][number] }[] = e.fields.map(f => {
    const tag = tags?.get(f.name);
    if (tag !== undefined) {
      if (f.value.kind !== "Literal" || f.value.value !== tag) fail(`\`${label}.${f.name}\` must be ${JSON.stringify(tag)}`, f.value.pos);
      return { field: f };
    }
    const field = remaining.get(f.name);
    if (!field) fail(`unknown field: ${label}.${f.name}`, f.pos, "available fields: " + ([...fields.keys()].join(", ") || "(none)"));
    remaining.delete(f.name);
    const name = rustName(f.name);
    const value = borrowedFieldValue(f, label, ctx) ?? emitFieldValue(f.value, field, label + "." + f.name, ctx);
    return { field: f, code: name === value ? name : `${name}: ${value}` };
  });
  for (const [name, field] of remaining) {
    if (!field.optional) fail(`missing required field: ${label}.${name}`, e.pos, `add ${name}: ...`);
    entries.push({ code: rustName(name) + ": None" });
  }
  const codes = entries.flatMap(x => (x.code === undefined ? [] : [x.code]));
  if (!e.endComments && !e.fields.some(f => f.comments || f.after) && codes.every(v => !v.includes("\n")))
    return codes.length ? `${path} { ${codes.join(", ")} }` : path;
  const lines = [path + " {"];
  for (const { code, field } of entries) {
    applyComments(lines, field?.comments, { pad: "    " });
    if (code !== undefined) lines.push(indent(code) + ",");
    applyComments(lines, field?.after, { pad: "    " });
  }
  applyComments(lines, e.endComments, { pad: "    " });
  return [...lines, "}"].join("\n");
}

export function emitLiteral(e: Literal, expected?: Ty): string {
  if (e.litKind === "string") return `String::from(${rustStringLiteral(String(e.value))})`;
  if (e.litKind === "boolean") return String(e.value);
  if (e.litKind === "bigint") return emitBigIntLiteral(e);
  let raw = e.raw;
  if (raw.startsWith(".")) raw = "0" + raw;
  if (raw.endsWith(".")) raw += "0";
  if (expected && isFloat(expected) && !isFloatLiteral(e) && /^[0-9_]+$/.test(raw)) raw += ".0";
  return raw;
}

export function cheapDefault(e: Expr): boolean {
  return e.kind === "Literal" && e.litKind !== "string" && e.litKind !== "bigint";
}

function emitCoalesce(left: Expr, right: Expr, ctx: Ctx): string {
  // `result.rowCount ?? 0`: the types of pg allow null, rust-ts only reads non-null counts.
  if (isRowCount(left, ctx)) {
    if (inferType(right, ctx).name !== "i32") fail("the default of rowCount must be an int", right.pos, "result.rowCount ?? 0");
    return emitExpr(left, ctx);
  }
  const option = inferType(left, ctx);
  if (option.name !== "Option")
    fail("the value on the left of ?? must be optional", left.pos, "use an optional field or an Option<T>");
  const fallback = inferType(right, ctx);
  const inner = innerOf(option);
  const keepOption = fallback.name === "Option" && inner.name !== "Option";
  const expected = !isKnown(inner) ? fallback : keepOption ? option : inner;
  checkFieldValue(right, expected, "the default value of ??", ctx);
  const source = emitOwned(left, ctx);
  const other = emitOwned(right, ctx, expected);
  if (cheapDefault(right)) {
    const receiver = precOf(left, ctx) < ATOM ? `(${source})` : source;
    return `${receiver}.unwrap_or(${other})`;
  }
  // Evaluate the fallback only on None. A match keeps any Rust `?` in the enclosing function.
  const present = keepOption ? "Some(value)" : "value";
  return `match ${source} { Some(value) => ${present}, None => ${other} }`;
}

function emitBinary(e: Expr & { kind: "BinaryExpr" }, ctx: Ctx, expected?: Ty): string {
  return e.op === "&&" || e.op === "||" ? logicalCode(e, () => emitBinaryCode(e, ctx, expected)) : emitBinaryCode(e, ctx, expected);
}

function emitBinaryCode(e: Expr & { kind: "BinaryExpr" }, ctx: Ctx, expected?: Ty): string {
  if (e.right.kind === "Identifier" && e.right.name === "None" && inferType(e.left, ctx).name === "RustTsOutcome")
    return (e.op === "!==" ? "!" : "") + wrap(e.left, ctx, ATOM) + ".done";
  const enums = ctx.inConst ? constEnumTest(e, ctx) : undefined;
  const texts = constTextTest(e, ctx);
  if (texts) return texts;
  if (enums) return `${enums.negated ? "!" : ""}matches!(${emitExpr(enums.value, ctx)}, ${emitExpr(enums.member, ctx)})`;
  if (e.op === "??") return emitPatternDefault(e, ctx) ?? emitCoalesce(e.left, e.right, ctx);
  if (e.op === "&&" || e.op === "||") {
    const test = tagBranches(e, ctx);
    if (test?.guard) {
      const body = [{ kind: "ExprStmt" as const, expr: test.guard, pos: test.guard.pos }];
      if (readsPayload(test.access, body)) {
        const arm = narrowArm(test.access, test.then ?? test.otherwise!, body, false, ctx);
        const condition = withNarrowing(arm.narrowing, ctx, () => emitTagGuard(test.guard!, ctx));
        const subject = subjectCode(test.access.object, false, ctx);
        return test.then ? `matches!(${subject}, ${arm.pattern} if ${condition})`
          : `!matches!(${subject}, ${arm.pattern} if !(${condition}))`;
      }
    }
  }
  const chosen = emitValueOr(e, ctx) ?? emitIn(e, ctx);
  if (chosen) return chosen;
  if (e.op === "instanceof") return emitInstanceof(e, ctx);
  // `a?.city === "Lyon"` → `a.as_ref().is_some_and(|a| a.city == "Lyon")` (optionalChain.ts)
  const chained = emitOptionalComparison(e, ctx);
  if (chained) return chained;
  // `x === undefined` → `x.is_none()`
  const none = emitNoneTest(e, ctx, x => emitRecordRef(x, ctx) ?? wrap(x, ctx, ATOM), x => inferType(x, ctx));
  if (none) return none;
  const equal = emitOptionalEqual(e, ctx);
  if (equal) return equal;
  // `format === "csv"` with `format: string | undefined` → `format.as_deref() == Some("csv")`
  const compared = emitOptionalCompare(e, x => wrap(x, ctx, ATOM), x => inferType(x, ctx),
    x => x.kind === "Literal" && x.litKind === "string" ? rustStringLiteral(String(x.value)) : emitExpr(x, ctx));
  if (compared) return compared;
  // `s.kind === "circle"` → `matches!(s, Shape::Circle { .. })`
  const test = tagTest(e, ctx);
  if (test) return `${test.negated ? "!" : ""}matches!(${emitExpr(test.access.object, ctx)}, ${plainPattern(test.access.name, test.variant)})`;
  if (isStringConcat(e, ctx)) {
    if (e.op === "+") return orderFormat(concatParts(e, ctx), ctx, parts => `format!(${buildFormat(parts, ctx)})`);
  }
  // b - a, a < b with dates: their times (dates.ts).
  const dated = emitDateBinary(e, ctx);
  if (dated) return dated;
  const op = e.op === "===" ? "==" : e.op === "!==" ? "!=" : e.op;
  if (op === "==" || op === "!=") readTexts([e.left, e.right], ctx);
  const p = PREC[e.op] ?? ATOM;
  const lt = inferType(e.left, ctx);
  const rt = inferType(e.right, ctx);
  const big = emitBigIntBinary(e, lt, rt, ctx);
  if (big) return big;
  if (countsRounded(e, expected, ctx)) return `${wrap(e.left, ctx, p, expected)} ${e.op} ${wrap(e.right, ctx, p + 1, expected)}`;
  if (e.op === "**") fail("`**` applies to two bigint values", e.pos, "use Math.pow(x, y) for numbers");
  if (shifts.has(op) || ["&", "|", "^"].includes(op)) {
    if (!isInt(lt) || !isInt(rt)) fail(op + " requires integer operands", e.pos);
    if (shifts.has(op)) {
      const width = expected && isInt(expected) && isLiteralArithmetic(e.left) ? expected : lt;
      return emitShift(e.left, op, e.right, width, ctx);
    }
  }
  // `client !== ws`: the same connection (ws compares references).
  if (isWs(lt) || isWs(rt)) {
    if (!isWs(lt) || !isWs(rt) || !["==", "!="].includes(op)) fail(`operator ${e.op} compares two WebSocket connections here`, e.pos);
    return `${wrap(e.left, ctx, ATOM)}.id() ${op} ${wrap(e.right, ctx, ATOM)}.id()`;
  }

  if (["+", "-", "*", "/", "%"].includes(op)) {
    const overloaded = emitArithmeticOperator(e, lt, op, p, ctx);
    if (overloaded) return overloaded;
    for (const t of [lt, rt]) {
      if (t.name === "Option") fail(`optional value in a ${op} operation`, e.pos,
        "give a default value with ??, for example (value ?? 0)");
      if (isKnown(t) && !isNumeric(t)) fail(`operator ${op} requires numbers`, e.pos);
    }
  }
  if (lt.enum || rt.enum) {
    if (!["==", "!=", "===", "!=="].includes(e.op)) {
      fail(`operator ${e.op} does not apply to an enum`, e.pos, "compare enum values with === or !==");
    }
    const [en, other] = lt.enum ? [lt, rt] : [rt, lt];
    if (isKnown(other) && other.name !== en.name) {
      fail(`comparison between enum \`${en.name}\` and \`${renderType(other)}\``, e.pos, `compare with a member: ${en.name}.${[...(ctx.types.get(en.name)?.enumInfo?.members.keys() ?? [])][0] ?? "X"}`);
    }
  }
  if (COMPARISON.has(e.op) && (isSharedType(lt) || isSharedType(rt))) {
    fail(`${e.op} does not compare a ${isSharedType(lt) ? lt.name : rt.name}`, e.pos,
      isSharedType(lt) && (lt.name === "Rc" || lt.name === "Arc") ? "a.ptrEq(b) tests the same value, a.value === b.value compares the values" : "compare the values it holds");
  }
  if (COMPARISON.has(e.op) && lt.name === rt.name) {
    requireBound(lt, ["==", "!="].includes(op) ? "PartialEq" : "PartialOrd", ctx);
  }
  // `x !== undefined && x > 1`: the value after the test (truthiness.ts).
  const chain = narrowedChain(e, ctx);
  if (chain) return chain;
  if ((e.op === "&&" || e.op === "||") && ((isKnown(lt) && lt.name !== "bool") || (isKnown(rt) && rt.name !== "bool"))) {
    fail(`\`${e.op}\` applies to booleans`, e.pos, "compare explicitly, e.g. `x != 0`");
  }
  if (isNumeric(lt) && isNumeric(rt) && lt.name !== rt.name && !isLiteralArithmetic(e.left) && !isLiteralArithmetic(e.right)) {
    fail(`operation \`${e.op}\` between \`${lt.name}\` and \`${rt.name}\``, e.pos, "Rust does not mix numeric types: use the same type on both sides");
  }

  // id * 12.5 with an int id: rustc refuses it too.
  for (const [literal, other, t] of [[e.left, e.right, rt], [e.right, e.left, lt]] as const)
    if (isLiteralArithmetic(literal) && !isLiteralArithmetic(other) && isInt(t) && isFloat(inferType(literal, ctx)))
      fail(`operation \`${e.op}\` between \`${t.name}\` and \`f64\``, e.pos, `convert the integer: ${other.kind === "Identifier" ? other.name : "(value)"} as double`);

  // Comparing a string with a literal: `s == "abc"` without allocating.
  const side = (x: Expr, other: Ty, minPrec: number, otherExpr: Expr): string => {
    if (x.kind === "Literal" && x.litKind === "string" && COMPARISON.has(e.op) && isString(other)) return rustStringLiteral(String(x.value));
    // Math.round(x) / 100: the literal does not ask for an integer (math.ts).
    return wrap(x, ctx, minPrec, isNumeric(other) && !mathBesideLiteral(x, otherExpr, ctx) ? other : undefined);
  };
  const leftMin = COMPARISON.has(e.op) ? p + 1 : p;
  return `${side(e.left, rt, leftMin, e.right)} ${op} ${side(e.right, lt, p + 1, e.left)}`;
}

function checkAccess(ctx: Ctx, owner: string, member: string, pos: number): void {
  if (ctx.currentClass?.name !== owner && ctx.types.get(owner)?.privateMembers.has(member))
    fail("access to a private member: " + owner + "." + member, pos);
}

function isRecursiveLink(e: Expr, ctx: Ctx): boolean {
  return e.kind === "MemberExpr" && !!ctx.types.get(inferType(e.object, ctx).name)?.fields.get(e.property)?.boxedLink;
}

function generatorField(place: string, write: boolean): string {
  // The read guard must be dropped before yielding or evaluating another field access.
  return write ? `(*(&mut ${place}).lock().unwrap())` :
    `{ let value = ${place}.lock().unwrap().clone(); value }`;
}

function emitMember(e: MemberExpr, ctx: Ctx, storage = false): string {
  if (e.property === "length") lendFilter(e.object, ctx);
  const constant = integerConstant(e, ctx);
  if (constant) return constant.code;
  if (isSharedValue(e, ctx)) return emitSharedValue(e, ctx);
  if (e.property === "length" && isRowsAccess(e.object, x => inferType(x, ctx)))
    return `(${wrap(e.object.object, ctx, ATOM)}.rows.len() as i32)`;
  // process.env.PORT (processEnv.ts); r.key and Object.keys(r).length on a Record (records.ts).
  const env = emitEnvRead(e, ctx) ?? emitRecordRead(e, ctx) ?? emitKeyCount(e, ctx);
  if (env) return env;
  if (processArgv(e, ctx)) return `{
    let exe = std::env::current_exe().expect("executable path").to_string_lossy().into_owned();
    let mut argv = vec![exe.clone(), exe];
    argv.extend(std::env::args_os().skip(1).map(|s| s.to_string_lossy().into_owned()));
    argv
}`;
  const field = rustName(e.property);
  // this.x
  if (e.object.kind === "ThisExpr") {
    const cls = ctx.currentClass;
    if (!cls) return fail("`this` only exists inside class methods", e.object.pos);
    if (!cls.fields.has(e.property)) {
      const hint = cls.methods.has(e.property) ? `it is a method: call it with this.${e.property}()` : `fields of ${cls.name}: ${[...cls.fields.keys()].join(", ") || "(none)"}`;
      fail(`class \`${cls.name}\` has no field \`${e.property}\``, e.pos, hint);
    }
    if (ctx.ctorLocals) {
      if (!ctx.ctorLocals.has(e.property)) fail(`\`this.${e.property}\` is read before it is initialized`, e.pos, `assign this.${e.property} = ... first`);
      return field;
    }
    if (cls.fields.get(e.property)?.generatorShared) return generatorField((ctx.builtThis ? "this." : "self.") + field, ctx.writes.has(e));
    return `${ctx.builtThis ? "this" : "self"}.${field}`;
  }
  const narrowed = narrowedField(e, ctx);
  if (narrowed) return narrowed.rustName;
  readLent(e.object, ctx);
  const access = tagAccess(e, ctx);
  const subject = e.object.kind === "Identifier" ? e.object.name : "x";
  if (access) {
    fail(`the tag \`${e.property}\` of \`${access.name}\` can only be compared or switched on`, e.pos,
      `switch (${subject}.${e.property}) { case ${JSON.stringify([...access.union.variants.keys()][0])}: ... } or if (${subject}.${e.property} === ...)`);
  }
  const state = wsState(e, ctx);
  if (state) return state;
  const member = enumMember(e, ctx);
  if (member) {
    const code = enumVariant(e, member.owner, member.info);
    member.info.constructed.add(e.property);
    return code;
  }
  if (e.object.kind === "Identifier" && !ctx.lookup(e.object.name) && ctx.types.has(e.object.name)) {
    fail(`\`${e.object.name}.${e.property}\`: static fields are not supported`, e.pos, "use a `static` method");
  }
  const nonNull = isPresent(e, ctx);
  const objTy = nonNull ? nonNullType(e, ctx) : inferType(e.object, ctx);
  // req.user!.id: TypeError in Node when the value is not set.
  const missing = `.expect("TypeError: Cannot read properties of undefined (reading '${e.property}')")`;
  // rules.find(...)!.name, where the elements hold functions: the element is borrowed.
  const search = nonNull && !ctx.writes.has(e) ? storedSearch(e.object, ctx) : undefined;
  const obj = search ? emitSearchRef(e.object, search, ctx) + missing : nonNull && ctx.writes.has(e) && chosenPlace(e.object, ctx) ? emitChosen(e.object, ctx) + missing : nonNull && !ctx.writes.has(e) && isRecordPlace(e.object, ctx) ? emitRecordRef(e.object, ctx) + missing : nonNull ? `${wrap(e.object, ctx, ATOM)}.${ctx.writes.has(e) ? "as_mut" : "as_ref"}()` + missing : wrap(e.object, ctx, ATOM);
  if (objTy.name === processSig.ret.name) {
    if (ctx.writes.has(e)) fail("process output fields are read-only", e.pos);
    processField(e.property, e.pos);
    return obj + "." + e.property;
  }
  if (objTy.name === RESPONSE.name || (objTy.name === ERROR.name && !errorFields(ctx)?.has(e.property))) {
    memberType(e, ctx);
    return obj + "." + e.property;
  }
  if (isWs(objTy)) {
    wsMemberType(e.property, e.pos);
    return obj + ".ready_state()";
  }
  if (objTy.name === STATS.name) return emitStatsMember(objTy, e, wrap(e.object, ctx, ATOM))!;
  if (objTy.name === PG_RESULT.name) {
    if (e.property === "rows") fail("decode the rows into their type", e.pos, "const users = result.rows as User[];");
    pgResultMember(e.property, e.pos);
    return emitRowCount(e, e.object.kind === "Identifier" ? ctx.lookup(e.object.name) : undefined, obj);
  }
  if (!e.delegated) checkAccess(ctx, objTy.name, e.property, e.pos);
  if (objTy.typedBytes || objTy === DATA_VIEW || isBytes(objTy) && e.property === "byteLength") {
    if (e.property === "byteLength") return obj + ".len() as i32";
    if (e.property === "byteOffset") {
      const info = varOf(e.object, ctx);
      if (objTy === DATA_VIEW && !info?.byteOffset) fail("the position of this view in its buffer is not known here", e.pos, "pass the offset beside the view");
      if (info?.sliceView) fail("byteOffset requires the original Uint8Array", e.pos);
      return info?.byteOffset ? info.byteOffset + " as i32" : "0i32";
    }
  }
  if (e.property === "length" && isString(objTy)) return `${obj}.encode_utf16().count() as i32`;
  if (e.property === "length" && objTy.name === "Vec") return emitLazyLength(e, ctx) ?? `${obj}.len() as i32`;
  if (objTy.name === "Tuple") {
    if (e.property !== "length") fail(`a tuple has no property \`${e.property}\``, e.pos, "read an element: t[0]");
    return String(objTy.args.length);
  }
  if (isCollection(objTy)) {
    if (e.property !== "size") fail(`unknown property \`${e.property}\``, e.pos, "a Map or a Set exposes `size`");
    return `${obj}.len() as i32`;
  }
  const info = ctx.types.get(objTy.name);
  const tagValue = info?.tags?.get(e.property);
  if (tagValue !== undefined) fail(`\`${info!.name}.${e.property}\` is a tag: its value is always ${JSON.stringify(tagValue)}`, e.pos);
  if (info?.unionInfo) {
    const tag = info.unionInfo.tag;
    fail(`\`${info.name}\` has no field \`${e.property}\` before narrowing`, e.pos,
      `narrow it first: switch (${subject}.${tag}) { case ${JSON.stringify([...info.unionInfo.variants.keys()][0])}: ... }, or if (${subject}.${tag} === ...)` +
      (e.object.kind === "Identifier" ? "" : `; narrowing needs a local variable: const s = ...;`));
  }
  if (info && !info.fields.has(e.property)) {
    const hint = info.methods.has(e.property) ? `it is a method: ${e.property}()` : `fields of ${info.name}: ${[...info.fields.keys()].join(", ") || "(none)"}`;
    fail(`\`${info.name}\` has no field \`${e.property}\``, e.pos, hint);
  }
  const place = `${obj}.${field}`;
  if (info?.fields.get(e.property)?.generatorShared) return generatorField(place, ctx.writes.has(e));
  // Formatting macros borrow their arguments. Copy packed fields before borrowing.
  if (info?.layout?.packed && !storage && !ctx.writes.has(e)) return `std::convert::identity(${place})`;
  return !storage && info?.fields.get(e.property)?.boxedLink ? place + ".as_deref().cloned()" : place;
}

// ---------- calls ----------

/** `const c = b.add(1);` where add returns `this`: a copy, as for every value stored twice. */
function ownedChainCopy(e: CallExpr, ctx: Ctx): string {
  const t = inferType(e, ctx);
  refuseDisposableClone(t, e.pos, ctx);
  requireBound(t, "Clone", ctx);
  return ".clone()";
}

const CONSOLE: Record<string, string> = { log: "println!", info: "println!", debug: "println!", error: "eprintln!", warn: "eprintln!" };

/** TS string methods → Rust (anything else is snake_cased: toString → to_string). */
const STRING_METHODS: Record<string, (recv: string) => string> = {
  toUpperCase: (r) => `${r}.to_uppercase()`,
  toLowerCase: (r) => `${r}.to_lowercase()`,
  trim: (r) => `${r}.trim().to_string()`,
};

/** s.startsWith(t), s.endsWith(t), s.includes(t) → the str methods. */
const STRING_TESTS: Record<string, string> = { startsWith: "starts_with", endsWith: "ends_with", includes: "contains" };

/** Signature of the called function/method, when known. */
// Resolve the lexical binding before considering any prelude operation.
// Ownership analysis and emission share the original signature object.
function boundCall(c: Expr, ctx: Ctx, arity: number) {
  if (c.kind === "Identifier") {
    const local = ctx.lookup(c.name);
    if (local) return { sig: closureSig(local.ty), path: local.rustName,
      symbol: { kind: "local" as const, name: c.name } };
    const sig = ctx.fns.get(c.name);
    if (!sig) return;
    const imported = ctx.importedFns.get(c.name);
    const resolved = imported?.source === "node:path" ? pathSignature(imported.name, arity)
      : imported?.source === "node:fs/promises" && arity === 1
      ? { ...sig, params: sig.params.slice(0, 1), ret: BYTES } : sig;
    return { sig: resolved, path: ctx.functionPath(c.name), symbol: imported
      ? { kind: "import" as const, name: imported.name, source: imported.source }
      : { kind: "function" as const, name: c.name } };
  }
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier" || ctx.lookup(c.object.name)) return;
  const ns = ctx.namespaces.get(c.object.name);
  if (!ns) return;
  const sig = ns.functions.get(c.property);
  if (!sig) fail(`${c.object.name} does not export ${c.property}`, c.pos);
  return { sig, path: `crate::${ns.module}::${rustName(c.property)}`,
    symbol: { kind: "namespace" as const, name: ns.name + "." + c.property, source: ns.source } };
}

export function callSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  assertRecordValue(e.callee, ctx);
  const simd = simdCall(e, ctx);
  if (simd) return simd;
  const os = libcSig(e, ctx);
  if (os) return os;
  if (isCStrRead(e, ctx)) return { params: [{ name: "pointer", ty: ty("$Ptr", ty("i8")) }], ret: STRING };
  const auth = builtinSig(e) ?? filesSig(e) ?? groupBySig(e, ctx) ?? uriTextSig(e, ctx) ?? urlStaticSig(e, ctx) ?? handlebarsSig(e, ctx) ?? excelSig(e, ctx) ?? puppeteerSig(e, ctx) ?? wordSig(e, ctx) ?? csvSig(e, ctx) ?? structuredCloneSig(e, ctx) ?? authSig(e, ctx) ?? asyncStoreSig(e, ctx) ?? socketSig(e) ?? rustCall(e, ctx);
  if (auth) return auth;
  // Promise.all([...]) and await new Promise(r => setTimeout(r, ms)): promises.ts.
  // Date.now(), d.getTime() (dates.ts); Number.isNaN(x) (numbers.ts); re.test(s), s.replace(re, x) (regex.ts).
  const promise = promiseSig(e, ctx) ?? promiseHandleSig(e, ctx) ?? timerSig(e, ctx) ?? dateSig(e, ctx) ?? numberFormatSig(e, ctx) ?? radixSig(e, ctx) ?? textOrderSig(e, ctx) ?? numberTestSig(e, ctx) ?? regexSig(e, ctx) ?? bigIntSig(e, ctx) ?? dotenvSig(e) ?? numberParseSig(e, ctx) ?? fromEntriesSig(e, ctx) ?? jsonTextSig(e, ctx) ?? objectSig(e, ctx);
  if (promise) return promise;
  const c = e.callee;
  const target = boundCall(c, ctx, e.args.length);
  const stored = !target && storedCallSig(e, ctx);
  if (stored) return stored;
  if (target) return target.sig && instantiate(target.sig, target.sig.typeParams, e, ctx, inferType).sig;
  if (c.kind === "Identifier") {
    if (!ctx.unbound(c.name)) return;
    const raw = rawSig(e, c.name, ctx);
    if (raw) return raw;
    if (c.name === "sizeOf" || c.name === "alignOf") return { params: [], ret: ty("usize") };
    if (c.name === "waitForSignal") return { params: [{ name: "signal", ty: STRING }, { name: "timeoutMs", ty: I32 }], ret: BOOL, async: true };
    const factory = socketFactory(c.name);
    if (factory) return factory;
    if (c.name === "atomicFence") return { params: [], ret: UNIT };
    if (c.name === "allocationCount") return { params: [], ret: ty("usize") };
    if (c.name === "leakStatic") return leakSig(e, ctx);
    if (c.name === "openReadOnly") return openFileSig;
    if (c.name === "runProcess") return processSig;
    if (c.name === "withCapacity") return { params: [], ret: ty("Vec", capacityElement(e, ctx)) };
    if (c.name === "fetch") return { async: true, params: [{name: "url", ty: STRING, mode: "ref"}], ret: RESPONSE };
    if (c.name === "assert") return { params: [], ret: UNIT };
    if (c.name === "String") return { params: e.args.map(a => ({ name: "value", ty: inferType(a, ctx), mode: "ref" as const })), ret: STRING };
    if (URI_FUNCTIONS.has(c.name)) return { params: [], ret: STRING };
    if (isSpawn(e, ctx)) return spawnSig(e, ctx);
    if (isChannelCall(e, ctx)) return channelSig(e, ctx);
    if (c.name === "parseInt" || c.name === "tryInto")
      return { params: [], ret: ty("Result", integerTarget(e, c.name, ctx), STRING) };
    const arg = e.args[0];
    const argTy = arg ? inferType(arg, ctx) : UNKNOWN;
    if (c.name === "Some") return { params: [], ret: ty("Option", argTy) };
    if (c.name === "Ok") return { params: [], ret: ty("Result", argTy, UNKNOWN) };
    if (c.name === "Err") return { params: [], ret: ty("Result", UNKNOWN, argTy) };
    return;
  }
  if (c.kind !== "MemberExpr") return undefined;
  const math = mathFunction(e, ctx);
  if (math) return { params: [], ret: mathType(e, math, ctx) };
  if (bufferStatic(c, ctx)) return { params: [], ret: c.property === "byteLength" ? I32 : BYTES };
  const from = arrayFrom(e, ctx);
  if (from) return { params: [], ret: ty("Vec", iterSource(from, ctx)?.item ?? (isString(inferType(from, ctx)) ? STRING : UNKNOWN)) };
  const filledTy = filledType(e, ctx);
  if (filledTy) return { params: [], ret: filledTy };
  const recvTy = inferType(c.object, ctx);
  const arena = arenaMethod(recvTy, c);
  if (arena) return arena;
  if (recvTy.name === "$Volatile") return volatileSig(recvTy, c);
  if (recvTy.name === "wide::f32x4") return vectorMethod(c.property, c.pos);
  const net = socketMethod(recvTy, c.property, e.pos);
  if (net) return net;
  const fileSig = fileMethod(recvTy, c.property, e.pos);
  if (fileSig) return fileSig;
  if (recvTy.name === "std::ffi::CString" && c.property === "asPtr") return { params: [], ret: ty("$Ptr", ty("i8")) };
  if (recvTy.name === "$Ptr" || recvTy.name === "$MutPtr") return pointerSig(recvTy, c.property, e.pos);
  if (recvTy.name === "$slot") return c.property === "write"
    ? { params: [{ name: "value", ty: recvTy.args[0]!, mode: "owned" }], ret: UNIT }
    : { params: [], ret: recvTy.args[0]! };
  if (recvTy === DATA_VIEW) return { params: [], ret: dataViewMethod(c).ret };
  const integer = integerMethod(c, recvTy, ctx);
  if (integer) return { params: [], ret: integer.ret };
  const stats = statsCallSig(recvTy, c);
  if (stats) return stats;
  if (recvTy.name === HASH.name) return hashSig(e, c.property);
  if (recvTy.name === RESPONSE.name && c.property === "text") return { async: true, params: [], ret: STRING };
  // The type of response.json() comes from the declaration that receives it.
  if (recvTy.name === RESPONSE.name && c.property === "json") return { async: true, params: [], ret: UNKNOWN };
  // Express: res.status(code) returns the response for chaining.
  if (isResponse(recvTy) && c.property === "headersSent") return { params: [], ret: BOOL };
  if (isResponse(recvTy)) return { params: [], ret: c.property === "status" || HEADER_METHODS.has(c.property) ? EXPRESS_RES : UNIT };
  if (isPg(recvTy)) return pgCallSig(recvTy, c.property, c.pos);
  if (isWs(recvTy)) return wsCallSig(c.property, c.pos);
  if (recvTy.name === EXPRESS_APP.name) return { params: [], ret: UNIT };
  // Lazy iterators: xs.values(), m.keys() and the iterator helpers (lazyChains.ts).
  const exchange = exchangeSig(c, recvTy);
  if (exchange) return exchange;
  const lazy = lazyCallType(e, c, recvTy, ctx);
  if (lazy) return { params: [], ret: lazy };
  if (isCollection(recvTy)) return collectionLoopSig(e, ctx) ?? collectionCallSig(recvTy, c.property);
  if (recvTy.name === "Mutex" || recvTy.name === "JoinHandle") return threadMethodSig(e, c, recvTy, ctx);
  if (isSyncType(recvTy)) return syncMethodSig(e, c, recvTy, ctx);
  if (isSharedType(recvTy)) return sharedMethodSig(e, c, recvTy, ctx);
  const member = textSearchSig(e, c, recvTy, ctx) ?? arrayMethodSig(c, recvTy) ?? textMethodSig(e, c, recvTy, ctx);
  if (member) return member;
  const copied = copyType(e, c, recvTy, ctx);
  if (copied) return { params: [], ret: copied };
  if (recvTy.name === "Vec") {
    if (isBytes(recvTy) && c.property === "toString") return { params: [], ret: STRING };
    if (c.property === "includes") return { params: [], ret: BOOL };
    if (c.property === "join") return { params: [], ret: STRING };
    if (["filter", "slice", "subarray", "sort", "concat"].includes(c.property)) return { params: [], ret: { ...recvTy, size: undefined } };
    if (["some", "every"].includes(c.property)) return { params: [], ret: BOOL };
    if (c.property === "find" || c.property === "findLast") return { params: [], ret: ty("Option", innerOf(recvTy)) };
    if (c.property === "findIndex" || c.property === "findLastIndex") return { params: [], ret: I32 };
    if (c.property === "forEach") return { params: [], ret: UNIT };
    if (c.property === "reduce" || c.property === "reduceRight") return { params: [], ret: accumulatorType(e, innerOf(recvTy), ctx) };
    if (c.property === "map" && e.args[0]) {
      const result = e.args[0].kind === "ArrowExpr" ? callbackType(e.args[0], [innerOf(recvTy), I32], ctx, e.args[0].async)
        : closureSig(inferType(e.args[0], ctx))?.ret ?? UNKNOWN;
      return { params: [], ret: ty("Vec", result) };
    }
  }
  if (heldMethod(recvTy, c.property, ctx)) return methodSig(recvTy.args[0]!, c.property, ctx);
  const combinator = recvTy.name === "Option" || recvTy.name === "Result" ? wrapperMethodType(e, c, recvTy, ctx) : undefined;
  if (combinator) return { params: [], ret: combinator };
  const wrapper = WRAPPER_METHODS[c.property];
  if (wrapper && (recvTy.name === "Option" || recvTy.name === "Result")) {
    return { params: [], ret: wrapper.ret(recvTy) };
  }
  if (c.object.kind === "Identifier" && c.object.name === "console" && !ctx.lookup("console")) return { params: [], ret: UNIT };
  if (c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && ctx.types.has(c.object.name)) {
    const m = ctx.types.get(c.object.name)?.methods.get(c.property);
    return m?.typeParams ? instantiate(m, m.typeParams, e, ctx, inferType).sig : m;
  }
  if (isString(recvTy)) {
    if (["split", "chars"].includes(c.property)) return { params: [], ret: ty("Vec", STRING) };
    if (Object.hasOwn(STRING_TESTS, c.property)) return { params: [], ret: BOOL };
    if (Object.hasOwn(STRING_METHODS, c.property) || ["toString", "slice", "charAt"].includes(c.property))
      return { params: [], ret: STRING };
  }
  const m = methodSig(recvTy, c.property, ctx);
  return m?.typeParams ? instantiate(m, m.typeParams, e, ctx, inferType).sig : m;
}

export function emitArgs(args: Expr[], sig: FnSig, what: string, pos: number, ctx: Ctx): string {
  // sum(1, 2, 3) with ...xs: int[] → sum(vec![1, 2, 3]).
  args = restArgs(args, sig, ctx);
  if (args.length > sig.params.length || sig.params.slice(args.length).some(p => !p.input)) {
    const expected = sig.params.map((p) => `${p.name}: ${renderType(p.ty)}`).join(", ");
    fail(`${what} expects ${sig.params.length} argument(s), ${args.length} given`, pos, `signature: (${expected})`);
  }
  const borrowed = new Map<string, "ref" | "mut">();
  return sig.params.map((p, i) => {
    const a = args[i];
    if (!a || (a.kind === "Identifier" && a.name === "undefined" && !ctx.lookup(a.name))) {
      if (!p.input && (!a || p.ty.name !== "Option")) fail("missing required argument " + p.name, a?.pos ?? pos);
      return (p.mode === "mut" ? "&mut " : "") + omittedArgument(p);
    }
    if (p.input) {
      const actual = inferType(a, ctx);
      if (actual.name === "Option" && p.input.name !== "Option") {
        const option = ty("Option", p.input);
        checkFieldValue(a, option, p.name, ctx);
        return emitOwned(a, ctx, option);
      }
      checkFieldValue(a, p.input, p.name, ctx);
      return "Some(" + emitOwned(a, ctx, p.input) + ")";
    }
    if (p.ty.name === "Fn" && p.ty.stored) {
      checkFieldValue(a, p.ty, p.name, ctx);
      return emitOwned(a, ctx, p.ty);
    }
    if (p.ty.name === "Fn") {
      if (sig.foreignC) {
        if (a.kind !== "Identifier" || ctx.lookup(a.name) || ctx.localFunctions.get(a.name)?.cAbi !== "export")
          fail('C callbacks require a named @extern("C") export function', a.pos);
        const callback = ctx.fns.get(a.name)!;
        const types = [...callback.params.map(param => param.ty), callback.ret];
        if (types.length !== p.ty.args.length || types.some((t, j) => renderType(t) !== renderType(p.ty.args[j]!)))
          fail("incompatible C callback signature", a.pos);
        return ctx.functionPath(a.name);
      }
      const fails = callbackFails(p, ctx.errors);
      if (a.kind === "ArrowExpr") return emitClosure(a, ctx, p.ty, p.genericFn, undefined, fails);
      const actual = inferType(a, ctx);
      const plain = (t: Ty): string => renderType({ ...t, stored: false, args: t.args.map(x => x.lentArg ? { ...x, lentArg: false } : x) });
      if (plain(actual) !== plain(p.ty)) fail("incompatible callback signature", a.pos);
      const lends = (t: Ty, declared: Ty | undefined, i: number): boolean => !!t.args[i]!.lentArg ||
        (!!declared && (isCopy(declared.args[i]!) !== isCopy(t.args[i]!) || isString(declared.args[i]!) !== isString(t.args[i]!) || isBoxed(declared.args[i]!) !== isBoxed(t.args[i]!)));
      // A function that takes an i32, where the callback receives a `&A`.
      // Both return their errors, or neither does; otherwise the closure adds or ends them.
      const returns = givenFails(a, ctx);
      const made = returns !== fails ? madeBy(a, ctx) : undefined;
      if (returns !== fails && !made && a.kind !== "Identifier" && a.kind !== "MemberExpr") fail("the errors of this callback reach a try/catch: keep it in a const first", a.pos);
      if (returns !== fails || p.ty.args.slice(0, -1).some((_, i) => lends(p.ty, p.genericFn, i) !== lends(actual, undefined, i))) {
        const params = p.ty.args.slice(0, -1).map((_, i) => ({ name: "arg" + i, type: undefined, pos: a.pos }));
        const args = params.map(({ name, pos }): Expr => ({ kind: "Identifier", name, pos }));
        const body = (callee: Expr): Expr => ({ kind: "CallExpr", callee, args, pos: a.pos });
        if (made) return adaptMade(a, made, ctx, callee => "move " + emitClosure({ kind: "ArrowExpr", pos: a.pos, params, returnType: undefined, body: body(callee) }, ctx, p.ty, p.genericFn, undefined, fails));
        const call = body(a);
        const site = ctx.errors.byNode.get(a);
        if (site?.kind === "given") ctx.errors.byNode.set(call, { ...site, kind: "call" });
        return emitClosure({ kind: "ArrowExpr", pos: a.pos, params, returnType: undefined, body: call }, ctx, p.ty, p.genericFn, undefined, fails);
      }
      return (movesFunction(a, sig, ctx) ? "" : "&") + (returns && a.kind === "Identifier" ? ctx.lookup(a.name)?.rustName ?? ctx.functionPath(a.name) : emitExpr(a, ctx));
    }
    const root = rootVar(a, ctx);
    if (p.genericRef !== undefined) checkFieldValue(a, p.ty, p.name, ctx);
    const prior = root && borrowed.get(root.name);
    if (prior === "mut" || (prior && p.mode === "mut"))
      fail("conflicting borrows of " + root?.name, a.pos, "use two separate variables");
    if (!p.mode || p.mode === "owned") return emitOwned(a, ctx, p.ty);
    if (p.genericRef && isString(p.ty) && a.kind === "Identifier" && ctx.lookup(a.name)?.mode === "ref")
      return "&" + emitExpr(a, ctx) + ".to_owned()";
    if (!p.genericRef && p.mode === "ref" && isString(p.ty) && a.kind === "Literal" && a.litKind === "string")
      return rustStringLiteral(String(a.value));
    // count(/a/g, s): a reference to the static of the literal (regex.ts).
    const regex = !p.genericRef && p.mode === "ref" ? regexBorrow(a, ctx) : undefined;
    if (regex) return regex;
    if (p.mode === "mut" && root && !root.mutable && !hasMutableNext(p.ty, ctx) && p.ty !== DATA_VIEW)
      fail("cannot modify a constant: " + root.name, a.pos, "declare it with let");
    if (root && a.kind === "Identifier") {
      borrowed.set(root.name, p.mode);
    }
    // size("abc") where size borrows a union of primitives: &Id::String(...) (primitiveUnions.ts).
    const union = borrowedUnionArg(a, p.ty, p.mode, ctx);
    if (union) return union;
    if (p.mode === "ref" && !p.genericRef && !p.ty.trait && !lentSlice(p) && lendsArgument(a, args, sig, ctx)) return emitExpr(a, ctx);
    const code = wrap(a, ctx, UNARY, p.ty);
    const mode = a.kind === "Identifier" ? varOf(a, ctx)?.mode : a.kind === "MemberExpr" ? narrowedField(a, ctx)?.mode : undefined;
    if (p.ty.trait) {
      const actual = inferType(a, ctx);
      checkImplementation(actual, p.ty, a.pos, ctx);
      if (p.exact && !actual.trait) return "&" + emitOwned(a, ctx, p.ty);
      // show(big ? new Circle(1) : new Square(2)): each branch is boxed.
      if (a.kind === "ConditionalExpr" && !p.ty.closed && !isBoxed(actual))
        return `{ let value: ${renderType(p.ty, ctx.uses)} = ${emitOwned(a, ctx, p.ty)}; value }${p.mode === "mut" ? ".as_mut()" : ".as_ref()"}`;
      if (isBoxed(actual) && !p.ty.lentArg && ((mode !== "ref" && mode !== "mut") || (a.kind === "Identifier" && varOf(a, ctx)?.boxRef)))
        return code + (p.mode === "mut" ? ".as_mut()" : ".as_ref()");
    }
    checkFixed(a, p.ty, ctx);
    if (lentSlice(p) && (widens(inferType(a, ctx), p.ty) || (a.kind === "Identifier" && varOf(a, ctx)?.sliceView))) return mode === "ref" || mode === "mut" ? code : "&" + code;
    if (p.mode === "ref" && widens(inferType(a, ctx), p.ty)) return `&${code}.to_vec()`;
    // A view of an array where the function takes `&Vec<T>`.
    if (a.kind === "Identifier" && varOf(a, ctx)?.sliceView && p.mode === "ref") return `&${code}.to_vec()`;
    if (a.kind === "ThisExpr") return selfView(p, ctx) ?? code;
    if (mode === "ref" || mode === "mut" || (ctx.writes.has(a) && lendsForWriting(a, ctx))) return code;
    return (p.mode === "mut" ? "&mut " : "&") + code;
  }).join(", ");
}

// Limit fusion to arithmetic and comparisons without calls, writes or indexing.
// Keeping other callbacks eager preserves their observable evaluation order.
function pureStage(e: CallExpr, ctx: Ctx): boolean {
  const c = e.callee, a = e.args[0];
  if (c.kind !== "MemberExpr" || !["map", "filter"].includes(c.property) ||
      a?.kind !== "ArrowExpr" || a.body.kind === "Block") return false;
  const src = inferType(c.object, ctx);
  if (src.name !== "Vec" || !isCopy(innerOf(src))) return false;
  const pure = (v: Expr): boolean => {
    if (v.kind === "Identifier" || v.kind === "Literal") return true;
    if (v.kind === "UnaryExpr") return pure(v.operand);
    if (v.kind !== "BinaryExpr" || v.op === "??") return false;
    if ((v.op === "/" || v.op === "%") && (v.right.kind !== "Literal" || Number(v.right.value) <= 0)) return false;
    return pure(v.left) && pure(v.right);
  };
  return pure(a.body);
}

export function requireJsonType(t: Ty, ctx: Ctx, pos: number, what = "JSON.parse"): void {
  if (t.name === "serde_json::Value") return;
  if (t.name === DATE.name) fail(`${what} gives the text of a date, not a Date`, pos, "declare the field as a string, then convert it: new Date(text)");
  if (isNumeric(t) || isString(t) || t.name === "bool") return;
  if (t.name === "Vec" || t.name === "Option" || isRecord(t)) return requireJsonType(innerOf(t), ctx, pos, what);
  if (t.name === "Tuple") return t.args.forEach(arg => requireJsonType(arg, ctx, pos, what));
  const info = ctx.types.get(t.name);
  if (!info || info.isClass || info.isTrait || !info.fields.size || ctx.importedTypes.has(t.name) || info.tags?.size)
    fail(what + " expects primitives, arrays or local data interfaces", pos);
  if (ctx.jsonTypes.has(t.name)) return;
  ctx.jsonTypes.add(t.name);
  for (const field of info.fields.values()) requireJsonType(field.ty, ctx, pos, what);
}

const isRowCount = (e: Expr, ctx: Ctx) =>
  e.kind === "MemberExpr" && e.property === "rowCount" && inferType(e.object, ctx).name === PG_RESULT.name;

/** `result.rows as User[]` → `result.decode::<User>()`: rows decoded by column name. */
function emitRows(e: MemberExpr, target: Ty | undefined, ctx: Ctx): string {
  if (!target || target.name === "_" || (target.name === "Vec" && target.args[0]?.name === "serde_json::Value")) {
    ctx.features.add("json");
    return `${wrap(e.object, ctx, ATOM)}.${ctx.pgDateText ? "json_rows_text_dates" : "json_rows"}()`;
  }
  if (target?.name !== "Vec" || !target.args[0])
    fail("decode the rows into an array of a local interface", e.pos, "const users = result.rows as User[];");
  requireRowType(target.args[0], ctx, e.pos);
  return `${wrap(e.object, ctx, ATOM)}.decode::<${renderType(target.args[0], ctx.uses)}>()`;
}

// ---------- Express replies ----------

/** res.status(code), res.send(text), res.json(value) on the ExpressResponse of a route handler. */
function emitResponseCall(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  if (passedErrors.has(e)) return `${emitExpr(c.object, ctx)}.pass_file_error(${emitOwned(e.args[0]!, ctx, ERROR)})`;
  if (unhandledErrors.has(e)) return emitExpr(c.object, ctx) + ".internal_error()";
  if (c.property === "headersSent") return emitExpr(c.object, ctx) + ".headers_sent()";
  // res.set(...), res.setHeader(...), res.end(...), res.send(buffer): expressReply.ts.
  const reply = emitReplyCall(e, c, ctx);
  if (reply) return reply;
  const arg = e.args[0];
  if (!arg || e.args.length !== 1 || e.typeArgs || e.awaited) fail(`res.${c.property} expects one argument`, e.pos);
  const recv = emitExpr(c.object, ctx);
  if (c.property === "status") {
    checkFieldValue(arg, I32, "status code", ctx);
    if (!isInt(inferType(arg, ctx))) fail("a status code is an int", arg.pos);
    return `${recv}.status(${emitExpr(arg, ctx, I32)})`;
  }
  if (c.property === "send") {
    if (!isString(inferType(arg, ctx))) fail("res.send expects a string", arg.pos, "use res.json(value) for other values");
    return `${recv}.send(${arg.kind === "Literal" ? rustStringLiteral(String(arg.value)) : "&" + wrap(arg, ctx, UNARY)})`;
  }
  return `${recv}.json(${jsonReference(arg, ctx)})`;
}

/** The call that writes JSON, for the messages: res.json or JSON.stringify. */
let jsonCaller = "res.json";

/** `&value`, written as JSON by Serde: the argument of res.json and of JSON.stringify (jsonText.ts). */
export function jsonReference(arg: Expr, ctx: Ctx, caller = "res.json"): string {
  const outside = jsonCaller;
  jsonCaller = caller;
  try {
    if (arg.kind === "ObjectSpreadExpr") {
      const value = jsonObjectSpread(arg, ctx, x => jsonLiteral(x, ctx));
      return `&${value.literal ? "serde_json::json!(" + value.literal + ")" : value.block}`;
    }
    // An optional value in the object: the JSON value is built key by key (optionalOutput.ts).
    if (arg.kind === "ObjectExpr" && hasOptionalField(arg, ctx)) return `&${optionalJsonObject(arg, ctx, x => jsonLiteral(x, ctx))}`;
    if (mapsToJson(arg, ctx)) return "&" + emitOwned(arg, ctx, JSON_LIST);
    return `&${arg.kind === "ObjectExpr" || arg.kind === "ArrayExpr"
      ? "serde_json::json!(" + jsonLiteral(arg, ctx) + ")" : wrap(arg, ctx, UNARY, serializable(arg, ctx))}`;
  } finally {
    jsonCaller = outside;
  }
}

const JSON_LIST = ty("Vec", ty("serde_json::Value"));

/** `users.map(u => ({ id: u.id }))` in a JSON value: a list of objects that need no interface. */
function mapsToJson(e: Expr, ctx: Ctx): boolean {
  if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.property !== "map" || e.args[0]?.kind !== "ArrowExpr") return false;
  const t = inferType(e, ctx);
  return t.name === "Vec" && !isKnown(innerOf(t));
}

/** Object and array literals keep their key order: `json!({ "id": id, "tags": ["a"] })`. */
export function jsonLiteral(e: Expr, ctx: Ctx): string {
  if (e.kind === "ObjectExpr") {
    if (!e.fields.length) return "{}";
    // `{ id, nickname }` with an optional nickname: the key is left out when undefined.
    if (hasOptionalField(e, ctx)) return `(${optionalJsonObject(e, ctx, x => jsonLiteral(x, ctx))})`;
    return "{ " + e.fields.map(f => `${rustStringLiteral(f.name)}: ${jsonLiteral(f.value, ctx)}`).join(", ") + " }";
  }
  if (e.kind === "ArrayExpr") return "[" + e.items.map(item => jsonLiteral(item.value, ctx)).join(", ") + "]";
  if (e.kind === "ObjectSpreadExpr") {
    const value = jsonObjectSpread(e, ctx, x => jsonLiteral(x, ctx));
    return value.literal ?? `(${value.block})`;
  }
  if (e.kind === "Literal" && e.litKind === "string") return rustStringLiteral(String(e.value));
  if (mapsToJson(e, ctx)) return `(${emitOwned(e, ctx, JSON_LIST)})`;
  const code = e.kind === "Literal" ? emitExpr(e, ctx) : emitExpr(e, ctx, serializable(e, ctx));
  return e.kind === "Literal" || /^[A-Za-z_][A-Za-z0-9_.]*$/.test(code) ? code : `(${code})`;
}

function serializable(e: Expr, ctx: Ctx): Ty {
  const t = inferType(e, ctx);
  requireSerializable(t, ctx, e.pos);
  return t;
}

/** JSON.stringify of primitives, arrays, tuples and local data interfaces (derive Serialize). */
function requireSerializable(t: Ty, ctx: Ctx, pos: number, nested = false): void {
  if (t.name === "serde_json::Value") return;
  // A date is its ISO text in JSON, or null when invalid (dates.ts).
  if (t.name === DATE.name) return;
  if (isNumeric(t) || isString(t) || t.name === "bool") return;
  if (ctx.types.get(t.name)?.serialized) return;
  if (isBytes(t)) fail(jsonCaller + " does not support Buffer values", pos, jsonCaller === "res.json" ? "send text with res.send(buffer.toString())" : "write its text: buffer.toString()");
  if (t.name === "Vec" || isRecord(t)) return requireSerializable(innerOf(t), ctx, pos, true);
  if (t.name === "Tuple") return t.args.forEach(arg => requireSerializable(arg, ctx, pos, true));
  // An optional field or element: its key is left out, or it is null in an array (optionalOutput.ts).
  if (t.name === "Option") {
    if (!nested && !t.nullable) fail(jsonCaller + " does not support optional values yet", pos);
    return requireSerializable(innerOf(t), ctx, pos, true);
  }
  if (isCollection(t)) fail("JSON.stringify turns a Map or a Set into {}", pos, "convert it to an array or an object literal first");
  const info = ctx.types.get(t.name);
  if (!isKnown(t) || !info || info.isClass || info.isTrait || !info.fields.size || (ctx.importedTypes.has(t.name) && !sharedForJson(info)) || info.tags?.size)
    fail(jsonCaller + " expects primitives, arrays, object literals or local data interfaces", pos);
  if (ctx.serializeTypes.has(t.name)) return;
  ctx.serializeTypes.add(t.name);
  for (const field of info.fields.values()) requireSerializable(field.ty, ctx, pos, true);
}

function isCStrRead(e: CallExpr, ctx: Ctx): boolean {
  const c = e.callee;
  return c.kind === "MemberExpr" && c.property === "read" && c.object.kind === "Identifier" &&
    c.object.name === "CStr" && ctx.unbound("CStr");
}

/** Calls being written without the copy of their text (constTexts.ts). */
const plainText = new WeakSet<CallExpr>();

export function emitCall(e: CallExpr, ctx: Ctx, expected?: Ty, iterator = false): string {
  if (givesConstText(e, ctx) && !plainText.has(e)) {
    plainText.add(e);
    try { return emitCall(e, ctx) + ".to_string()"; } finally { plainText.delete(e); }
  }
  checkPrintedArgs(e, ctx);
  const received = emitReceived(e);
  if (received) return e.args[0] ? inlineYield(e.args[0], received, ctx) : received;
  const simd = simdCall(e, ctx);
  if (simd) return emitSimd(e, simd, ctx);
  const os = libcSig(e, ctx);
  if (os) return emitLibc(e, os, ctx);
  if (isCStrRead(e, ctx)) {
    if (!ctx.unsafeBlock) fail("CStr.read requires an explicit unsafe block", e.pos);
    const a = e.args[0];
    if (e.awaited || e.typeArgs || e.args.length !== 1 || !a || renderType(inferType(a, ctx)) !== "*const i8")
      fail("expected CStr.read(Ptr<i8>)", e.pos);
    return 'std::ffi::CStr::from_ptr(' + emitExpr(a, ctx) + '.cast()).to_str().expect("invalid UTF-8 in CStr").to_owned()';
  }
  if (e.typeArgs && e.callee.kind === "MemberExpr") {
    const c = e.callee;
    const owner = c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && ctx.types.has(c.object.name)
      ? c.object.name : inferType(c.object, ctx).name;
    const method = ctx.types.get(owner)?.methods.get(c.property);
    if (!method?.typeParams) {
      if (method) fail("method " + c.property + " is not generic", c.pos);
      fail("type arguments on a method call are not supported yet for " + c.property, c.pos,
        "only user-defined generic class methods accept type arguments");
    }
  }
  const auth = emitBuiltin(e, ctx) ?? emitFiles(e, ctx) ?? emitGroupBy(e, ctx) ?? emitUriText(e, ctx) ?? emitUrlCall(e, ctx) ?? emitHandlebars(e, ctx) ?? emitExcel(e, ctx) ?? emitPuppeteer(e, ctx) ?? emitWord(e, ctx) ?? emitCsv(e, ctx) ?? emitStructuredClone(e, ctx) ?? emitAuth(e, ctx, expected) ?? emitAsyncStore(e, ctx) ?? emitSocketCall(e, ctx) ?? emitRustCall(e, ctx);
  if (auth) return auth;
  const c = e.callee;
  const dropped = emitDrop(e, ctx);
  if (dropped) return dropped;
  const operator = emitOperatorCall(e, ctx) ?? (e.callee.kind === "MemberExpr" ? emitAssignCall(e, inferType(e.callee.object, ctx), ctx) : undefined);
  if (operator) return operator;
  // req.query.search as string | undefined → incoming.query("search")
  const read = emitRequestRead(e, ctx, rustStringLiteral);
  if (read) return read;
  const secrets = emitCookieSecrets(e, ctx);
  if (secrets) return secrets;
  // const user: User = req.body; → the JSON body decoded by Serde, or Express's 400 page.
  if (ctx.express?.bodies.has(e)) {
    if (!expected || !isKnown(expected)) fail("req.body needs an explicit type", e.pos, "const user: User = req.body;");
    requireJsonType(expected, ctx, e.pos, "req.body");
    return `match ${ctx.express.bodyVar}.decode::<${renderType(expected, ctx.uses)}>() {
    Some(value) => value,
    None => return ExpressResponse::error(400),
}`;
  }
  // Promise.all([...]) and await new Promise(r => setTimeout(r, ms)): promises.ts.
  // setTimeout(...), setInterval(...), clearTimeout(...), timer.unref(): timers.ts.
  // Date.now(), d.toISOString(), d.setDate(...): dates.ts. Number.isNaN(x): numbers.ts. re.test(s): regex.ts.
  const promise = emitPromiseCall(e, ctx) ?? emitPromiseHandle(e, ctx) ?? emitTimerCall(e, ctx) ?? emitDateCall(e, ctx) ?? emitNumberFormatCall(e, ctx) ?? emitRadix(e, ctx) ?? emitTextOrder(e, ctx) ?? emitNumberTest(e, ctx) ?? emitRegexCall(e, ctx) ?? emitDotenvConfig(e, ctx) ?? emitBigIntCall(e, ctx) ?? emitNumberParse(e, ctx) ?? emitFromEntries(e, ctx, expected) ?? emitJsonText(e, ctx) ?? emitObjectCall(e, ctx);
  if (promise) return promise;
  const target = boundCall(c, ctx, e.args.length);
  if (target?.sig?.foreignC && !ctx.unsafeBlock)
    fail("calling a C function requires an explicit unsafe block", e.pos);
  if (e.awaited && !ctx.inAsync) fail("await requires an async function", e.pos);
  if (c.kind === "Identifier" && c.name === "fetch" && ctx.unbound(c.name)) {
    if (!e.awaited) fail("fetch must be awaited", e.pos);
    const url = e.args[0];
    if (!url || e.args.length !== 1 || e.typeArgs) fail("fetch expects a single URL string", e.pos);
    checkFieldValue(url, STRING, "fetch URL", ctx);
    ctx.features.add("fetch");
    if (catches(e, ctx)) return propagate(`crate::RustTsFetchResponse::try_get(&${wrap(url, ctx, UNARY)}).await`, e, ctx);
    return `crate::RustTsFetchResponse::get(&${wrap(url, ctx, UNARY)}).await`;
  }
  if (!target && c.kind === "MemberExpr" && c.property === "text" && inferType(c.object, ctx).name === RESPONSE.name) {
    if (!e.awaited || e.args.length) fail("use await response.text() without arguments", e.pos);
    return `${wrap(c.object, ctx, ATOM)}.text().await`;
  }
  // const data: Document = await response.json(); → the body decoded by Serde, like JSON.parse.
  if (!target && c.kind === "MemberExpr" && c.property === "json" && inferType(c.object, ctx).name === RESPONSE.name) {
    if (!e.awaited || e.args.length || e.typeArgs) fail("use await response.json() without arguments", e.pos);
    if (!expected || !isKnown(expected))
      fail("response.json() needs an explicit result type", e.pos, "const data: Document = await response.json();");
    requireJsonType(expected, ctx, e.pos, "response.json()");
    ctx.features.add("json");
    if (catches(e, ctx))
      return propagate(`crate::rust_ts_json_parse::<${renderType(expected, ctx.uses)}>(&${wrap(c.object, ctx, ATOM)}.text().await)`, e, ctx);
    return `serde_json::from_str::<${renderType(expected, ctx.uses)}>(&${wrap(c.object, ctx, ATOM)}.text().await).unwrap_or_else(|_| {
    eprintln!("error: invalid JSON");
    std::process::exit(1)
})`;
  }
  if (!target && c.kind === "MemberExpr" && isResponse(inferType(c.object, ctx))) return emitResponseCall(e, c, ctx);
  if (!target && c.kind === "MemberExpr" && isPg(inferType(c.object, ctx))) {
    if (e.awaited && !ctx.inAsync) fail("await requires an async function", e.pos);
    const emitters: PgEmitters = {
      emitExpr: (x, expected) => emitExpr(x, ctx, expected),
      inferType: x => inferType(x, ctx),
      // A pool or client parameter is already a reference.
      receiver: x => {
        const v = x.kind === "Identifier" ? ctx.lookup(x.name) : undefined;
        return v && (v.mode === "ref" || v.mode === "mut") ? v.rustName : "&" + wrap(x, ctx, UNARY);
      },
    };
    return emitPgCall(e, c, inferType(c.object, ctx), ctx, emitters);
  }
  if (!target && c.kind === "MemberExpr" && isWs(inferType(c.object, ctx))) {
    wsCallSig(c.property, c.pos);
    return emitWsCall(e, c, {
      emitExpr: (x, expected) => emitExpr(x, ctx, expected),
      inferType: x => inferType(x, ctx),
      receiver: x => wrap(x, ctx, ATOM),
      text: x => x.kind === "Literal" && x.litKind === "string" ? rustStringLiteral(String(x.value)) : "&" + wrap(x, ctx, UNARY),
      unary: x => wrap(x, ctx, UNARY),
    });
  }
  if (c.kind === "Identifier" && c.name === "waitForSignal" && ctx.unbound(c.name)) return emitSignalWait(e, ctx);
  const asyncCall = target?.sig?.async || (!target && storedCallSig(e, ctx)?.async) || (c.kind === "MemberExpr" && c.property === "next" &&
    exchangeSig(c, inferType(c.object, ctx))?.async);
  if (e.awaited && !asyncCall && !callsMethod(e, ctx, x => inferType(x, ctx).name)) fail("await requires an async function call", e.pos);
  if (asyncCall && !e.awaited) fail("async calls must be awaited", e.pos);
  if (c.kind === "MemberExpr" && bufferStatic(c, ctx)) return emitBuffer(e, c, ctx);
  if (c.kind === "MemberExpr" && c.object.kind === "Identifier" && c.object.name === "JSON" &&
      ctx.unbound("JSON") && c.property === "parse") {
    const text = e.args[0];
    if (!text || e.args.length !== 1) fail("JSON.parse expects one string", e.pos);
    if (!expected || !isKnown(expected)) fail("JSON.parse needs an explicit result type", e.pos, "const data: Document = JSON.parse(text);");
    checkFieldValue(text, STRING, "JSON.parse", ctx);
    requireJsonType(expected, ctx, e.pos);
    ctx.features.add("json");
    if (catches(e, ctx)) return propagate(`crate::rust_ts_json_parse::<${renderType(expected, ctx.uses)}>(&${wrap(text, ctx, UNARY)})`, e, ctx);
    return `serde_json::from_str::<${renderType(expected, ctx.uses)}>(&${wrap(text, ctx, UNARY)}).unwrap_or_else(|_| {
    eprintln!("error: invalid JSON");
    std::process::exit(1)
})`;
  }
  if (target) {
    if (!target.sig) fail(`\`${target.symbol.name}\` is a variable, not a function`, c.pos);
    if (e.typeArgs && !target.sig.typeParams) fail("function " + target.symbol.name + " is not generic", c.pos);
    const instance = instantiate(target.sig, target.sig.typeParams, e, ctx, inferType, true, expected);
    e.binding = { ...target.symbol, result: renderType(instance.sig.ret),
      params: instance.sig.params.map(p => ({ type: renderType(p.ty), mode: p.mode ?? (isCopy(p.ty) ? "copy" : "owned") })) };
    const label = c.kind === "Identifier" ? `\`${c.name}\`` : target.path;
    if (target.symbol.kind === "import" && target.symbol.source === "node:fs/promises") {
      const [path, encoding] = e.args;
      if (!path || e.args.length > 2 || (encoding && (encoding.kind !== "Literal" ||
          (encoding.value !== "utf8" && encoding.value !== "utf-8"))))
        fail('readFile expects a path and optional literal encoding "utf8" or "utf-8"', e.pos);
      checkFieldValue(path, STRING, "readFile path", ctx);
      ctx.features.add("fs");
      const input = emitArgs([path], { ...target.sig, params: target.sig.params.slice(0, 1) }, label, e.pos, ctx);
      if (catches(e, ctx)) {
        const text = encoding ? ".map(|bytes| String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))" : "";
        return propagate(`crate::rust_ts_read_file(${input}).await${text}`, e, ctx);
      }
      return `match ::tokio::fs::read(${input}).await {
    Ok(bytes) => ${encoding ? "String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())" : "bytes"},
    Err(_) => { eprintln!("error: cannot read file"); std::process::exit(1) }
}`;
    }
    if (target.symbol.kind === "import" && target.symbol.source === "node:path") {
      const name = target.symbol.name;
      ctx.uses.add(pathHelper(name, target.path.replace(/^self::/, "")));
      for (const arg of e.args) checkFieldValue(arg, STRING, "node:path." + name, ctx);
      const args = emitArgs(e.args, instance.sig, label, e.pos, ctx);
      return target.path + "(" + (variadicPath(name) ? "&[" + args + "]" : args) + ")";
    }
    // A free @blanket call and a method call dispatch through the same trait.
    const blanket = c.kind === "Identifier" && target.symbol.kind === "function" && ctx.localFunctions.get(c.name)?.blanket;
    const path = blanket && c.kind === "Identifier"
      ? blanketPath(ctx.localFunctions.get(c.name)!, instance.args, ctx)
      : target.path + turbofish(instance.args, ctx);
    const declared = target.sig;
    return orderArguments(e, undefined, instance.sig, ctx, values => {
      const call = `${path}(${emitArgs(values, instance.sig, label, e.pos, ctx)})` +
        (e.awaited ? ".await" : "");
      if (target.symbol.kind !== "local") return callResult(call, e, declared, ctx);
      const local = c.kind === "Identifier" ? ctx.lookup(c.name) : undefined;
      const callback = boxedShape(local?.ty) ?? heldFunction(local?.decl);
      return callback ? callResult(call, e, callback, ctx) : call;
    });
  }

  if (c.kind === "Identifier") {
    if (ctx.unbound(c.name)) {
      const raw = emitRaw(e, c.name, ctx);
      if (raw !== undefined) return raw;
    }
    if ((c.name === "sizeOf" || c.name === "alignOf") && ctx.unbound(c.name)) {
      if (e.typeArgs?.length !== 1 || e.args.length || e.awaited) fail("expected " + c.name + "<T>()", e.pos);
      const arg = e.typeArgs[0]!;
      const slot = arg.kind === "TypeRef" && arg.name === "MaybeUninit" && ctx.unbound(arg.name);
      if (slot && arg.args.length !== 1) fail("expected MaybeUninit<T>", e.pos);
      const t = resolveType(slot ? arg.args[0]! : arg, ctx.types);
      if (t.trait || t.name === "Fn" || t.impl) fail("a layout query requires a concrete sized type", e.pos);
      const name = renderType(t, ctx.uses);
      const op = c.name === "sizeOf" ? "size_of" : "align_of";
      return `std::mem::${op}::<${slot ? "std::mem::MaybeUninit<" + name + ">" : name}>()`;
    }
    const factory = socketFactory(c.name);
    if (factory && ctx.unbound(c.name)) return emitSocketOp(e, c.name, factory, ctx);
    if (c.name === "atomicFence" && ctx.unbound(c.name)) return emitFence(e, ctx);
    if (c.name === "allocationCount" && ctx.unbound(c.name)) {
      if (e.typeArgs || e.args.length) fail("expected allocationCount()", e.pos);
      if (!ctx.countingAllocator) fail('allocationCount requires @globalAllocator("counting")', e.pos);
      return "rust_ts_heap::calls()";
    }
    if (c.name === "leakStatic" && ctx.unbound(c.name)) {
      const sig = leakSig(e, ctx);
      const item = sig.params[0]!.ty;
      const a = e.args[0]!;
      checkFieldValue(a, item, "leakStatic", ctx);
      const name = renderType(item, ctx.uses);
      return `Box::leak(Box::<${name}>::new(${emitOwned(a, ctx, item)})) as &'static ${name}`;
    }
    if (c.name === "openReadOnly" && ctx.unbound(c.name)) return emitOpenFile(e, ctx);
    if (c.name === "runProcess" && ctx.unbound(c.name)) return emitProcess(e, ctx);
    if (c.name === "withCapacity" && ctx.unbound(c.name)) {
      const element = capacityElement(e, ctx);
      const size = e.args[0]!;
      const t = inferType(size, ctx);
      if (!isInt(t)) fail("withCapacity requires an integer capacity", size.pos);
      if (size.kind === "UnaryExpr" && size.op === "-" && size.operand.kind === "Literal" && Number(size.operand.value) > 0)
        fail("withCapacity requires a non-negative capacity", size.pos);
      const value = emitExpr(size, ctx);
      // A cast to usize would wrap negative values and truncate wide integers.
      const capacity = size.kind === "Literal" || t.name === "usize" ? value
        : `<usize as std::convert::TryFrom<_>>::try_from(${value}).expect("invalid array capacity")`;
      return `Vec::<${renderType(element, ctx.uses)}>::with_capacity(${capacity})`;
    }
    if (isSpawn(e, ctx)) return emitSpawn(e, ctx);
    if (isChannelCall(e, ctx)) return emitChannel(e, ctx);
    if (ctx.types.has(c.name)) fail(`\`${c.name}\` is a type`, c.pos, `to create an instance: new ${c.name}(...)`);
    if (ctx.namespaces.has(c.name)) fail(c.name + " is a namespace, not a function", c.pos);
    if (c.name === "test")
      fail("test must be declared at the top level", c.pos);
    if (c.name === "assert") {
      const [condition, message] = e.args;
      if (!condition || e.args.length > 2 || e.typeArgs)
        fail("assert expects a condition and an optional message", c.pos);
      if (inferType(condition, ctx).name !== "bool") fail("assert requires a boolean condition", condition.pos);
      if (message && !isString(inferType(message, ctx))) fail("assert message must be a string", message.pos);
      const detail = message ? ', "{}", ' + emitExpr(message, ctx) : "";
      return `assert!(${emitExpr(condition, ctx)}${detail})`;
    }
    if (c.name === "parseInt" || c.name === "tryInto")
      return emitIntegerConversion(e, c.name, ctx);
    if (URI_FUNCTIONS.has(c.name)) return emitUriCall(e, ctx);
    if (c.name === "String") {
      const [value] = e.args;
      if (!value || e.args.length !== 1) return fail("String(x) converts one value", e.pos, "for several values, use a template: `${a} ${b}`");
      // String(n) is `${n}`, with the text of JavaScript.
      if (inferType(value, ctx).name !== ERROR.name)
        return emitExpr({ kind: "TemplateExpr", head: "", spans: [{ expr: value, text: "" }], pos: e.pos }, ctx, expected);
      return `${wrap(value, ctx, ATOM)}.to_string()`;
    }
    if (e.typeArgs) fail("function " + c.name + " is not generic", c.pos);
    if (c.name === "Some" || c.name === "Ok" || c.name === "Err") return emitConstructor(c.name, e, ctx, expected);
    if (c.name === "None") fail("`None` is not called", c.pos, "just write `None`");
    fail(`unknown function \`${c.name}\``, c.pos, "declare it in the file: function f(...) { ... }");
  }

  const stored = emitStoredCall(e, ctx, sig => emitArgs(e.args, sig, "this function", e.pos, ctx));
  if (stored) return callResult(stored, e, shapeOf(storedCallee(e, ctx)) ?? { params: [], ret: UNKNOWN }, ctx);
  if (c.kind !== "MemberExpr") return fail("this call is not supported", e.pos);

  // console.log(a, b) → println!("{} {}", a, b)
  if (c.object.kind === "Identifier" && c.object.name === "console" && !ctx.lookup("console")) {
    const mac = CONSOLE[c.property];
    if (!mac) fail(`\`console.${c.property}\` is not supported`, c.pos, "use console.log or console.error");
    if (e.args.length === 0) return `${mac}()`;
    for (const a of e.args) if (inferType(a, ctx).name === ERROR.name)
      fail("Node.js prints a caught error with its stack trace", a.pos, "print its text: console.error(String(e)) or (e as Error).message");
    const parts: Part[] = [];
    e.args.forEach((a, i) => {
      if (i > 0) parts.push({ text: " " });
      if (inferType(a, ctx).name === DATE.name) parts.push({ expr: a, printed: true });
      else {
        // An argument on its own is shown; inside a text, it is converted.
        const pieces = concatParts(a, ctx);
        const [only] = pieces;
        if (a.kind === "Literal" && a.litKind === "bigint") pieces.push({ text: "n" });
        if (pieces.length === 1 && only && "expr" in only && only.expr === a) only.printed = true;
        parts.push(...pieces);
      }
    });
    return orderFormat(parts, ctx, ordered => `${mac}(${buildFormat(ordered, ctx)})`);
  }

  const math = mathFunction(e, ctx);
  if (math) return emitMath(e, math, ctx, expected);

  const from = arrayFrom(e, ctx);
  if (from) return emitArrayFrom(from, e.pos, ctx);

  // Type.staticMethod(...)
  if (c.object.kind === "Identifier" && !ctx.lookup(c.object.name) && ctx.types.has(c.object.name)) {
    if (ctx.typeOnly.has(c.object.name)) fail(c.object.name + " was imported as a type only", c.pos);
    const info = ctx.types.get(c.object.name);
    checkAccess(ctx, c.object.name, c.property, c.pos);
    const m = info?.methods.get(c.property);
    if (!info || !m) return fail(`\`${c.object.name}\` has no method \`${c.property}\``, c.pos);
    if (m.receiver !== "none") fail(`\`${c.property}\` is not a static method`, c.pos, `call it on an instance: obj.${c.property}()`);
    const instance = instantiate(m, m.typeParams, e, ctx, inferType, true, expected);
    const args = emitArgs(e.args, instance.sig, `\`${info.name}.${c.property}\``, e.pos, ctx);
    return callResult(awaitMethod(`${info.name}::${rustName(c.property)}${turbofish(instance.args, ctx)}(${args})`, e, m, info, c.property), e, m, ctx);
  }

  const filledArray = emitFilledArray(e, ctx, expected);
  if (filledArray) return filledArray;
  checkChaining(c, ctx);
  const objTy = c.object.kind === "ThisExpr" ? (ctx.currentClass ? ty(ctx.currentClass.name) : UNKNOWN) : inferType(c.object, ctx);
  if (objTy.name === "RustTsArena" || objTy.name === "$StaticRef") return emitArenaMethod(e, c, objTy, ctx);
  if (objTy.name === "$Volatile") return emitVolatileCall(e, c, objTy, ctx);
  if (objTy.name === "wide::f32x4") return emitVectorMethod(e, c, ctx);
  const net = socketMethod(objTy, c.property, e.pos);
  if (net) return emitSocketOp(e, c.property, net, ctx);
  const fileCode = emitFileMethod(e, objTy, ctx);
  if (fileCode) return fileCode;
  if (objTy.name === "std::ffi::CString") {
    if (!ctx.unsafeBlock || c.object.kind !== "Identifier" || c.property !== "asPtr" || e.args.length || e.awaited)
      fail("use namedCString.asPtr() in an explicit unsafe block", e.pos);
    return emitExpr(c.object, ctx) + ".as_ptr().cast::<i8>()";
  }
  if (objTy.name === "$Ptr" || objTy.name === "$MutPtr") return emitPointer(e, objTy, ctx);
  if (objTy.name === "$slot") {
    if (c.object.kind !== "Identifier") fail("expected a local MaybeUninit", e.pos);
    const name = ctx.lookup(c.object.name)!.rustName;
    if (c.property === "assumeInit") return name;
    const inner = objTy.args[0]!;
    checkFieldValue(e.args[0]!, inner, "MaybeUninit.write", ctx);
    return name + " = " + emitOwned(e.args[0]!, ctx, inner);
  }
  if (objTy === DATA_VIEW) return emitDataViewCall(e, c, ctx);
  if (objTy.typedBytes && ["push", "pop", "shift", "unshift", "splice"].includes(c.property))
    fail("Uint8Array has a fixed length", c.pos);
  const integer = emitIntegerMethod(e, c, objTy, ctx);
  if (integer) return integer;
  if (c.object.kind === "ThisExpr" && ctx.ctorLocals) fail("calling a method in the constructor is not supported", c.pos);
  const consumes = ["Option", "Result"].includes(objTy.name) && consumingMethods.has(c.property) || wrapperConsumes(objTy, c.property);
  // Iterator chains, and array chains fused into one iterator (lazyChains.ts).
  const exchange = emitExchange(e, c, objTy, ctx);
  if (exchange) return exchange;
  if (c.property === "next" && objTy.name === "RustTsGenerator" && fallibleGenerator(objTy, ctx)) {
    if (e.args.length) fail("next() takes no arguments", e.pos);
    return generatorStep(wrap(c.object, ctx, ATOM) + ".next()", e, objTy, ctx);
  }
  const lazyCall = emitLazyCall(e, c, objTy, ctx, expected);
  if (lazyCall !== undefined) return lazyCall;
  const source = c.object;
  const fused = source.kind === "CallExpr" && pureStage(e, ctx) && pureStage(source, ctx);
  if (["map", "forEach", "some", "every"].includes(c.property)) lendFilter(source, ctx);
  const slice = objTy.name === "Vec" && source.kind === "CallExpr" && source.callee.kind === "MemberExpr" &&
    ["slice", "subarray"].includes(source.callee.property) && source.callee.object.kind === "Identifier" &&
    inferType(source.callee.object, ctx).name === "Vec" && !mutators.has(c.property) ? source.callee.object : undefined;
  const recv = fused && source.kind === "CallExpr" ? emitCall(source, ctx, undefined, true)
    : slice && source.kind === "CallExpr" ? emitSlice(source, emitExpr(slice, ctx), innerOf(objTy), ctx, true)
    : !consumes && c.object.kind === "MemberExpr" && isRecursiveLink(c.object, ctx)
    ? emitMember(c.object, ctx, true) : consumes ? emitOwned(c.object, ctx) : wrap(c.object, ctx, ATOM);
  const stats = emitStatsCall(objTy, c, recv);
  if (stats) return stats;
  if (objTy.name === HASH.name) return emitHash(e, c.property, recv, ctx);
  if (objTy.typedBytes && c.property === "toString")
    return recv + '.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",")';
  if (isBytes(objTy) && c.property === "toString") return emitBufferString(e, recv);
  if (objTy.name === "f64" && c.property === "toString" && !e.args.length) return doubleToString(c.object, ctx);
  if (objTy.name === "Mutex") return emitMutexCall(e, c, recv, objTy, ctx);
  if (isSyncType(objTy)) return emitSyncCall(e, c, recv, objTy, ctx);
  if (isSharedType(objTy)) return emitSharedCall(e, c, recv, objTy, ctx);
  if (objTy.name === "JoinHandle") {
    if (c.property !== "join") fail(`a thread handle has no method \`${c.property}\``, c.pos, "available method: join");
    return emitJoin(e, c, ctx);
  }
  if (objTy.name === "Vec" && c.property === "concat") return emitConcat(e, c, objTy, ctx);
  const view = objTy.name === "Vec" ? emitSubarrayCall(e, c, recv, innerOf(objTy), ctx) : undefined;
  if (view) return view;
  if (objTy.name === "Vec" && e.restSlice) return emitRestSlice(e, recv, innerOf(objTy), ctx);
  if (objTy.name === "Vec" && ["map", "filter", "includes", "join", "some", "every", "find", "findIndex", "forEach", "sort", "slice", "reduce", "findLast", "findLastIndex", "reduceRight"].includes(c.property))
    return emitArrayMethod(e, c, recv, innerOf(objTy), ctx, expected, fused, iterator, !!slice || !!varOf(c.object, ctx)?.sliceView);

  if (isString(objTy)) {
    if (["split", "chars", "slice", "charAt"].includes(c.property))
      return emitStringOperation(e, c.property, recv, ctx);
    const mapped = Object.hasOwn(STRING_METHODS, c.property) ? STRING_METHODS[c.property] : undefined;
    if (mapped && e.args.length === 0) return mapped(recv);
    const placed = emitTextSearch(e, c, ctx); // s.startsWith(t, 2), s.charCodeAt(0) (textSearch.ts)
    if (placed) return placed;
    // s.startsWith("Bearer ") → s.starts_with("Bearer ")
    if (Object.hasOwn(STRING_TESTS, c.property)) {
      const [text] = e.args;
      if (e.args.length !== 1 || !text || !isString(inferType(text, ctx)))
        fail(`${c.property} expects one string`, e.pos);
      const arg = text.kind === "Literal" ? rustStringLiteral(String(text.value)) : asStr(text, wrap(text, ctx, UNARY), ctx);
      return `${recv}.${STRING_TESTS[c.property]}(${arg})`;
    }
  }

  const held = heldCall(e, c, objTy, ctx, call => emitCall(call, ctx, expected));
  if (held) return held;
  if (objTy.name === "Option" || objTy.name === "Result") return emitWrapperMethod(e, c, objTy, recv, ctx, expected);
  if (c.property === "try") {
    fail("`.try()` applies to an `Option` or `Result` value", c.pos, isKnown(objTy) ? `here the value has type \`${renderType(objTy)}\`` : undefined);
  }

  const info = ctx.types.get(objTy.name);
  if (info) {
    if (!c.delegated) checkAccess(ctx, objTy.name, c.property, c.pos);
    const m = methodSig(objTy, c.property, ctx);
    if (m) linkBounds(info.methods.get(c.property)!, info.typeParams, objTy.args, ctx);
    // `impl<T: Clone> Shape<T> for Two<T>`: a method of the trait needs the bounds of all of them.
    if (m && info.typeParams && !info.parameter) for (const name of info.traits) {
      const trait = ctx.types.get(name);
      if (trait?.methods.has(c.property)) for (const other of trait.methods.keys()) {
        const sig = info.methods.get(other);
        if (sig) linkBounds(sig, info.typeParams, objTy.args, ctx);
      }
    }
    if (!m) {
      const known = [...info.methods.keys()].join(", ") || "(none)";
      fail(`\`${info.name}\` has no method \`${c.property}\``, c.pos, `methods of ${info.name}: ${known}`);
    }
    if (m.receiver === "none") fail(`\`${c.property}\` is static`, c.pos, `call it on the type: ${info.name}.${c.property}()`);
    const root = rootVar(c.object, ctx);
    // `const it = new Countdown(3)`: next() of an iterator is not a change of the constant.
    if (m.receiver === "mut" && root && !root.mutable && !isIteratorNext(info, c.property)) {
      fail(`\`${m.setter ? `${m.setter} = ...` : `${c.property}()`}\` modifies \`${root.name}\`, which is a constant`, c.pos, `declare it with \`let ${root.name}\` instead of \`const\``);
    }
    const declaration = info.methods.get(c.property)!;
    const instance = instantiate(m, m.typeParams, e, ctx, inferType, true, expected, declaration);
    return orderArguments(e, c.object, instance.sig, ctx, values => {
      const args = emitArgs(values, instance.sig, `\`${c.property}\``, e.pos, ctx);
      const call = callResult(awaitMethod(`${recv}.${rustName(c.property)}${turbofish(instance.args, ctx)}(${args})`, e, declaration, info, c.property), e, declaration, ctx);
      return lentCallCode(e, call, declaration.lends, instance.sig.ret, ctx, t => requireBound(t, "Clone", ctx));
    });
  }

  refuseResize(c.property, objTy, c.pos);
  const root = rootVar(c.object, ctx);
  if (mutators.has(c.property) && root && !root.mutable)
    fail("cannot modify a constant: " + root.name, c.pos, "declare it with let");

  if (isCollection(objTy)) return emitCollectionLoop(e, c, recv, objTy, ctx) ?? emitCollectionCall(e, c, recv, objTy, ctx, ctx.discarded === e);

  const member = emitArrayMember(e, c, recv, objTy, ctx);
  if (member !== undefined) return member;

  // Method of a standard type: name converted to snake_case (toString → to_string).
  if (objTy.name === "Vec" && c.property === "push") return emitPush(e, recv, objTy, ctx);
  return `${recv}.${rustName(c.property)}(${e.args.map((a) => emitOwned(a, ctx)).join(", ")})`;
}

function capacityElement(e: CallExpr, ctx: Ctx): Ty {
  if (e.typeArgs?.length !== 1 || e.args.length !== 1 || e.awaited)
    fail("expected withCapacity<T>(capacity)", e.pos);
  return resolveType(e.typeArgs[0]!, ctx.types);
}

function integerTarget(e: CallExpr, name: string, ctx: Ctx): Ty {
  if (!e.typeArgs && name === "parseInt") return I32;
  if (e.typeArgs?.length !== 1) fail(name + " expects one integer type argument", e.pos);
  const t = resolveType(e.typeArgs[0]!, ctx.types);
  if (!isInt(t)) fail(name + " requires an integer target", e.pos);
  return t;
}

function emitIntegerConversion(e: CallExpr, name: string, ctx: Ctx): string {
  const target = integerTarget(e, name, ctx).name;
  const [arg, radix] = e.args;
  if (!arg || e.args.length > (name === "parseInt" ? 2 : 1)) fail("wrong number of arguments for " + name, e.pos);
  const source = inferType(arg, ctx);
  if (name === "tryInto") {
    if (!isInt(source)) fail("tryInto expects an integer", arg.pos);
    return `<${source.name} as std::convert::TryInto<${target}>>::try_into(${emitExpr(arg, ctx)}).map_err(|err| err.to_string())`;
  }
  if (!isString(source)) fail("parseInt expects a string", arg.pos);
  if (radix && !isInt(inferType(radix, ctx))) fail("the radix must be an integer", radix.pos);
  const text = wrap(arg, ctx, ATOM);
  if (!radix) return `${text}.trim().parse::<${target}>().map_err(|err| err.to_string())`;
  return `{
    let (text, radix) = (&${text}, ${wrap(radix, ctx, UNARY)} as i128);
    if (2..=36).contains(&radix) {
        ${target}::from_str_radix(text.trim(), radix as u32).map_err(|err| err.to_string())
    } else {
        Err(String::from("radix must be between 2 and 36"))
    }
}`;
}

export function emitStringOperation(e: CallExpr, method: string, recv: string, ctx: Ctx, view = false): string {
  const [a, b] = e.args;
  if (e.args.length > (method === "chars" ? 0 : method === "charAt" ? 1 : 2))
    fail("wrong number of arguments for " + method, e.pos);
  const index = (arg: Expr) => {
    if (!isInt(inferType(arg, ctx))) fail(method + " expects integer indices", arg.pos);
    return wrap(arg, ctx, UNARY) + " as i128";
  };
  if (method === "chars") return `${recv}.chars().map(|c| c.to_string()).collect::<Vec<String>>()`;
  if (method === "split") {
    if (!a || !isString(inferType(a, ctx))) fail("split expects a string separator", e.pos);
    const constant = splitConstant(recv, e.args);
    if (constant) return constant;
    const limit = b ? index(b) + " as u32 as usize" : "usize::MAX";
    return `{
    let (text, sep, limit) = (&${recv}, &${wrap(a, ctx, UNARY)}, ${limit});
    if sep.is_empty() {
        text.encode_utf16().take(limit).map(|u| String::from_utf16_lossy(&[u])).collect::<Vec<String>>()
    } else {
        text.split(&sep[..]).take(limit).map(String::from).collect::<Vec<String>>()
    }
}`;
  }
  // String indices in TypeScript count UTF-16 units. Rust strings cannot
  // represent a lone surrogate, so replace a split pair with U+FFFD.
  if (method === "charAt") return `{
    let (text, i) = (&${recv}, ${a ? index(a) : "0i128"});
    <usize as std::convert::TryFrom<i128>>::try_from(i).ok().and_then(|n| text.encode_utf16().nth(n)).map(|u| String::from_utf16_lossy(&[u])).unwrap_or_default()
}`;
  if (view) return textView(recv, a ? index(a) : "0i128", b ? index(b) : "i128::MAX");
  return `{
    let (text, start, end) = (&${recv}, ${a ? index(a) : "0i128"}, ${b ? index(b) : "i128::MAX"});
    let len = text.encode_utf16().count() as i128;
    let bound = |i: i128| if i < 0 { (len + i).max(0) as usize } else { i.min(len) as usize };
    let from = bound(start);
    let units = text.encode_utf16().skip(from).take(bound(end).saturating_sub(from)).collect::<Vec<_>>();
    String::from_utf16_lossy(&units)
}`;
}

// ---------- array callbacks ----------

export function closureSig(t: Ty): FnSig | undefined {
  if (t.name !== "Fn") return;
  if (t.asyncFn) return { async: true, ret: t.args.at(-1)!, params: t.args.slice(0, -1).map((ty, i) =>
    ({ name: "arg" + i, ty, mode: "owned" })) };
  return { ret: t.args.at(-1)!, params: t.args.slice(0, -1).map((ty, i) =>
    ({ name: "arg" + i, ty, mode: isCopy(ty) && !ty.lentArg ? undefined : "ref", ...(ty.lentArg && { genericRef: true }), ...(ty.closed && { exact: true }) })) };
}

/** `apply(check)`: the function given returns its errors. */
function givenFails(a: Expr, ctx: Ctx): boolean {
  const made = madeBy(a, ctx);
  if (made) return ctx.errors.results.has(made);
  const t = a.kind === "Identifier" || a.kind === "MemberExpr" || a.kind === "IndexExpr" ? inferType(a, ctx) : undefined;
  if (t?.name === "Fn" && t.stored) return storedFails(t);
  if (a.kind !== "Identifier") return false;
  const local = ctx.lookup(a.name);
  if (local) return heldFails(local.decl, ctx.errors);
  const sig = ctx.fns.get(a.name);
  return !!sig && fallible(sig, ctx);
}

/** `declared`: the callback type of a generic function, before its type parameters are known. `fails`: it returns its errors. `alone`: kept in a variable, nothing gives its type. */
export function emitClosure(arrow: ArrowExpr, ctx: Ctx, expected?: Ty, declared?: Ty, futureCaptures?: string[], fails = false, alone = false): string {
  if (arrow.async && !futureCaptures) fail("async callbacks are not supported yet", arrow.pos, "use an async function stored in a typed field or list");
  const sig = expected && closureSig(expected);
  const types = sig ? sig.params.map(p => p.ty) : arrow.params.map(p =>
    p.type ? resolveType(p.type, ctx.types) : fail("annotate the closure parameter " + p.name, p.pos));
  const result = sig?.ret ?? callbackType(arrow, types, ctx, true);
  const views: string[] = [], boxes: string[] = [];
  const params = types.map((t, i) => {
    const p = arrow.params[i];
    const name = p && usesName(arrow.body, p.name) ? rustName(p.name) : "_";
    if (futureCaptures) return name + ": " + renderType(t, ctx.uses);
    const generic = declared?.args[i];
    if (generic && isCopy(t) && !isCopy(generic)) return (name === "_" ? name : "&" + name) + ": &" + renderType(t);
    if (generic && isString(t) && !isString(generic)) {
      if (name !== "_") views.push(`let ${name} = ${name}.as_str();`);
      return name + ": &String";
    }
    // (item: T) => ... where T is an interface: the callback receives the box, and reads its value.
    if (isBoxed(t) && (t.lentArg || (generic && !generic.trait))) {
      if (p && keepsBox(arrow, p.name, t, ctx)) boxes.push(p.name);
      else if (name !== "_") views.push(`let ${name} = ${name}.as_ref();`);
      return name + ": &" + renderType(t, ctx.uses);
    }
    return name + ": " + (isCopy(t) ? renderType(t) : isString(t) ? "&str" : lentValue(t, ctx.uses));
  });
  const body = returningErrors(fails, ctx, () => callbackScope(arrow, types, ctx, () => {
    if (futureCaptures) arrow.params.forEach(p => { ctx.lookup(p.name)!.mode = undefined; });
    declareBoxes(boxes, ctx);
    if (arrow.body.kind === "Block") return "{\n" + indent(ctx.emitArmBlock!(arrow.body, result, fails, { label: false }).join("\n")) + "\n}";
    const value = arrow.body.kind === "AssignExpr" ? emitAssign(arrow.body, ctx) : emitOwned(arrow.body, ctx, result);
    return !fails ? value : result.name === "()" ? `{\n${indent(value)};\n    Ok(())\n}` : `Ok(${value})`;
  }));
  if (futureCaptures) {
    const future = `Box::pin(async move { ${body} })`;
    return `|${params.join(", ")}| {\n${indent([...futureCaptures, future].join("\n"))}\n}`;
  }
  if (fails && alone) {
    // const g = (n: int): int => check(n);  →  |n: i32| -> Result<i32, crate::RustTsError> { Ok(check(n)?) }
    const block = views.length || !/^\{\n/.test(body) ? `{\n${indent([...views, body].join("\n"))}\n}` : body;
    return `|${params.join(", ")}| -> Result<${renderType(result, ctx.uses)}, crate::RustTsError> ${block}`;
  }
  if (views.length) return `|${params.join(", ")}| {\n${indent([...views, body].join("\n"))}\n}`;
  return "|" + params.join(", ") + "| " + body;
}

/** The body of a closure that returns its errors: the loops and the function around it are not its own. */
function returningErrors<T>(fails: boolean, ctx: Ctx, body: () => T): T {
  if (!fails) return body();
  const loops = ctx.loops.splice(0), mode = ctx.resultMode;
  ctx.resultMode = true;
  try {
    return body();
  } finally {
    ctx.resultMode = mode;
    ctx.loops.push(...loops);
  }
}

export function callbackScope<T>(arrow: ArrowExpr, types: Ty[], ctx: Ctx, fn: () => T): T {
  if (arrow.params.length > types.length) fail("too many callback parameters (check the value and index)", arrow.pos);
  ctx.pushScope();
  try {
    arrow.params.forEach((p, i) => {
      const t = types[i]!;
      if (p.type && renderType(resolveType(p.type, ctx.types)) !== renderType(t))
        fail("mismatched parameter type, expected type: " + renderType(t), p.pos);
      ctx.declare(p.name, { rustName: rustName(p.name), ty: t, mutable: false, mode: isCopy(t) ? undefined : "ref" });
    });
    return fn();
  } finally {
    ctx.popScope();
  }
}

export function callbackType(arrow: ArrowExpr, types: Ty[], ctx: Ctx, allowVoid = false): Ty {
  return callbackScope(arrow, types, ctx, () => {
    let value: Expr;
    if (arrow.body.kind === "Block") {
      // Several returns, or none at the end (callbackReturns.ts).
      if (returnsEarly(arrow.body) && !(allowVoid && !returnsValue(arrow.body))) return returnedType(arrow, arrow.body, ctx);
      const tail = arrow.body.body.at(-1);
      if (allowVoid && (tail?.kind !== "ReturnStmt" || !tail.value)) return UNIT;
      if (tail?.kind !== "ReturnStmt" || !tail.value)
        fail("the arrow function must end with return followed by a value", arrow.pos);
      for (const s of arrow.body.body) {
        if (s.kind !== "LetDecl") continue;
        const t = s.type ? resolveType(s.type, ctx.types) : s.init ? inferType(s.init, ctx) : UNKNOWN;
        // `({ customer }) => customer.name`: the bindings of the destructured parameter (destructuring.ts).
        if (s.pattern) for (const [b, bt] of patternTypes(s.pattern, t, ctx)) ctx.declare(b.name, { rustName: rustName(b.name), ty: bt, mutable: s.mutable });
        else ctx.declare(s.name, { rustName: rustName(s.name), ty: t, mutable: s.mutable });
      }
      value = tail.value;
    } else value = arrow.body;
    const inferred = inferType(value, ctx);
    if (!allowVoid && inferred.name === "()") fail("the arrow function must produce a value", arrow.pos);
    if (!arrow.returnType) return inferred;
    const declared = resolveType(arrow.returnType, ctx.types);
    if (fullyKnown(inferred) && renderType(declared) !== renderType(inferred) &&
        !(value.kind === "Literal" && isFloat(declared) && isInt(inferred)))
      fail("mismatched return type in the arrow function", arrow.pos);
    return declared;
  });
}

function emitArrayMethod(e: CallExpr, c: MemberExpr, recv: string, item: Ty, ctx: Ctx, expected: Ty | undefined,
  fused: boolean, iterator: boolean, sliced: boolean): string {
  const arg = e.args[0];
  const method = c.property;
  if (!isKnown(item)) fail("the array needs an element type", c.pos);
  if (method === "slice") return emitSlice(e, recv, item, ctx, false, c.object);
  const standard = ctx.types.get(item.name)?.standard;
  if (method === "sort" && !arg) {
    const order = standard?.order ? "sort()" : defaultSort(item, ctx);
    if (!order) return fail("sort needs a function here", c.pos, "xs.sort((a, b) => a.rank - b.rank); without one, only texts, numbers, booleans and classes with compareTo are sorted");
    return emitSort(e, c, recv, order, ctx);
  }
  if (e.args.length > (["includes", "reduce", "reduceRight"].includes(method) ? 2 : 1) || (!arg && method !== "join"))
    fail("wrong number of arguments for " + method, c.pos);
  if (method === "join") {
    if (arg && !isString(inferType(arg, ctx))) fail("the join separator must be a string", arg.pos);
    const sep = !arg ? '","' : arg.kind === "Literal" ? rustStringLiteral(String(arg.value)) : "&" + wrap(arg, ctx, UNARY);
    if (isString(item)) return `${recv}.join(${sep})`;
    if (!isDisplay(item) && !standard?.display) fail("join requires printable elements", c.pos);
    if (item.enum) markDisplayed(item, ctx);
    // Format directly into one buffer instead of allocating a String per element.
    return `{
    use std::fmt::Write as _;
    let (values, sep) = (&${recv}, ${sep});
    let mut text = String::new();
    for (i, value) in values.iter().enumerate() {
        if i != 0 { text.push_str(sep); }
        write!(text, "{}", ${item.name === "f64" && !ctx.plainDoubles ? "crate::rust_ts_double_text(*value)" : "value"}).unwrap();
    }
    text
}`;
  }
  if (method === "includes" && arg) {
    const t = inferType(arg, ctx);
    if (renderType(t) !== renderType(item) && !(arg.kind === "Literal" && isInt(t) && isNumeric(item)))
      fail("value incompatible with the array elements", arg.pos);
    if (!isDisplay(item) && !standard?.equality) fail("includes requires primitive elements or a class with equality", c.pos);
    const offset = e.args[1];
    if (offset || isFloat(item)) {
      if (offset && !isInt(inferType(offset, ctx))) fail("the start index must be an integer", offset.pos);
      const start = offset ? wrap(offset, ctx, UNARY) + " as i64" : "0i64";
      const needle = isString(item) && arg.kind === "Literal" ? rustStringLiteral(String(arg.value))
        : isString(item) && arg.kind === "Identifier" && ctx.lookup(arg.name)?.mode === "ref"
          ? emitExpr(arg, ctx) : "&" + wrap(arg, ctx, UNARY, item);
      const test = isFloat(item)
        ? `v == key || (${item.name}::is_nan(*v) && ${item.name}::is_nan(*key))` : "v == key";
      return `{
    let (values, key, start) = (&${recv}, ${needle}, ${start});
    let from = if start < 0 { values.len().saturating_sub(start.unsigned_abs() as usize) } else { start as usize };
    values.iter().skip(from).any(|v| ${test})
}`;
    }
    if (isString(item) && arg.kind === "Literal")
      return `${recv}.iter().any(|s| s == ${rustStringLiteral(String(arg.value))})`;
    if (isString(item) && arg.kind === "Identifier" && ctx.lookup(arg.name)?.mode === "ref") {
      const name = ctx.freshName("__item");
      return `${recv}.iter().any(|${name}| ${name} == ${emitExpr(arg, ctx)})`;
    }
    return `${recv}.contains(&${wrap(arg, ctx, UNARY, item)})`;
  }
  const arrow = arrayArrow(arg!, method, ctx);
  if (method === "map" || method === "filter") return emitArrayCallback(e, arrow, c, recv, item, ctx, expected, fused, iterator, sliced);
  return emitIterator(e, c, arrow, recv, item, ctx);
}

// Adapt a named callback to the same argument binding rules as inline arrows.
export function arrayArrow(arg: Expr, method: string, ctx: Ctx): ArrowExpr {
  if (arg.kind === "ArrowExpr") return arg;
  const sig = closureSig(inferType(arg, ctx));
  if (!sig || arg.kind !== "Identifier") return fail(method + " expects a callback", arg.pos);
  const pos = arg.pos;
  const params = sig.params.map((_, i) => ({ name: ctx.freshName("__arg" + i), type: undefined, pos }));
  const args: Expr[] = params.map(p => ({ kind: "Identifier", name: p.name, pos }));
  const body: Expr = { kind: "CallExpr", callee: arg, args, pos };
  // xs.map(check): the errors of check go where those of the callback go.
  const site = ctx.errors.byNode.get(arg);
  if (site) ctx.errors.byNode.set(body, site);
  return { kind: "ArrowExpr", pos, params, body };
}

export function emitSlice(e: CallExpr, recv: string, item: Ty, ctx: Ctx, borrow: boolean | "mut" = false, source?: Expr): string {
  if (e.args.length > 2) fail("slice expects at most two indices", e.pos);
  const local = source && varOf(source, ctx);
  const move = source && local?.ty.name === "Vec" && local.rustName === recv &&
    (!local.mode || local.mode === "owned") && !ctx.reused.has(source);
  if (move && !e.args.length) return recv;
  if (!borrow && !move) refuseFunctionCopy(item, e.pos, ctx);
  if (!borrow && !move && containsTrait(item)) fail("slice cannot copy trait objects", e.pos);
  if (!borrow && !move) requireBound(item, "Clone", ctx);
  const bounds = e.args.map(a => {
    if (!isInt(inferType(a, ctx))) fail("slice indices must be integers", a.pos);
    return wrap(a, ctx, UNARY) + " as i64";
  });
  if (borrow === "mut") return mutableSlice(recv, bounds);
  // Evaluate the receiver and both bounds once, before introducing local names.
  return `{
    let (${move ? "mut " : ""}values, start, end) = (${move ? "" : "&"}${recv}, ${bounds[0] ?? "0i64"}, ${bounds[1] ?? "i64::MAX"});
    let bound = |i: i64| if i < 0 { values.len().saturating_sub(i.unsigned_abs() as usize) } else { values.len().min(i as usize) };
    let from = bound(start);
    ${move ? `values.truncate(bound(end).max(from));
    std::mem::drop(values.drain(..from));
    values` : `${borrow ? "&" : ""}values[from..bound(end).max(from)]${borrow ? "" : ".to_vec()"}`}
}`;
}

function emitSort(e: CallExpr, c: MemberExpr, recv: string, operation: string, ctx: Ctx): string {
  const root = rootVar(c.object, ctx);
  if (root && !root.mutable) fail("cannot sort a constant: " + root.name, c.pos, "declare it with let");
  if (ctx.discarded === e) return `${recv}.${operation}`;
  if (c.object.kind === "Identifier")
    return `{ ${recv}.${operation}; ${emitOwned(c.object, ctx)} }`;
  requireBound(inferType(c.object, ctx), "Clone", ctx);
  if (c.object.kind === "MemberExpr")
    return `{ ${recv}.${operation}; ${recv}.clone() }`;
  const temp = ctx.freshName("__sorted");
  return `{ let mut ${temp} = ${recv}; ${temp}.${operation}; ${temp} }`;
}

function emitIterator(e: CallExpr, c: MemberExpr, arrow: ArrowExpr, recv: string, item: Ty, ctx: Ctx): string {
  // findLast, findLastIndex and reduceRight read the array from its end.
  const last = ["findLast", "findLastIndex", "reduceRight"].includes(c.property);
  const method = last ? c.property.replace(/Last|Right/, "") : c.property;
  const reduce = method === "reduce", sort = method === "sort", each = method === "forEach";
  const seed = e.args[1];
  const acc = reduce ? accumulatorType(e, item, ctx) : item;
  const types = reduce ? [acc, item, I32] : sort ? [item, item] : [item, I32];
  const output = each ? UNIT : callbackType(arrow, types, ctx);
  if (sort) {
    if (!isNumeric(output)) fail("sort requires a numeric comparator", arrow.pos);
  } else if (reduce) {
    if (!isKnown(acc) || renderType(output) !== renderType(acc)) fail("reduce must return the accumulator type", arrow.pos);
  } else if (!each && output.name !== "bool") fail(method + " requires a boolean predicate", arrow.pos);

  const names = arrow.params.map(p => usesName(arrow.body, p.name) ? rustName(p.name) : "_");
  const index = !sort && names[reduce ? 2 : 1];
  const indexed = index && index !== "_";
  const lines: string[] = [];
  applyComments(lines, arrow.comments);
  if (indexed) lines.push(`let ${index} = ${index} as i32;`);
  const boxes = arrow.params.filter(p => keepsBox(arrow, p.name, item, ctx)).map(p => rustName(p.name));
  const element = (n: string) => {
    if (n === "_") return n;
    if (isString(item) || (isBoxed(item) && !boxes.includes(n))) lines.push(`let ${n} = ${n}.${item.trait ? "as_ref" : "as_str"}();`);
    return isCopy(item) ? "&" + n : n;
  };
  const total = reduce ? accumulatorParam(arrow, names[0] ?? "_", acc, ctx) : "_";
  const x = element(names[reduce ? 1 : 0] ?? "_");
  const pair = indexed ? `(${index}, ${x})` : x;
  const pattern = sort ? x + ", " + element(names[1] ?? "_")
    : reduce ? total + ", " + pair : method === "find" ? "&" + pair : pair;
  let directOrder = false;
  callbackScope(arrow, types, ctx, () => {
    declareBoxes(arrow.params.map(p => p.name).filter(n => boxes.includes(rustName(n))), ctx);
    if (reduce) ownAccumulator(arrow, ctx);
    const body = arrow.body;
    // Only the sign of the final difference matters. Subtracting two valid
    // integers can overflow even when both operands have the same type.
    if (sort && isInt(output)) {
      const stmt = body.kind === "Block" && body.body.length === 1 ? body.body[0] : undefined;
      const value = stmt?.kind === "ReturnStmt" ? stmt.value : body;
      if (value?.kind === "BinaryExpr" && value.op === "-" &&
          [value.left, value.right].every(v => inferType(v, ctx).name === output.name)) {
        applyComments(lines, stmt?.comments);
        const left = wrap(value.left, ctx, ATOM);
        const right = wrap(value.right, ctx, ATOM);
        // Give literal receivers a concrete type before Rust resolves cmp.
        lines.push(value.left.kind === "Identifier" ? `${left}.cmp(&${right})`
          : `${renderType(output)}::cmp(&${left}, &${right})`);
        applyComments(lines, stmt?.after);
        if (body.kind === "Block") applyComments(lines, body.endComments);
        directOrder = true;
        return;
      }
    }
    if (body.kind === "Block") lines.push(...ctx.emitArmBlock!(body, output, false, { label: sort || throwsOut(arrow, ctx) }));
    else if (each) lines.push((body.kind === "AssignExpr" ? emitAssign(body, ctx) : emitExpr(body, ctx)) + ";");
    else lines.push(emitOwned(body, ctx, output));
  });
  applyComments(lines, arrow.after);
  const block = "{\n" + indent(lines.join("\n")) + "\n}";
  const callback = `|${pattern}| ${block}`;
  if (sort) {
    if (directOrder) {
      const cmp = lines.length === 1 ? `|${pattern}| ${lines[0]}` : callback;
      return emitSort(e, c, recv, `sort_by(${cmp})`, ctx);
    }
    const zero = isFloat(output) ? "0.0" : "0";
    const cmp = `|${pattern}| (${block}).partial_cmp(&${zero}).unwrap_or(std::cmp::Ordering::Equal)`;
    return emitSort(e, c, recv, `sort_by(${cmp})`, ctx);
  }
  if (throwsOut(arrow, ctx)) {
    const counted = !!indexed || method === "findIndex";
    const loop = { method, recv, steps: ".iter()" + (counted ? ".enumerate()" : "") + (last ? ".rev()" : ""), item, lines, simple: arrow.body.kind !== "Block" && !arrow.after,
      name: names[reduce ? 1 : 0] ?? "_", ...(indexed && { index }) };
    if (reduce) {
      const name = names[0] ?? "_";
      if (seed) return emitCallbackLoop(e, { ...loop, acc: { name: total, start: typedStart(emitOwned(seed, ctx, acc), name, block, acc) } }, ctx);
      const values = ctx.freshName("__values");
      requireBound(item, "Clone", ctx);
      const first = `${values}.${last ? "last" : "first"}().expect("reduce of empty array without initial value")`;
      return emitCallbackLoop(e, { ...loop, recv: values, steps: loop.steps + ".skip(1)",
        acc: { name: total, start: isCopy(item) ? "*" + first : first + ".clone()", setup: `let ${values} = &${recv};` } }, ctx);
    }
    const lent = ctx.borrowedFind === e;
    if (method === "find" && !lent) {
      refuseFunctionCopy(item, c.pos, ctx);
      if (containsTrait(item)) fail("find cannot copy trait objects", c.pos);
      requireBound(item, "Clone", ctx);
    }
    return emitCallbackLoop(e, { ...loop, lent }, ctx);
  }
  const steps = ".iter()" + (indexed ? ".enumerate()" : "") + (last ? ".rev()" : "");
  const iter = recv + steps;
  if (reduce) {
    if (seed) return `${iter}.fold(${typedStart(emitOwned(seed, ctx, acc), names[0] ?? "_", block, acc)}, ${callback})`;
    const values = ctx.freshName("__values");
    requireBound(item, "Clone", ctx);
    const first = values + `.${last ? "last" : "first"}()` + '.expect("reduce of empty array without initial value")' + (isCopy(item) ? "" : ".clone()");
    return `{ let ${values} = &${recv}; ${values}${steps}.skip(1).fold(${isCopy(item) ? "*" : ""}${first}, ${callback}) }`;
  }
  if (method === "find") {
    const found = `${iter}.find(${callback})` + (indexed ? ".map(|(_, v)| v)" : "");
    if (ctx.borrowedFind === e) return found;
    refuseFunctionCopy(item, c.pos, ctx);
    if (containsTrait(item)) fail("find cannot copy trait objects", c.pos);
    requireBound(item, "Clone", ctx);
    return found + (isCopy(item) ? ".copied()" : ".cloned()");
  }
  if (method === "findIndex" && last) return `${recv}.iter()${indexed ? ".enumerate()" : ""}.rposition(${callback}).map_or(-1, |i| i as i32)`;
  if (method === "findIndex") return `${iter}.position(${callback}).map_or(-1, |i| i as i32)`;
  return `${iter}.${each ? "for_each" : method === "some" ? "any" : "all"}(${callback})`;
}

function emitArrayCallback(e: CallExpr, arg: ArrowExpr, c: MemberExpr, recv: string, item: Ty, ctx: Ctx, expected: Ty | undefined,
  fused: boolean, iterator: boolean, sliced: boolean): string {
  const filter = c.property === "filter";
  const result = callbackType(arg, [item, I32], ctx, arg.async); // Promise.all(items.map(async x => { await save(x); }))
  if (filter && result.name !== "bool") fail("filter requires a boolean predicate", arg.pos);
  const output = filter ? BOOL : expected?.name === "Vec" ? innerOf(expected) : result;
  const [first, second] = arg.params;
  const x = first && usesName(arg.body, first.name) ? rustName(first.name) : "_";
  const i = second && usesName(arg.body, second.name) ? rustName(second.name) : undefined;
  const lines: string[] = [];
  applyComments(lines, arg.comments);
  if (i) lines.push(`let ${i} = ${i} as i32;`);
  const copy = isCopy(item);
  const box = !!first && keepsBox(arg, first.name, item, ctx);
  if (x !== "_" && !box && (isBoxed(item) || isString(item)))
    lines.push(`let ${x} = ${x}.${item.trait ? "as_ref" : "as_str"}();`);
  const fails = joinedFails(arg, ctx); // Promise.all(...) in a try: the future gives its errors
  const body = returningErrors(fails, ctx, () => callbackScope(arg, [item, I32], ctx, () => {
    if (box) declareBoxes([first!.name], ctx);
    if (arg.body.kind === "Block") return ctx.emitArmBlock!(arg.body, output, fails, { label: !arg.async && throwsOut(arg, ctx) }).join("\n");
    return emitOwned(arg.body, ctx, output);
  }));
  lines.push(fails && arg.body.kind !== "Block" ? `Ok(${body})` : body);
  applyComments(lines, arg.after);
  const block = lines.length === 1 && !arg.after && arg.body.kind !== "Block" ? body : "{\n" + indent(lines.join("\n")) + "\n}";
  // Promise.all(items.map(async (item) => ...)): each item gives a future (promises.ts).
  const code = !arg.async ? block : fails && lines.length === 1 && !arg.after && arg.body.kind !== "Block" ? failingFuture(arg.body, body) : lines.length === 1 && !arg.after && arg.body.kind !== "Block" && isWholeCall(arg.body, body)
    ? future(body) : "async move " + (block.startsWith("{\n") ? block : "{ " + block + " }");
  // At the last use of an owned vector, filter can move retained values.
  const source = c.object;
  const mode = source.kind === "Identifier" ? ctx.lookup(source.name)?.mode : undefined;
  const move = filter && !copy && !sliced && (source.kind === "ArrayExpr" || source.kind === "CallExpr" ||
    (source.kind === "Identifier" && mode !== "ref" && mode !== "mut" && !ctx.reused.has(source)));
  if (!arg.async && throwsOut(arg, ctx)) {
    const lent = ctx.lentFilters.has(c);
    if (filter && !move) {
      if (!lent) refuseFunctionCopy(item, c.pos, ctx);
      if (containsTrait(item)) fail("filter cannot copy trait objects", c.pos);
      requireBound(item, "Clone", ctx);
    }
    return emitCallbackLoop(e, { method: c.property, recv, steps: (move ? ".into_iter()" : ".iter()") + (i ? ".enumerate()" : ""), item,
      name: x, index: i, lines, simple: arg.body.kind !== "Block" && !arg.after, moved: move, lent: lent && !move, output }, ctx);
  }
  const value = copy && !fused ? "&" + x : move && i && x !== "_" ? "ref " + x : x;
  const pattern = (filter && (!move || i) ? "&" : "") + (i ? `(${i}, ${value})` : value);
  let chain = recv + (fused ? "" : move ? ".into_iter()" : ".iter()") + (i ? ".enumerate()" : "");
  chain += `.${c.property}(|${pattern}| ${code})`;
  if (filter) {
    if (!move && ctx.lentFilters.has(c)) return chain + (i ? ".map(|(_, value)| value)" : "") + ".collect::<Vec<_>>()";
    if (!move) refuseFunctionCopy(item, c.pos, ctx);
    if (!move && containsTrait(item)) fail("filter cannot copy trait objects", c.pos);
    if (!move) requireBound(item, "Clone", ctx);
    if (i) chain += ".map(|(_, value)| value)";
    if (!move && !fused) chain += copy ? ".copied()" : ".cloned()";
  }
  return iterator ? chain : chain + ".collect::<Vec<_>>()";
}

// ---------- assignments (statements) ----------

export const emitAssign = (e: AssignExpr, ctx: Ctx): string => assignIndicesFirst(e, ctx, () => appendBeforeWrite(e, ctx, assign => emitAssignment(assign, ctx)));

function emitAssignment(e: AssignExpr, ctx: Ctx): string {
  const alias = emitAliasAssign(e, ctx);
  if (alias) return alias;
  const env = emitStaticWrite(e, ctx) ?? emitEnvWrite(e, ctx) ?? emitExitCode(e, ctx) ?? emitRecordWrite(e, ctx);
  if (env) return env;
  const next = outerTarget(e, ctx, (value, expected) => emitOwned(value, ctx, expected));
  if (next) return next;
  const t = e.target;
  if (t.kind === "Identifier") {
    const v = ctx.lookup(t.name);
    if (!v) fail(`unknown variable \`${t.name}\``, t.pos, `declare it: let ${t.name} = ...;`);
    if (!v.mutable) fail(`cannot modify \`${t.name}\`: it is a constant`, t.pos, `declare it with \`let ${t.name}\``);
  } else if (t.kind === "IndexExpr" || t.kind === "MemberExpr") {
    const root = rootVar(t, ctx);
    if (root && !root.mutable) fail(`cannot modify a field of \`${root.name}\`: it is a constant`, t.pos, `declare it with \`let ${root.name}\``);
  }
  const length = emitLength(e, ctx);
  if (length) return length;
  if (t.kind === "Identifier" && e.op === "=" && varOf(t, ctx) !== ctx.lookup(t.name)) {
    const outer = ctx.lookup(t.name)!;
    return outer.rustName + " = " + emitOwned(e.value, ctx, outer.ty);
  }
  const targetTy = inferType(t, ctx);
  if (e.postfix && !isNumeric(targetTy) && !isBigInt(targetTy)) fail("++ and -- require a numeric value", e.pos);
  const narrowed = t.kind === "MemberExpr" ? narrowedField(t, ctx) : undefined;
  const deref = (t.kind === "Identifier" && ctx.lookup(t.name)?.mode === "mut") || narrowed?.mode === "mut";
  const link = t.kind === "MemberExpr" && isRecursiveLink(t, ctx);
  if (link) {
    const root = rootVar(t, ctx);
    // Reading a scalar such as node.value does not transfer node itself.
    const checkChild = (part: Expr): void => {
      if (part.kind === "Identifier" && part.name === root?.name)
        fail("cyclic recursive link", part.pos, "a node cannot own itself");
      if (part.kind === "ObjectExpr") part.fields.forEach(f => checkChild(f.value));
      if (part.kind === "CallExpr" && part.callee.kind === "Identifier" && part.callee.name === "Some")
        part.args.forEach(checkChild);
    };
    if (root) checkChild(e.value);
  }
  const target = (deref && e.op === "=" ? "*" : "") + (link ? emitMember(t, ctx, true) : emitExpr(t, ctx));
  if (t.kind === "IndexExpr" && e.op === "=" && inferType(t.object, ctx).typedBytes)
    return target + " = " + binaryValue(e.value, "u8", ctx);
  const big = emitBigIntAssign(e, target, targetTy, ctx);
  if (big) return big;
  const op = e.op.slice(0, -1);
  if (shifts.has(op) || ["&", "|", "^"].includes(op)) {
    if (!isInt(targetTy) || !isInt(inferType(e.value, ctx))) fail(e.op + " requires integer operands", e.pos);
    if (shifts.has(op)) {
      const distance = emitExpr(e.value, ctx);
      if (t.kind === "Identifier") return target + " = " + shiftCode(target, targetTy, op, distance);
      const slot = ctx.freshName("shift_target");
      return `{ let ${slot} = &mut ${target}; *${slot} = ${shiftCode("(*" + slot + ")", targetTy, op, distance)}; }`;
    }
    checkFieldValue(e.value, targetTy, e.op, ctx);
  }
  const variantField = t.kind === "MemberExpr" ? narrowedFieldInfo(t, ctx) : undefined;
  if (variantField && t.kind === "MemberExpr" && e.op === "=") return target + " = " + emitFieldValue(e.value, variantField, t.property, ctx);
  if (t.kind === "MemberExpr" && e.op === "=") {
    const receiver = inferType(t.object, ctx);
    const owner = ctx.types.get(receiver.name);
    const field = owner?.fields.get(t.property);
    if (owner && !owner.isClass && field) {
      const dest = owner.typeParams ? { ...field, ty: fieldType(receiver, t.property, ctx) } : field;
      return target + " = " + emitFieldValue(e.value, dest, owner.name + "." + t.property, ctx);
    }
  }

  // s += "x"  →  s.push_str("x")
  if (e.op === "+=" && isString(targetTy)) {
    const v = e.value;
    if (v.kind === "Literal" && v.litKind === "string") return `${target}.push_str(${rustStringLiteral(String(v.value))})`;
    // `text += n`: a number is written as in a template string.
    if (!isStringy(v, ctx) && !isStringConcat(v, ctx)) {
      const template: Expr = { kind: "TemplateExpr", head: "", spans: [{ expr: v, text: "" }], pos: v.pos };
      const text = `format!(${buildFormat(concatParts(template, ctx), ctx)})`;
      return appendFormat(t, target, v, text, ctx) ?? `${target}.push_str(&${text})`;
    }
    const code = v.kind === "TemplateExpr" ? `format!(${buildFormat(concatParts(v, ctx), ctx)})`
      : isStringy(v, ctx) && v.kind !== "BinaryExpr" ? wrap(v, ctx, ATOM) : emitExpr(v, ctx, STRING);
    return appendFormat(t, target, v, code, ctx) ?? `${target}.push_str(&${code})`;
  }
  if (e.op !== "=") refuseNumberMix(e.value, targetTy, ctx, e.op, t);
  const slot = t.kind === "Identifier" && ctx.lookup(t.name)?.generatorSlot;
  if (slot && e.op === "=") return slot + " = Some(" + emitOwned(e.value, ctx, targetTy) + ")";
  return `${target} ${e.op} ${emitOwned(e.value, ctx, isKnown(targetTy) ? targetTy : undefined)}`;
}

function rootVar(e: Expr, ctx: Ctx): { name: string; mutable: boolean } | undefined {
  let cur = e;
  while (cur.kind === "MemberExpr" || cur.kind === "IndexExpr") {
    if (cur.kind === "MemberExpr" && processArgv(cur, ctx)) return { name: "process.argv", mutable: false };
    cur = cur.object;
  }
  if (cur.kind !== "Identifier") return undefined;
  const v = ctx.lookup(cur.name);
  // A `const` pg client: its queries need the connection, not a new value.
  return v ? { name: cur.name, mutable: v.mutable || !!v.using || v.ty.name === PG_CLIENT.name } : undefined;
}

// ---------- Option / Result ----------

const innerOf = (t: Ty, i = 0): Ty => t.args[i] ?? UNKNOWN;

/** Supported Option/Result methods (TS names → Rust), with their return type. */
const WRAPPER_METHODS: Record<string, { ret: (t: Ty) => Ty; only?: "Option" | "Result" }> = {
  try: { ret: (t) => innerOf(t) },
  unwrap: { ret: (t) => innerOf(t) },
  unwrapOr: { ret: (t) => innerOf(t) },
  expect: { ret: (t) => innerOf(t) },
  isSome: { ret: () => BOOL, only: "Option" },
  isNone: { ret: () => BOOL, only: "Option" },
  isOk: { ret: () => BOOL, only: "Result" },
  isErr: { ret: () => BOOL, only: "Result" },
};

/** `Some(x)`, `Ok(x)`, `Err(e)`: the expected type guides the value (`Ok("a")` → `Ok(String::from("a"))`). */
function emitConstructor(name: "Some" | "Ok" | "Err", e: CallExpr, ctx: Ctx, expected?: Ty): string {
  const arg = e.args[0];
  if (!arg || e.args.length > 1) fail(`\`${name}\` takes exactly one value`, e.pos, `${name}(value)`);
  const family = name === "Some" ? "Option" : "Result";
  if (expected && isKnown(expected) && expected.name !== family) {
    fail(`\`${name}(...)\` is a \`${family}\`, but a \`${renderType(expected)}\` is expected here`, e.pos,
      `change the expected type to ${family === "Option" ? "Option<T>" : "Result<T, E>"}`);
  }
  const inner = expected?.name === family ? innerOf(expected, name === "Err" ? 1 : 0) : undefined;
  return `${name}(${emitOwned(arg, ctx, inner && isKnown(inner) ? inner : undefined)})`;
}

function emitWrapperMethod(e: CallExpr, c: MemberExpr, t: Ty, recv: string, ctx: Ctx, expected?: Ty): string {
  const combinator = emitWrapperExtra(e, c, t, recv, ctx, expected);
  if (combinator !== undefined) return combinator;
  const m = WRAPPER_METHODS[c.property];
  const known = [...Object.keys(WRAPPER_METHODS).filter((k) => !WRAPPER_METHODS[k]?.only || WRAPPER_METHODS[k]?.only === t.name), ...wrapperMethodNames(t)];
  if (!m) fail(`\`${t.name}\` has no method \`${c.property}\` in rust-ts`, c.pos, `available methods: ${known.join(", ")}, or match(...)`);
  if (m.only && m.only !== t.name) fail(`\`${c.property}\` only exists on \`${m.only}\`, not on \`${t.name}\``, c.pos, `available methods: ${known.join(", ")}`);
  const arity = c.property === "unwrapOr" || c.property === "expect" ? 1 : 0;
  if (t.name === "Result" && t.args[1] && ["unwrap", "expect"].includes(c.property))
    requireBound(t.args[1], "std::fmt::Debug", ctx);
  if (e.args.length !== arity) fail(`\`${c.property}\` expects ${arity} argument(s), ${e.args.length} given`, e.pos);
  const arg = e.args[0];

  switch (c.property) {
    case "try":
      checkTry(t, c.pos, ctx);
      return `${recv}?`;
    case "unwrapOr":
      return `${recv}.unwrap_or(${arg ? emitOwned(arg, ctx, innerOf(t)) : ""})`;
    case "expect":
      if (arg?.kind === "Literal" && arg.litKind === "string") return `${recv}.expect(${rustStringLiteral(String(arg.value))})`;
      return `${recv}.expect(&${arg ? wrap(arg, ctx, ATOM) : ""})`;
    default:
      return `${recv}.${rustName(c.property)}()`;
  }
}

/** `x.try()` → `x?`: the enclosing function must return the same kind of value. */
function checkTry(t: Ty, pos: number, ctx: Ctx): void {
  const ret = ctx.currentRet ?? UNIT;
  const fn = ctx.currentFn || "this function";
  const alt = "use match(...) or .unwrapOr(value) to handle the case here";
  if (t.name === "Option" && ret.name !== "Option") {
    fail(`\`.try()\` on an Option requires \`${fn}\` to return an Option`, pos, `${fn} returns \`${renderType(ret)}\`: ${alt}`);
  }
  if (t.name === "Result") {
    if (ret.name !== "Result") fail(`\`.try()\` on a Result requires \`${fn}\` to return a Result`, pos, `${fn} returns \`${renderType(ret)}\`: ${alt}`);
    const errHere = innerOf(t, 1);
    const errFn = innerOf(ret, 1);
    if (isKnown(errHere) && isKnown(errFn) && renderType(errHere) !== renderType(errFn) && !convertsError(errHere, errFn, ctx)) {
      fail(`mismatched error type: \`${renderType(errHere)}\` propagated in a function that returns \`${renderType(errFn)}\` errors`, pos,
        "use the same error type, or convert the error with match(...)");
    }
  }
}

// ---------- match ----------

export function patternBindingType(p: Pattern, subject: Ty): Ty {
  if (p.kind === "WildcardPattern" || p.kind === "ListPattern") return subject;
  if (p.kind === "VariantPattern") {
    const inner = p.variant === "Err" ? innerOf(subject, 1) : innerOf(subject);
    return p.inner ? patternBindingType(p.inner, inner) : inner; // `Ok(Some(n))`: the type of n (matchPatterns.ts)
  }
  return UNKNOWN;
}

function patternBinding(p: Pattern): string | undefined {
  p = patternLeaf(p);
  return p.kind === "LiteralPattern" || p.kind === "ShapePattern" ? undefined : p.binding;
}

/** Runs `fn` with the arm's binding declared in a temporary scope. */
function withArmScope<T>(arm: MatchArm, subjectTy: Ty, ctx: Ctx, fn: () => T): T {
  ctx.pushScope();
  const b = patternBinding(arm.pattern);
  if (arm.pattern.kind === "ShapePattern") for (const { name, info } of shapeBindings(arm.pattern, subjectTy, ctx)) ctx.declare(name, info);
  if (b) ctx.declare(b, { rustName: rustName(b), ty: patternBindingType(arm.pattern, subjectTy), mutable: false,
    ...(arm.pattern.kind === "ListPattern" && isString(subjectTy) && { mode: "ref" as const }) });
  try {
    return fn();
  } finally {
    ctx.popScope();
  }
}

function armValueType(arm: MatchArm, subjectTy: Ty, ctx: Ctx): Ty {
  return withArmScope(arm, subjectTy, ctx, () => {
    if (arm.body.kind !== "Block") return inferType(arm.body, ctx);
    const last = arm.body.body[arm.body.body.length - 1];
    return last?.kind === "ReturnStmt" && last.value ? inferType(last.value, ctx) : UNIT;
  });
}

const fullyKnown = (t: Ty): boolean => isKnown(t) && t.args.every(fullyKnown);

/** Type of the value a match produces: the first arm whose type is fully known. */
function matchResultType(e: MatchExpr, ctx: Ctx): Ty {
  const subjectTy = matchSubjectType(e, ctx);
  const types = e.arms.map((a) => armValueType(a, subjectTy, ctx));
  return types.find(fullyKnown) ?? types.find(isKnown) ?? UNKNOWN;
}

export function usesName(body: Expr | Block, name: string): boolean {
  let used = false;
  forEachExpr(body.kind === "Block" ? body : [{ kind: "ExprStmt", expr: body, pos: 0 }], (x) => {
    if (x.kind === "Identifier" && x.name === name) used = true;
  });
  return used;
}

function patternCode(p: Exclude<Pattern, { kind: "ShapePattern" }>, body: Expr | Block, guard?: Expr, text?: string, ranges?: string[]): string {
  const bound = (b: string | undefined) => (b && (usesName(body, b) || (guard && usesName(guard, b))) ? rustName(b) : "_");
  switch (p.kind) {
    case "ListPattern": {
      const name = bound(p.binding);
      if (p.test === "otherwise") return name;
      const choices = ranges ?? p.values.map(l => l.litKind === "string" ? rustStringLiteral(String(l.value)) : l.raw);
      const code = choices.join(" | ");
      if (name === "_") return code;
      return name + " @ " + (choices.length > 1 ? "(" + code + ")" : code);
    }
    case "WildcardPattern":
      return bound(p.binding);
    case "LiteralPattern":
      return p.literal.litKind === "string" ? text ?? rustStringLiteral(String(p.literal.value)) : String(p.literal.raw);
    case "VariantPattern":
      if (p.inner && p.inner.kind !== "ShapePattern") return `${p.variant}(${patternCode(p.inner, body, guard, text)})`;
      return p.variant === "None" ? "None" : `${p.variant}(${bound(p.binding)})`;
  }
}

function patternLabel(p: Pattern): string {
  if (p.kind === "ShapePattern") return "like";
  if (p.kind === "ListPattern") return p.test;
  if (p.kind === "WildcardPattern") return "_";
  if (p.kind === "LiteralPattern") return p.literal.raw;
  return p.variant;
}

/** Checks that the arms fit the subject's type and cover every case. */
function checkArms(e: MatchExpr, subjectTy: Ty): void {
  if (isStructuredMatch(e)) return checkStructuredArms(e, subjectTy);
  const variants = new Set<string>(e.arms.flatMap((a) => (a.pattern.kind === "VariantPattern" ? [a.pattern.variant] : [])));
  const literals = e.arms.flatMap((a) => (a.pattern.kind === "LiteralPattern" ? [a.pattern.literal] : []));
  const wildcard = e.arms.findIndex((a) => a.pattern.kind === "WildcardPattern");
  const usage = "match(value, { ... })";

  if (wildcard >= 0 && wildcard !== e.arms.length - 1) {
    const arm = e.arms[wildcard + 1];
    fail("the `_` arm must be the last one", arm?.pos ?? e.pos, "arms placed after `_` would never be reached");
  }

  // The subject's type wins when known; otherwise it is deduced from the arms.
  const fromArms = variants.has("Some") || variants.has("None") ? "Option" : variants.has("Ok") || variants.has("Err") ? "Result" : undefined;
  const fromSubject = subjectTy.name === "Option" || subjectTy.name === "Result" ? subjectTy.name : undefined;
  const family = fromArms && fromSubject ? fromSubject : fromArms;
  if (family) {
    const other: string[] = family === "Option" ? ["Ok", "Err"] : ["Some", "None"];
    const bad = e.arms.find((a) => a.pattern.kind === "LiteralPattern" || (a.pattern.kind === "VariantPattern" && other.includes(a.pattern.variant)));
    if (bad) fail(`arm \`${patternLabel(bad.pattern)}\` is impossible in a match on a \`${family}\``, bad.pos);
    if (isKnown(subjectTy) && subjectTy.name !== family) {
      fail(`this match expects a \`${family}\`, but the value has type \`${renderType(subjectTy)}\``, e.subject.pos);
    }
    if (wildcard < 0) {
      const required = family === "Option" ? ["Some", "None"] : ["Ok", "Err"];
      const missing = required.filter((v) => !variants.has(v));
      if (missing.length) {
        const m = missing[0] ?? "";
        fail(`non-exhaustive match: case \`${m}\` is missing`, e.pos, `add \`${m}: ${m === "None" ? "()" : "(x)"} => ...\` or \`_: () => ...\``);
      }
    }
    return;
  }

  // Literal values
  if (isKnown(subjectTy) && (subjectTy.name === "Option" || subjectTy.name === "Result")) {
    const hint = subjectTy.name === "Option" ? "Some: (x) => ..., None: () => ..." : "Ok: (v) => ..., Err: (e) => ...";
    fail(`an \`${subjectTy.name}\` is matched with its cases`, e.pos, hint);
  }
  if (isFloat(subjectTy)) fail("cannot match on a floating-point number", e.subject.pos, "compare with if / else");
  for (const lit of literals) {
    const litTy = lit.litKind === "string" ? "String" : lit.litKind === "boolean" ? "bool" : "number";
    const subjKind = isString(subjectTy) ? "String" : subjectTy.name === "bool" ? "bool" : isNumeric(subjectTy) ? "number" : undefined;
    if (subjKind && subjKind !== litTy) fail(`arm \`${lit.raw}\` does not match type \`${renderType(subjectTy)}\``, lit.pos);
    if (lit.litKind === "number" && /[.eE]/.test(lit.raw)) fail("an arm cannot be a floating-point number", lit.pos);
  }
  const bools = new Set(literals.filter((l) => l.litKind === "boolean").map((l) => l.value));
  if (wildcard < 0 && !(bools.has(true) && bools.has(false))) {
    fail("non-exhaustive match: add a `_` arm for the other values", e.pos, `_: () => ...  (in ${usage})`);
  }
}

const indent = (code: string): string => code.split("\n").map((l) => (l ? "    " + l : l)).join("\n");

/**
 * `match(x, { Some: (v) => a, None: () => { ...; return b; } })` →
 *   match x {
 *       Some(v) => a,
 *       None => {
 *           ...
 *           b
 *       }
 *   }
 * `statement`: the match is used as a statement (its value is ignored).
 */
export function emitMatch(e: MatchExpr, ctx: Ctx, expected: Ty | undefined, statement: boolean): string {
  const subjectTy = matchSubjectType(e, ctx);
  const like = isLikeMatch(e);
  if (like) checkLikeArms(e, subjectTy, ctx);
  const ranges = e.arms[0]?.pattern.kind === "ListPattern" ? checkListArms(e, subjectTy) : undefined;
  if (!ranges && !like) checkArms(e, subjectTy);

  const link = e.subject.kind === "MemberExpr" && isRecursiveLink(e.subject, ctx) ? e.subject : undefined;
  let subject = like ? likeSubject(e, subjectTy, ctx) : link ? emitMember(link, ctx, true) + ".as_deref()"
    : isString(subjectTy) ? wrap(e.subject, ctx, ATOM) : emitOwned(e.subject, ctx);
  if (!like && isString(subjectTy) && e.arms.some(a => a.pattern.kind === "ListPattern" ||
      (a.pattern.kind === "LiteralPattern" && a.pattern.literal.litKind === "string"))) subject = asStr(e.subject, subject, ctx);
  const resultTy = statement ? undefined : expected && isKnown(expected) ? expected : matchResultType(e, ctx);

  let nestedSlices = false;
  const armCode = e.arms.map((arm) =>
    withArmScope(arm, subjectTy, ctx, () => {
      const binding = patternBinding(arm.pattern);
      if (link && binding) ctx.lookup(binding)!.mode = "ref";
      // Inside a variant, Rust stores an owned String. Compare it in a guard.
      const leaf = patternLeaf(arm.pattern);
      const literal = leaf !== arm.pattern && leaf.kind === "LiteralPattern" && leaf.literal.litKind === "string"
        ? rustStringLiteral(String(leaf.literal.value)) : undefined;
      const text = literal ? ctx.freshName("matched_text") : undefined;
      const guard = guardCode(arm, ctx, g => inferType(g, ctx), g => emitExpr(g, ctx));
      const shape = arm.pattern.kind === "ShapePattern" ? shapeCode(arm as MatchArm & { pattern: typeof arm.pattern }, subjectTy, ctx) : undefined;
      if (shape?.nested) nestedSlices = true;
      if (shape && guard) shape.tests.push(shape.tests.length && arm.guard!.kind === "BinaryExpr" && arm.guard!.op === "||" ? `(${guard})` : guard);
      const pat = shape ? shape.code + (shape.tests.length ? " if " + shape.tests.join(" && ") : "") : patternCode(arm.pattern as Exclude<Pattern, { kind: "ShapePattern" }>, arm.body, arm.guard, text, ranges?.get(arm.pattern)) +
        (text ? ` if ${text} == ${literal}${guard ? " && (" + guard + ")" : ""}` : guard ? " if " + guard : "");
      if (arm.body.kind === "Block") {
        const emitBlock = ctx.emitArmBlock;
        if (!emitBlock) throw new Error("emitArmBlock is not initialized");
        const lines = emitBlock(arm.body, resultTy);
        return lines.length ? `${pat} => {\n${indent(lines.join("\n"))}\n}` : `${pat} => {}`;
      }
      if (statement) {
        const t = inferType(arm.body, ctx);
        if (arm.body.kind !== "CallExpr" && arm.body.kind !== "MatchExpr") {
          fail("the value of this arm is not used", arm.body.pos, "use the match value: const x = match(...), or call a function");
        }
        const code = emitExpr(arm.body, ctx);
        return t.name === "()" || !isKnown(t) ? `${pat} => ${code},` : `${pat} => {\n    ${code};\n}`;
      }
      return `${pat} => ${emitOwned(arm.body, ctx, resultTy)},`;
    }),
  );
  const lines: string[] = [];
  e.arms.forEach((arm, i) => {
    applyComments(lines, arm.comments);
    lines.push(...(armCode[i] ?? "").split("\n"));
    applyComments(lines, arm.after);
  });
  // Rust ignores guards for exhaustiveness. checkLikeArms already proved coverage.
  if (nestedSlices && !e.arms.some(a => !a.guard && a.pattern.kind === "ShapePattern" && a.pattern.shape.test === "any"))
    lines.push('#[allow(unreachable_patterns)] _ => unreachable!(),');
  applyComments(lines, e.endComments, { blankLines: false });
  return `match ${subject} {\n${indent(lines.join("\n"))}\n}`;
}
