// An API whose controllers await a model shared by the whole application, as in a real
// Node.js backend: config.ts, models/books.ts and controllers/books.ts.
// Node.js: node --import tsx examples/http/library/server.ts
import express from "express";
import books from "./controllers/books";
import model from "./models/books";
import { settings } from "./config";

/** The name of the service, in the replies of /api. */
const service = "library-api";

async function describe(): Promise<string> {
  return `${service}: ${await model.count()} books, ${settings.pageSize} per page`;
}

const app = express();

app.get("/api", async (req, res) => {
  res.json({ service, label: settings.label, about: await describe() });
});
app.get("/api/books", books.list);
app.get("/api/books/:id", books.show);

app.listen(3000, () => console.log("Server on :3000"));
