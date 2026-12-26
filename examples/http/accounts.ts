// Optional values in route handlers: a guard on a missing record or query, fields that may be
// undefined in the JSON (the key is left out, as JSON.stringify does), as in a real Node.js backend.
// Node.js: node --import tsx examples/http/accounts.ts
import express from "express";

interface Account {
  id: int;
  email: string;
  nickname?: string;
  visits?: int;
}

const accounts: Account[] = [
  { id: 1, email: "ada@example.com", nickname: "ada", visits: 3 },
  { id: 2, email: "bob@example.com", nickname: "", visits: 0 },
  { id: 3, email: "cy@example.com" },
];

const app = express();

app.get("/accounts", (req, res) => {
  res.json(accounts);
});

app.get("/accounts/:id", (req, res) => {
  const account = accounts.find(a => `${a.id}` === req.params.id);
  if (!account) {
    return res.status(404).json({ error: "no such account" });
  }
  // An empty nickname is false, as in JavaScript.
  const nickname = account.nickname;
  const shown = nickname ? nickname : account.email;
  return res.json({ id: account.id, shown, nickname, visits: account.visits });
});

app.get("/greet", (req, res) => {
  const name = req.query.name as string | undefined;
  if (!name) {
    return res.status(400).json({ error: "name is required" });
  }
  return res.json({ greeting: `Hello ${name}`, length: name.length });
});

app.listen(3000, () => console.log("Server on :3000"));
