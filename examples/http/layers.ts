// Express application middleware: app.use(middleware), app.use("/api", middleware, router)
// and router.use(middleware) run for every request under their path, unknown paths
// included. The same file runs on Node.js (node --import tsx examples/http/layers.ts)
// and compiles to an Axum server, where each one becomes a layer.
import express, { type NextFunction, type Request, type Response } from "express";

interface AuthUser {
  id: int;
  name: string;
  role: string;
}

interface Visit {
  channel: string;
}

// The fields that middleware sets on Express's Request.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      visit?: Visit;
    }
  }
}

// Signs every request in as the same user (a real server checks a token).
function authenticate(req: Request, res: Response, next: NextFunction): void {
  req.user = { id: 1, name: "Ada", role: "editor" };
  next();
}

// Lets only the users of one role through.
function requireRole(role: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user!.role !== role) {
      return res.status(403).json({ message: "Forbidden" });
    }
    next();
  };
}

// Stops every request: the service is closed.
function closed(req: Request, res: Response, next: NextFunction): void {
  res.status(503).send("Closed for maintenance");
}

const app = express();
app.use(express.json());
// Every request, before the routes.
app.use((req, res, next) => {
  req.visit = { channel: "web" };
  next();
});

app.get("/", (req, res) => {
  res.json({ channel: req.visit!.channel });
});

// The API: signed-in users only, editors for its routes.
const api = express.Router();
api.use(requireRole("editor"));
api.get("/me", (req, res) => {
  res.json({ id: req.user!.id, name: req.user!.name, channel: req.visit!.channel });
});
api.get("/stats", requireRole("admin"), (req, res) => {
  res.json({ users: 1 });
});
app.use("/api", authenticate, api);

// Every path under /admin, the unknown ones included.
app.use("/admin", authenticate, requireRole("admin"));
app.get("/admin/panel", (req, res) => {
  res.send("Admin panel");
});

app.use("/closed", closed);

app.listen(3000, () => {
  console.log("Server on :3000");
});
