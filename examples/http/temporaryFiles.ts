// A file made for one request, and removed once it is sent: the callback of res.download.
// Run:     rust-ts run examples/http/temporaryFiles.ts   (from the root of the project)
// Node.js: node --import tsx examples/http/temporaryFiles.ts
import { randomUUID } from "node:crypto";
import express from "express";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const app = express();

// The report is written on the disk, sent, then removed, also when the client leaves before the end.
app.get("/report", (req, res) => {
  const path = join(tmpdir(), `report-${randomUUID()}.csv`);
  writeFileSync(path, "product;amount\nPen;12.5\n");
  res.download(path, "report.csv", err => {
    unlinkSync(path);
    console.log(err ? `report: ${err.message}` : "report: sent and removed");
  });
});

// A file that is missing: the callback gets the error, and replies.
app.get("/files/:name", (req, res) => {
  res.sendFile(req.params.name, { root: "examples/http/public" }, err => {
    if (!err) return;
    console.log(`files: ${err.name}`);
    if (!res.headersSent) res.status(404).json({ error: "no such file" });
  });
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
