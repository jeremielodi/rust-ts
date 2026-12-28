// The catch-all route of a single-page application: `app.get("*", handler)` answers the
// GET requests that no route declared before it matches.
//
//   app.get("*", (req, res) => { res.sendFile(resolve("client/dist/index.html")); });
//     → .route("/{*path}", express_route(get(get_all), "GET,HEAD").layer(from_fn(express_decode_path)))
//       .route("/",express_route(get(get_all), "GET,HEAD"))          (when no route has /)
//       .route("/upload", express_route(post(upload).get(get_all), "POST,GET,HEAD"))
//
// Axum picks the most specific path first, so a path whose routes have no GET sends its
// GET requests to the catch-all handler too, as Express does. A GET route declared
// after the catch-all would never run in Express: it is refused (checkCatchAll).

import { fail, type Ctx } from "./context.js";
import type { Route } from "./express.js";
import { imported } from "./stmt.js";

/** The Axum path of the catch-all route. */
export const CATCH_ALL = "/{*path}";

export function isCatchAll(path: string): boolean {
  return path === "*" || path === "/*";
}

/** A route declared after `app.get("*")`: Express never reaches it for GET. */
export function checkCatchAll(method: string, path: string, pos: number, routes: Route[]): void {
  if (isCatchAll(path) && method !== "get")
    fail(`app.${method}("${path}", ...) is not supported yet`, pos, `the catch-all route is app.get("${path}", handler)`);
  const all = routes.find(r => isCatchAll(r.path));
  if (all && method === "get")
    fail(`route GET ${path} is unreachable: ${all.path} is declared before it and matches every path`, pos,
      "declare the catch-all route last");
}

/**
 * Express decodes the path for the catch-all route: a bad escape (/%zz) answers 400,
 * whatever the method (express_decode_path, in expressSend.ts).
 */
export function catchAllLayer(path: string, ctx: Ctx): string {
  if (path === CATCH_ALL) ctx.features.add("staticFiles");
  return path === CATCH_ALL ? `.layer(${imported("from_fn", "axum::middleware::from_fn", ctx)}(express_decode_path))` : "";
}

/** The routes of each Axum path, with the catch-all handler for the GET requests of the others. */
export function withCatchAll(paths: Map<string, Route[]>, routes: Route[]): void {
  const all = paths.get(CATCH_ALL)?.find(r => r.method === "get");
  if (!all) return;
  if (!paths.has("/")) paths.set("/", []);
  const order = (r: Route) => routes.indexOf(r);
  for (const [path, group] of paths) {
    if (path === CATCH_ALL || group.some(r => r.method === "get")) continue;
    group.push(all);
    group.sort((a, b) => order(a) - order(b));
  }
}
