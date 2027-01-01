// The cookies of a browser: res.cookie, res.clearCookie, and the Cookie header of the request.
// Run:     rust-ts run examples/http/cookies.ts
// Node.js: node --import tsx examples/http/cookies.ts
import express from "express";

/** The value of a cookie in the Cookie header: "theme=dark; session=abc". */
function cookieOf(header: string, name: string): string | undefined {
  for (const pair of header.split(";")) {
    const text = pair.trim();
    if (text.startsWith(name + "=")) return decodeURIComponent(text.slice(name.length + 1));
  }
  return undefined;
}

const app = express();

app.get("/", (req, res) => {
  const header = req.headers.cookie ?? "";
  const theme = cookieOf(header, "theme") ?? "light";
  const session = cookieOf(header, "session");
  res.json({ theme, signedIn: session !== undefined });
});

// A choice of the user, kept for 30 days.
app.get("/theme/:name", (req, res) => {
  res.cookie("theme", req.params.name, { maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.redirect("/");
});

// A session: the scripts of the page cannot read it, and it goes with HTTPS only.
app.post("/login", (req, res) => {
  res.cookie("session", "abc", { httpOnly: true, secure: true, sameSite: "lax", maxAge: 3600000 });
  res.json({ ok: true });
});

app.post("/logout", (req, res) => {
  res.clearCookie("session").clearCookie("theme");
  res.status(204).end();
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
