// HTML forms: express.urlencoded parses application/x-www-form-urlencoded bodies into
// req.body, next to express.json for JSON bodies. Form values are strings, so the
// interface has string and optional string fields. The same file runs on Node.js
// (node --import tsx examples/http/forms.ts) and compiles to an Axum server.
import express from "express";

interface Contact {
  name: string;
  email: string;
  // An unchecked box is not sent: optional.
  newsletter?: string;
}

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// The same route takes the form and its JSON version.
app.post("/contact", (req, res) => {
  const contact: Contact = req.body;
  const newsletter = contact.newsletter === "on";
  res.status(201).json({ name: contact.name, email: contact.email, newsletter });
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
