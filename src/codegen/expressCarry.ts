// The headers that a middleware of app.use sets before it calls next():
//
//   function version(req: Request, res: Response, next: NextFunction) {
//     res.set("X-Api-Version", "2");
//     next();
//   }
//
// Express keeps them on the res object that the next middleware and the handlers reply
// with. The layer of the middleware gives them to the reply that comes back, unless that
// reply sets its own (res.setHeader replaces a header in Express):
//
//   express_carry(res, next.run(request).await)

import type { Expr, FnDecl } from "../ast.js";
import { forEachExpr } from "./context.js";

/** The methods of the response that set a header without replying. */
const SETTERS = new Set(["set", "setHeader", "header", "type", "contentType", "attachment", "location", "cookie", "clearCookie", "append"]);

/** A lowered middleware whose last parameter, its response, gets a header: `res.set(...)`. */
export function setsHeaders(fn: FnDecl): boolean {
  const res = fn.params.at(-1)?.name;
  let found = false;
  forEachExpr(fn.body, e => {
    if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !SETTERS.has(e.callee.property)) return;
    // res.status(200).set(...): the response at the root of the chain.
    let root: Expr = e.callee.object;
    while (root.kind === "CallExpr" && root.callee.kind === "MemberExpr") root = root.callee.object;
    if (root.kind === "Identifier" && root.name === res) found = true;
  });
  return found;
}

/** The runtime of express_carry, when a layer uses it. */
export function carryRuntime(rust: string): string {
  if (!/\bexpress_carry\b/.test(rust)) return "";
  return `

/// The headers that the middleware of a layer set before next(), on the reply of the
/// middleware and handlers after it, unless it set them too (as res.setHeader in Express).
pub fn express_carry(res: ExpressResponse, mut response: axum::response::Response) -> axum::response::Response {
    let headers = response.headers_mut();
    for (name, value) in res.headers {
        let bytes: Vec<u8> = value.chars().map(|c| c as u8).collect();
        if let (Ok(name), Ok(value)) = (axum::http::HeaderName::from_bytes(name.as_bytes()), axum::http::HeaderValue::from_bytes(&bytes)) {
            if !headers.contains_key(&name) {
                headers.insert(name, value);
            }
        }
    }
    response
}`;
}
