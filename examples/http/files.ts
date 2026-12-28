// Static files: express.static serves a directory, res.sendFile one file, with the
// caching headers, conditional requests and byte ranges of Express. The same file runs
// on Node.js (node --import tsx examples/http/files.ts) and compiles to an Axum server.
// Paths are relative to the current directory: start it from the root of rust-ts.
import express from "express";
import { resolve } from "node:path";

const app = express();

// Declared before express.static: Express answers it before looking for a file.
app.get("/data.json", (req, res) => {
  res.json({ source: "route" });
});

// The files of public/: index.html for /, /docs/ for docs/index.html.
app.use(express.static("examples/http/public"));

// The same files under /assets, from an absolute path.
app.use("/assets", express.static(resolve("examples/http/public")));

app.use("/strict", express.static("examples/http/public", {
  maxAge: "1d", etag: false, dotfiles: "deny", fallthrough: false
}));

app.get("/draft", (req, res) => {
  res.sendFile(".draft.html", { root: "examples/http/public", dotfiles: "allow", maxAge: 2500 });
});

// A download: the file with its own headers.
app.get("/download", (req, res) => {
  res.set("Content-Disposition", 'attachment; filename="letters.txt"');
  res.sendFile("letters.txt", { root: "examples/http/public" });
});

// An absolute path, as path.resolve gives it.
app.get("/home", (req, res) => {
  res.sendFile(resolve("examples/http/public/index.html"));
});

app.get("/missing", (req, res) => {
  res.sendFile(resolve("examples/http/public/missing.txt"));
});

// A path without GET: its GET requests reach the catch-all route below.
app.post("/orders", (req, res) => {
  res.status(201).json({ created: true });
});

// The catch-all route of a single-page application: every other GET gets index.html.
app.get("*", (req, res) => {
  res.sendFile(resolve("examples/http/public/index.html"));
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
