// Request labels for tracing only. A client-supplied header is not authorization.
import express from "express";
import { storage as trace, requestId, type Trace } from "./context/trace";

const app = express();
app.use("/api", (req, res, next) => {
  const id = req.get("X-Request-Id") ?? "anonymous";
  const label: Trace = { id };
  trace.run(label, next);
});

app.get("/api/id", async (req, res) => {
  const before = requestId();
  const nested = await trace.run({ id: "inner" }, async () => {
    await new Promise(resolve => setTimeout(resolve, 25));
    return requestId();
  });
  const after = requestId();
  res.json({ before, nested, after });
});

app.get("/outside", (req, res) => {
  res.send(requestId());
});

app.listen(3000, () => {
  console.log("Server on 3000");
});
