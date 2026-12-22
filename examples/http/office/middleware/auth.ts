// Authentication middleware, used by the application and by the routes.
import type { NextFunction, Request, Response } from "express";
import "../types";

// Signs every request in as the same user (a real server checks a token).
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  req.user = { id: 1, name: "Ada", role: "editor" };
  next();
}

// Lets only the users of one role through.
export function requireRole(role: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user!.role !== role) {
      return res.status(403).json({ message: "Forbidden" });
    }
    next();
  };
}
