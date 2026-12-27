// Express middleware: functions that run before a route handler. Each one calls
// next() to go on, or replies to stop the request. The same file runs on Node.js
// (node --import tsx examples/http/middleware.ts) and compiles to an Axum server.
import express, { type NextFunction, type Request, type Response } from "express";

interface AuthUser {
  id: int;
  name: string;
  role: string;
}

// The fields that middleware sets on Express's Request.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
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
async function closed(req: Request, res: Response, next: NextFunction): Promise<void> {
  res.status(503).json({ message: "Closed for maintenance" });
}

const app = express();
app.use(express.json());

app.get("/me", authenticate, (req, res) => {
  res.json({ id: req.user!.id, name: req.user!.name });
});

app.get("/editor", authenticate, requireRole("editor"), (req, res) => {
  res.send(`Welcome, ${req.user!.name}`);
});

app.get("/admin", authenticate, requireRole("admin"), (req, res) => {
  res.send("Admin area");
});

app.get("/closed", closed, (req, res) => {
  res.send("never sent");
});

// A middleware written in place: a guest user.
app.get("/guest", (req, res, next) => {
  req.user = { id: 0, name: "Guest", role: "guest" };
  next();
}, (req, res) => {
  res.json({ name: req.user!.name, role: req.user!.role });
});

// The routes of a router take middleware too.
const reports = express.Router();
reports.get("/summary", authenticate, requireRole("editor"), (req, res) => {
  res.json({ author: req.user!.name, pages: 3 });
});
app.use("/reports", reports);

// Errors skip normal middleware. The first error handler can forward to the next.
app.get("/missing", (req, res, next) => next(new Error("not found")));
app.get("/private", (req, res, next) => {
  if (req.get("Authorization") === undefined) {
    const error = new TypeError("missing token");
    return next(error);
  }
  next();
}, (req, res) => res.send("welcome"));

app.use((err, req, res, next) => {
  if (err.name === "TypeError") return res.status(401).send(err.message);
  return next(err);
});
app.use((err, req, res, next) => {
  res.status(404).json({ error: err.message, path: req.path });
});

// The preceding handlers cannot catch errors from routes registered later.
app.get("/unhandled", (req, res, next) => next(new Error("private detail")));

app.listen(3000, () => {
  console.log("Server on :3000");
});
