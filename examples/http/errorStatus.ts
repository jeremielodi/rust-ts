// The errors of a server carry their status: a route throws or forwards them, and one error
// handler answers. `fail` is the helper of many Node.js backends.
// Node.js: node --import tsx examples/http/errorStatus.ts
// Native:  rust-ts run examples/http/errorStatus.ts
import express, { type NextFunction, type Request, type Response } from "express";

interface HttpError extends Error {
  status?: int;
  code?: string;
}

const fail = (status: int, code: string, message: string): HttpError =>
  Object.assign(new Error(message), { status, code });

const app = express();

async function findOrder(id: string): Promise<string> {
  await new Promise(resolve => setTimeout(resolve, 1));
  if (id === "0") throw fail(404, "NOT_FOUND", "no such order");
  if (id === "x") throw new Error("broken");
  return `order ${id}`;
}

app.get("/orders/:id", async (req: Request, res: Response, next: NextFunction) => {
  if (req.params.id.length > 3) return next(fail(400, "BAD_ID", "the id is too long"));
  try {
    res.json({ name: await findOrder(req.params.id) });
  } catch (e) {
    next(e as Error);
  }
});

app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  res.status(err.status ?? 500).json({ error: err.message, code: err.code ?? "INTERNAL" });
});

app.listen(3000, () => console.log("Server on http://localhost:3000"));
