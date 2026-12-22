// Response headers and raw bodies: res.set, res.setHeader, res.end and res.send of a
// Buffer, as an export endpoint would use them. The same file runs on Node.js
// (node --import tsx examples/http/headers.ts) and compiles to an Axum server.
import express from "express";

const app = express();

// A CSV download: res.set adds the charset of text types.
app.get("/report.csv", (req, res) => {
  const name = "report 2026.csv";
  res.set("Content-Type", "text/csv");
  res.set("Content-Disposition", `attachment; filename="${encodeURIComponent(name)}"`);
  res.send("id,total\n1,42\n");
});

// Several headers at once, then raw bytes.
app.get("/document.pdf", (req, res) => {
  const pdf = Buffer.from("%PDF-1.4 fake");
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": 'inline; filename="document.pdf"',
  });
  res.end(pdf);
});

// res.setHeader keeps the value as given; res.send of a Buffer.
app.get("/blob", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.send(Buffer.from("raw bytes"));
});

// A JSON body with its own media type.
app.get("/api/status", (req, res) => {
  const retryAfter = 120;
  res.set("Retry-After", `${retryAfter}`);
  res.set("Content-Type", "application/vnd.api+json");
  res.status(503).json({ status: "maintenance" });
});

// An empty reply, and text sent with res.end.
app.delete("/cache", (req, res) => {
  res.status(204).end();
});

app.get("/plain", (req, res) => {
  res.setHeader("Content-Type", "text/plain");
  res.end("plain text");
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
