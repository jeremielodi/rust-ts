// Replies that are only a status: res.sendStatus.
// Run:     rust-ts run examples/http/statuses.ts
// Node.js: node --import tsx examples/http/statuses.ts
import express, { type Request, type Response, type NextFunction } from "express";

const tasks: string[] = ["write", "test"];

const app = express();

// 401 "Unauthorized" without the key.
function withKey(req: Request, res: Response, next: NextFunction): void {
  if (req.get("X-Key") !== "demo") {
    res.sendStatus(401);
    return;
  }
  next();
}

// A monitor asks whether the server answers: 200 "OK".
app.get("/health", (req, res) => {
  res.sendStatus(200);
});

// 204 without a body when the task is removed, 404 "Not Found" when there is none.
app.delete("/tasks/:name", withKey, (req, res) => {
  const index = tasks.indexOf(req.params.name);
  if (index < 0) return res.sendStatus(404);
  tasks.splice(index, 1);
  res.sendStatus(204);
});

app.listen(3000, () => {
  console.log("Server on http://localhost:3000");
});
