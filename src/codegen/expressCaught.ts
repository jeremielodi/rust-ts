// An error that no try catches in a route or a middleware: the request gets the 500 page of
// Express, and the server goes on. The program is the same; the runtime does it:
//
//   express_route(get(handler), "GET,HEAD")  →  a layer that catches the panic of the handler
//   express_serve(app, ...)                  →  the same layer around the middleware of the program, when it has one
//
// The errors that end a program with a message (JSON.parse, fetch, pg) call express_fail, which
// leaves the request, or exits with status 1 when no request is being answered.
// Elsewhere (a timer, the listener of a WebSocket), an error ends the server, as in Node.js.
import type { Features } from "../cargo.js";

/** Inside a request, these exits give the 500 page. */
export function keepServing(rust: string, features: Features): string {
  return features.has("http") ? rust.replace(/(eprintln!\("error: (?:invalid JSON|cannot read file)"\);\s*)std::process::exit\(1\)/g, "$1crate::express_fail()") : rust;
}

const AROUND = "    let app = app.layer(axum::middleware::from_fn(express_caught));\n";

/** The layer around the whole application is only needed for the middleware that the program writes. */
export const caughtLayers = (runtime: string, rust: string): string => /\bnext: (?:axum::middleware::)?Next\b/.test(rust) ? runtime : runtime.replace(AROUND, "");

const LEAVING = new Set(["error", "fetch", "postgres"]);

/** The same for a module of the runtime. */
export const keepServingModule = (name: string, code: string, features: Features): string =>
  features.has("http") && LEAVING.has(name) ? code.replaceAll("std::process::exit(1)", "super::express::express_fail()") : code;

export const caughtRuntime = `
std::thread_local! {
    /// A request is being answered by this thread: its errors do not end the server.
    static EXPRESS_ANSWERING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// An error that no try catches, already reported.
#[allow(dead_code)]
pub fn express_fail() -> ! {
    if EXPRESS_ANSWERING.get() {
        std::panic::resume_unwind(Box::new(()));
    }
    std::process::exit(1)
}

/// The reply of a route or a middleware, or the 500 page when it stops with an error.
pub async fn express_caught(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    let mut reply = std::pin::pin!(next.run(request));
    std::future::poll_fn(move |cx| {
        let outer = EXPRESS_ANSWERING.replace(true);
        let polled = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| std::future::Future::poll(reply.as_mut(), cx)));
        EXPRESS_ANSWERING.set(outer);
        polled.unwrap_or_else(|_| {
            let status = axum::http::StatusCode::INTERNAL_SERVER_ERROR;
            std::task::Poll::Ready(express_error_page(status, "Internal Server Error"))
        })
    })
    .await
}

/// Outside the requests, an error that no try catches ends the server, as in Node.js.
fn express_end_on_error() {
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |error| {
        report(error);
        if !EXPRESS_ANSWERING.get() {
            std::process::exit(1);
        }
    }));
}
`;
