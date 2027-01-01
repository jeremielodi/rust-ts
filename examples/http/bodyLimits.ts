// The largest sizes that a server accepts: a JSON body, a form, and a file sent by a form.
// Without `limit`, Express refuses a body above 100kb. The same file runs on Node.js
// (node --import tsx examples/http/bodyLimits.ts) and compiles to an Axum server.
import express from "express";
import multer from "multer";

interface Note {
  text: string;
}

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: 200 * 1024 }));

// A file of at most 1 MB: above, the answer is the error page of Express.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } });

app.post("/notes", (req, res) => {
  const note: Note = req.body;
  res.status(201).json({ length: note.text.length });
});

app.post("/files", upload.single("file"), (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "no file" });
    return;
  }
  res.status(201).json({ name: file.originalname, size: file.size });
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
