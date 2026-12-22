// An Express API split into files like a real backend: this entry file mounts the
// router of routes.ts, whose handlers live in the controllers/ folder.
// The same files run on Node.js (node --import tsx examples/http/shop/server.ts)
// and compile to an Axum server.
import express from "express";
import routes from "./routes";

const app = express();
app.use(express.json());
// The API.
app.use("/api", routes);
app.get("/", (req, res) => {
  res.send("see /api");
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
