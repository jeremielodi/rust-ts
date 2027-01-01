// The cookies of the request with cookie-parser: req.cookies, and the signed cookies of req.signedCookies.
// Run:     rust-ts run examples/http/sessions.ts
// Node.js: node --import tsx examples/http/sessions.ts
import express, { type Request, type Response, type NextFunction } from "express";
import cookieParser from "cookie-parser";

interface Cart {
  items: string[];
}

// The secret signs the cookies: a browser that changes one is not believed.
const SECRET = process.env.COOKIE_SECRET ?? "only for this example";

const app = express();
app.use(cookieParser(SECRET));

function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.signedCookies.user) {
    res.status(401).json({ error: "sign in first" });
    return;
  }
  next();
}

app.get("/", (req, res) => {
  const theme = req.cookies.theme ?? "light";
  const cart = req.cookies.cart as Cart | undefined;
  res.json({ theme, items: cart?.items.length ?? 0 });
});

// An object in a cookie: cookie-parser reads it again as an object.
app.post("/cart/:item", (req, res) => {
  const cart = (req.cookies.cart as Cart | undefined) ?? { items: [] };
  const items = [...cart.items, req.params.item];
  res.cookie("cart", { items }, { httpOnly: true }).json(items);
});

app.post("/login/:user", (req, res) => {
  res.cookie("user", req.params.user, { signed: true, httpOnly: true, sameSite: "lax", maxAge: 3600000 });
  res.json({ ok: true });
});

app.get("/me", signedIn, (req, res) => {
  const user = req.signedCookies.user ?? "";
  res.json({ user });
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
