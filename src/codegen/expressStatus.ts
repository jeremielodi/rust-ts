// res.sendStatus of Express 4: the status, and its name as a text.
//
//   res.sendStatus(404)          → res.send_status(404)          ("Not Found")
//   return res.sendStatus(code)  → res.send_status(code); return;

import type { CallExpr, Expr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { I32, isInt } from "./types.js";

const HINT = "res.sendStatus(404)";

/** `res.sendStatus(code)`; undefined for the other calls. */
export function emitSendStatus(e: CallExpr, method: string, object: Expr, ctx: Ctx): string | undefined {
  if (method !== "sendStatus") return undefined;
  if (e.typeArgs || e.awaited) fail("res.sendStatus is not awaited", e.pos);
  const [code] = e.args;
  if (!code || e.args.length > 1) return fail("res.sendStatus takes a status", e.pos, HINT);
  if (!isInt(inferType(code, ctx))) fail("a status code is an int", code.pos, HINT);
  const known = code.kind === "Literal" ? Number(code.value) : undefined;
  if (known !== undefined && (known < 100 || known > 999)) fail(`${known} is not a status of HTTP`, code.pos, HINT);
  return `${emitExpr(object, ctx)}.send_status(${emitExpr(code, ctx, I32)})`;
}

export function statusRuntime(rust: string): string {
  return /\.send_status\(/.test(rust) ? RUNTIME : "";
}

const RUNTIME = String.raw`

impl ExpressResponse {
    /// res.sendStatus(code): the name of the status as a text, the number when it has none.
    pub fn send_status(&mut self, code: i32) {
        self.status(code);
        self.set("Content-Type", "text/plain");
        if self.body.is_some() {
            return;
        }
        // The names of the statuses package, which differ from those of the http crate for three codes.
        let name = match code {
            203 => "Non-Authoritative Information",
            // Reset Content: a reply without text.
            205 => return self.end(b""),
            418 => "I'm a Teapot",
            509 => "Bandwidth Limit Exceeded",
            _ => u16::try_from(code).ok().and_then(|code| axum::http::StatusCode::from_u16(code).ok()).and_then(|code| code.canonical_reason()).unwrap_or(""),
        };
        if name.is_empty() {
            self.send(&code.to_string());
        } else {
            self.send(name);
        }
    }
}`;
