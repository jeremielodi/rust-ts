// The Axum layers of `app.use(authenticate)`, `app.use("/api", authenticate, router)` and
// `router.use(authenticate)` (expressMiddleware.ts lowers them). Each runs its middleware
// for the requests under its path, as Express, then hands the request it filled
// (ExpressRequest) to the route handler through the request's extensions:
//
//   async fn authenticate_layer(mut request: Request, next: Next) -> Response {
//       let mut req: ExpressRequest = request.extensions_mut().remove().unwrap_or_default();
//       let mut res = ExpressResponse::new();
//       if !authenticate(&mut req, &mut res) {
//           return res.into_response();
//       }
//       request.extensions_mut().insert(req);
//       next.run(request).await
//   }

import type { Comment, Expr, FnDecl } from "../ast.js";
import { forEachExpr, rustName, type Ctx } from "./context.js";
import { EXPRESS_RES } from "./express.js";
import type { Layer } from "./expressMiddleware.js";
import { requireBound } from "./generics.js";
import { rustStringLiteral } from "./expr.js";
import { Out, emitBody, imported } from "./stmt.js";
import { ty, UNIT } from "./types.js";
import { INCOMING } from "./expressRequest.js";
import { emitRateLimitStatics } from "./expressRateLimit.js";

export function emitLayer(fn: FnDecl, layer: Layer, ctx: Ctx, comments?: Comment[]): string[] {
  const out = new Out();
  const app = ctx.express!;
  emitRateLimitStatics(app, out, ctx);
  out.comments(comments, { doc: true });
  const request = imported("Request", "axum::extract::Request", ctx);
  const next = imported("Next", "axum::middleware::Next", ctx);
  const response = imported("Response", "axum::response::Response", ctx);
  ctx.uses.add("use axum::response::IntoResponse;");
  ctx.currentRet = UNIT;
  ctx.currentFn = fn.name;
  ctx.inAsync = true;
  ctx.pushScope();
  const req = layer.req && rustName(layer.req);
  const res = layer.res && rustName(layer.res);
  out.line(`async fn ${rustName(fn.name)}(${req ? "mut " : ""}request: ${request}, next: ${next}) -> ${response} {`);
  if (layer.path !== "/") {
    out.line(`    if !express_under(request.uri().path(), ${rustStringLiteral(layer.path)}) {`);
    out.line("        return next.run(request).await;");
    out.line("    }");
  }
  if (layer.incoming) {
    out.line(`    let incoming = ExpressIncoming::new(&request, ${rustStringLiteral(layer.path)});`);
    ctx.declare(layer.incoming, { rustName: "incoming", ty: INCOMING, mutable: false });
  }
  if (req) {
    // The extensions of a request hold Clone values; Default makes the empty request.
    const request = ty(app.request!.name);
    requireBound(request, "Clone", ctx);
    out.line(`    let ${mutates(fn, layer.req!, ctx) ? "mut " : ""}${req}: ${request.name} = request.extensions_mut().remove().unwrap_or_default();`);
    ctx.declare(layer.req!, { rustName: req, ty: request, mutable: true });
  }
  if (res) {
    out.line(`    let mut ${res} = ExpressResponse::new();`);
    ctx.declare(layer.res!, { rustName: res, ty: EXPRESS_RES, mutable: true });
  }
  ctx.handlerResponse = res ? `${res}.into_response()` : "ExpressResponse::new().into_response()";
  try {
    emitBody(fn.body, UNIT, fn.name, fn.pos, out, ctx, []);
  } finally {
    ctx.handlerResponse = undefined;
    ctx.inAsync = false;
    ctx.popScope();
  }
  if (req) out.line(`    request.extensions_mut().insert(${req});`);
  // The headers that its middleware set (res.set, the rate limiters), on the reply.
  out.line(layer.carry ? `    express_carry(${res}, next.run(request).await)` : "    next.run(request).await");
  out.line("}");
  return out.lines;
}

/** A middleware of the layer takes the request as `&mut`. */
function mutates(fn: FnDecl, req: string, ctx: Ctx): boolean {
  let found = false;
  forEachExpr(fn.body, e => {
    if (e.kind !== "CallExpr" || e.callee.kind !== "Identifier") return;
    const sig = ctx.fns.get(e.callee.name);
    e.args.forEach((a: Expr, i) => {
      if (a.kind === "Identifier" && a.name === req && sig?.params[i]?.mode === "mut") found = true;
    });
  });
  return found;
}
