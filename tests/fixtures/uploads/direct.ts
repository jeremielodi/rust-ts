// req.file read in place, without a constant (tests/uploadReads.test.ts).
import express, { type Request, type Response, type NextFunction } from "express";
import multer from "multer";
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1000 } });
function auth(req: Request, res: Response, next: NextFunction): void { if (req.headers["x-no"]) { res.status(401).send("no"); return; } next(); }
app.post("/a", auth, upload.single("file"), (req, res) => {
  if (!req.file) { res.status(400).json({ error: "no file" }); return; }
  const text = req.file.buffer.toString("utf8");
  res.json({ name: req.file.originalname, size: req.file.size, text });
});
app.post("/b", upload.single("file"), async (req, res) => {
  const file = "x";
  if (req.file) { res.json({ name: req.file.originalname + file }); } else { res.json({ name: file }); }
});
app.post("/c", upload.single("file"), (req, res) => {
  if (!req.file || req.file.size === 0) { res.status(400).send("empty"); return; }
  res.json(req.file);
});
app.listen(Number(process.env.PORT ?? "3999"), () => console.log("ready"));
