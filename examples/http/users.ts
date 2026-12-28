// A small JSON API with Express. The same file runs on Node.js
// (node --import tsx examples/http/users.ts) and compiles to an Axum server.
import express from "express";
import cors from "cors";
import morgan from "morgan";

interface User {
  id: int;
  name: string;
}

const users: User[] = [
  { id: 1, name: "Ada" },
  { id: 2, name: "Linus" },
];

const app = express();

// Logs each request, allows any origin and parses JSON bodies.
app.use(morgan("dev"));
app.use(cors());
app.use(express.json());

// Keep unknown JSON fields, excluding the two private keys.
app.post("/public", (request, res) => {
  const { password, token: secret, ...profile } = request.body;
  res.json(profile);
});

// Lists every user.
app.get("/users", (req, res) => {
  return res.json(users);
});

app.get("/users/:id", (req, res) => {
  const id = req.params.id;
  const user = users.find(u => `${u.id}` === id);
  if (!user) {
    return res.status(404).json({ error: "Not found" });
  }
  return res.json(user);
});

app.post("/users", (req, res) => {
  const user: User = req.body;
  users.push(user);
  return res.status(201).json(user);
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
