// What a handler or a middleware reads from the request: the query string, the headers,
// the path and the method. The same file runs on Node.js
// (node --import tsx examples/http/request.ts) and compiles to an Axum server.
import express, { type NextFunction, type Request, type Response } from "express";

interface ApiClient {
  token: string;
}

declare global {
  namespace Express {
    interface Request {
      client?: ApiClient;
    }
  }
}

// Lets a request through only with a bearer token, except on the public paths.
function authenticate(req: Request, res: Response, next: NextFunction): void {
  if (req.path === "/health") {
    return next();
  }
  const header = req.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) {
    res.status(401).json({ message: "Missing token" });
    return;
  }
  req.client = { token: header.slice(7) };
  next();
}

// Logs the method and the path the router sees.
function trace(req: Request, res: Response, next: NextFunction): void {
  console.log(`${req.method} ${req.path} (${req.originalUrl})`);
  next();
}

const api = express.Router();
api.use(trace);

api.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

api.get("/products", (req, res) => {
  const search = (req.query.search as string | undefined) ?? "";
  const page = req.query.page as string | undefined;
  const format = req.query.format === "csv" ? "csv" : "json";
  res.json({ search, page: page ?? "1", format, token: req.client!.token });
});

api.get("/whoami", (req, res) => {
  const agent = req.get("User-Agent") ?? "unknown";
  const tenant = req.headers["x-tenant"] as string | undefined;
  res.json({ agent, tenant: tenant ?? "none", url: req.url, method: req.method });
});

const app = express();
app.use("/api", authenticate, api);

app.get("/echo", (req, res) => {
  const name = req.query.name as string | undefined;
  if (name === undefined) {
    res.status(400).send("name is missing");
    return;
  }
  res.send(`Hello, ${name} (${req.path})`);
});

app.listen(3000, () => {
  console.log("Server on :3000");
});
