// An Express API split like a real backend: the Request augmentation in types.ts,
// middleware in middleware/auth.ts, routes and controllers in their own files.
// The same files run on Node.js (node --import tsx examples/http/office/server.ts)
// and compile to an Axum server.
import express from "express";
import { authenticate } from "./middleware/auth";
import routes from "./routes";

const app = express();
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/api", authenticate, routes);

app.listen(3000, () => {
  console.log("Server on :3000");
});
