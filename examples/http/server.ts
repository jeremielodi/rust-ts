// The smallest Express server. The same file runs on Node.js
// (node --import tsx examples/http/server.ts) and compiles to an Axum server.
import express from "express";

const app = express();

// Greets the caller in JSON.
app.get("/hello", (req, res) => {
  res.json({ message: "Hello", count: 3 });
});

app.get("/users/:id", (req, res) => {
  res.send(`user ${req.params.id}`);
});

app.listen(3000, () => {
  console.log("listening on port 3000");
});
