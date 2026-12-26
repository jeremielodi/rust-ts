// File uploads with multer: the multipart/form-data forms, their files kept in memory
// (req.file, req.files) and their text fields in req.body.
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";

interface Note {
  author: string;
  city?: string;
}

const app = express();

// Files up to 1 MB, kept in memory.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 } });

/** Only the clients that give the key can send an avatar. */
function requireKey(req: Request, res: Response, next: NextFunction) {
  if (req.get("X-Upload-Key") !== "secret") {
    res.status(401).json({ error: "Missing upload key" });
    return;
  }
  next();
}

// One file: req.file, undefined when the form has none.
app.post("/avatar", requireKey, upload.single("avatar"), (req, res) => {
  const file = req.file;
  if (file === undefined) {
    res.status(400).json({ error: "Choose a file" });
    return;
  }
  res.json({ name: file.originalname, type: file.mimetype, size: file.size });
});

// Up to five photos in the same field: req.files.
app.post("/photos", upload.array("photos", 5), (req, res) => {
  const photos = req.files as Express.Multer.File[] | undefined;
  let names: string[] = [];
  let total = 0;
  for (const photo of photos ?? []) {
    names.push(photo.originalname);
    total += photo.size;
  }
  res.json({ count: names.length, names, total });
});

// Several fields: the files of each one, by its name.
app.post("/application", upload.fields([{ name: "resume", maxCount: 1 }, { name: "letters", maxCount: 3 }]), (req, res) => {
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  if (files === undefined) {
    res.status(400).send("Send the form as multipart/form-data");
    return;
  }
  const resume = files["resume"] ?? [];
  const letters = files.letters ?? [];
  res.json({ resume: resume.length, letters: letters.length });
});

// The text fields of the form fill req.body; the text of a file comes from its buffer.
app.post("/notes", upload.single("note"), (req, res) => {
  const note: Note = req.body;
  const file = req.file;
  if (file === undefined) {
    res.json({ author: note.author, city: note.city ?? "unknown", text: "" });
    return;
  }
  res.json({ author: note.author, city: note.city ?? "unknown", text: file.buffer.toString() });
});

app.listen(3000, () => console.log("Server on :3000"));
