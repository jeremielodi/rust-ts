// A Node.js application in a folder of its own; rust-ts writes its Rust in another folder
// with the same tree:
//   rust-ts build examples/layout/node-app -o examples/layout/rust-app
// Node.js: node --import tsx examples/layout/node-app/server.ts
import express from "express";
import productRoutes from "./routes/products";

const app = express();
app.use(express.json());

app.get("/api", (req, res) => {
  res.json({ service: "shop" });
});
app.use("/api/products", productRoutes);

app.listen(3000, () => console.log("Server on :3000"));
