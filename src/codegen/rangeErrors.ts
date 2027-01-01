// Errors of bigint operations and of DataView, where a try catches them:
//   try { total / count } catch  →  match crate::rust_ts_try_divide(&total, &count, false) { Ok(value) => value, ... }
//   view.getInt32(at)            →  the bounds are tested first: crate::rust_ts_try_offset(view.len(), at, 4)
// Outside a try, the generated code does not change: the same error ends the program.
import type { Expr } from "../ast.js";
import { bigintLiteralValue } from "./bigInts.js";
import { DATA_VIEW, dataViewSource } from "./binaryData.js";
import type { Ctx } from "./context.js";
import { localeCall } from "./dates.js";
import { inferType } from "./expr.js";
import { numberFormatCall } from "./numberLocales.js";
import { promiseRejects } from "./promiseHandles.js";
import { radixFails } from "./radix.js";
import { textOrderCall } from "./textOrder.js";
import { isBigInt, isFloat, isString } from "./types.js";
import { uriFails } from "./uriText.js";
import { urlFails } from "./urls.js";
import { isTemplateCall } from "./handlebars.js";
import { isCsvRead } from "./csv.js";
import { excelFails } from "./excel.js";
import { puppeteerFails } from "./puppeteer.js";
import { wordFails } from "./word.js";

/** Can this operation throw a RangeError or a SyntaxError in JavaScript? */
export function throwsRangeError(e: Expr, ctx: Ctx): boolean {
  const divides = (op: string, by: Expr): boolean => {
    if (!["/", "%", "**", "<<", ">>"].includes(op) || !isBigInt(inferType(by, ctx))) return false;
    const n = bigintLiteralValue(by);
    return n === undefined || (op === "/" || op === "%" ? n === 0n : n < 0n || n > 100_000n);
  };
  switch (e.kind) {
    case "BinaryExpr": return divides(e.op, e.right);
    case "AssignExpr": return e.op !== "=" && !e.postfix && divides(e.op.slice(0, -1), e.value);
    case "NewExpr": return urlFails(e, ctx) || !!numberFormatCall(e, ctx)?.fails || e.args.length > 1 && !!dataViewSource(e, ctx);
    case "CallExpr": {
      const c = e.callee, arg = e.args[0];
      if (localeCall(e, ctx)?.fails || numberFormatCall(e, ctx)?.fails || radixFails(e, ctx) || isTemplateCall(e, ctx) || isCsvRead(e) || excelFails(e, ctx) || puppeteerFails(e, ctx) || wordFails(e, ctx) || textOrderCall(e, ctx)?.fails || uriFails(e, ctx) || promiseRejects(e, ctx)) return true;
      if (c.kind === "MemberExpr") return inferType(c.object, ctx) === DATA_VIEW;
      if (c.kind !== "Identifier" || c.name !== "BigInt" || !ctx.unbound("BigInt") || !arg) return false;
      const t = inferType(arg, ctx);
      return isFloat(t) || isString(t);
    }
    default: return false;
  }
}

const HELPERS: Record<string, string> = {
  rust_ts_try_offset: `/** The offset of a DataView access, once its bounds are tested. */
pub fn rust_ts_try_offset<T>(length: usize, offset: T, width: usize) -> Result<usize, RustTsError>
where
    usize: std::convert::TryFrom<T>,
{
    match <usize as std::convert::TryFrom<T>>::try_from(offset) {
        Ok(at) if at <= length && width <= length - at => Ok(at),
        _ => Err(RustTsError::new("RangeError", "Offset is outside the bounds of the DataView".to_string())),
    }
}`,
  rust_ts_try_view: `/** new DataView(buffer, offset, size): its start and its end. */
pub fn rust_ts_try_view<T, U>(length: usize, offset: T, size: Option<U>) -> Result<(usize, usize), RustTsError>
where
    T: Copy + std::fmt::Display,
    U: Copy + std::fmt::Display,
    usize: std::convert::TryFrom<T> + std::convert::TryFrom<U>,
{
    let start = match <usize as std::convert::TryFrom<T>>::try_from(offset) {
        Ok(start) if start <= length => start,
        _ => return Err(RustTsError::new("RangeError", format!("Start offset {} is outside the bounds of the buffer", offset))),
    };
    match size {
        None => Ok((start, length)),
        Some(size) => match <usize as std::convert::TryFrom<U>>::try_from(size) {
            Ok(n) if n <= length - start => Ok((start, start + n)),
            _ => Err(RustTsError::new("RangeError", format!("Invalid DataView length {}", size))),
        },
    }
}`,
};

/** rust_ts/views.rs */
export function viewRuntime(rust: string): string | undefined {
  const used = Object.keys(HELPERS).filter(name => new RegExp(`\\b${name}\\b`).test(rust));
  return used.length ? `use super::error::RustTsError;\n\n${used.map(name => HELPERS[name]).join("\n\n")}\n` : undefined;
}
