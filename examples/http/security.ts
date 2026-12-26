// Security headers: helmet() sets the headers of helmet 7 (Content-Security-Policy,
// Strict-Transport-Security, X-Frame-Options...) on every reply, from the routes, the
// middleware, express.static and the error pages, and removes X-Powered-By. The same
// file runs on Node.js (node --import tsx examples/http/security.ts) and compiles to an
// Axum server. Paths are relative to the current directory: start it from the root of
// rust-ts.
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";

// Only the requests that give the key reach the admin routes.
function requireKey(req: Request, res: Response, next: NextFunction): void {
  if (req.get("X-Api-Key") !== "secret") {
    res.status(401).json({ message: "Missing key" });
    return;
  }
  next();
}

const app = express();

// The defaults of helmet, with a policy that also allows blob: images, frames and
// workers, HSTS for a year and no framing at all.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        frameSrc: ["'self'", "blob:"],
        "img-src": ["'self'", "data:", "blob:"],
        workerSrc: ["'self'", "blob:"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, preload: true },
    referrerPolicy: { policy: ["no-referrer", "strict-origin-when-cross-origin"] },
    xFrameOptions: { action: "deny" },
  }),
);
app.use(express.json());
app.use(express.static("examples/http/public"));

app.get("/api/status", (req, res) => {
  res.json({ status: "ok" });
});

// A page meant for the frames of the same site: its header replaces the one of helmet.
app.get("/widget", (req, res) => {
  res.set("X-Frame-Options", "SAMEORIGIN");
  res.send("<p>widget</p>");
});

interface Order {
  product: string;
  quantity: int;
}

app.post("/api/orders", (req, res) => {
  const order: Order = req.body;
  res.status(201).json({ product: order.product, quantity: order.quantity });
});

app.get("/admin", requireKey, (req, res) => {
  res.json({ admin: true });
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
