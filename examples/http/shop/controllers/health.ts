import type { Request, Response } from "express";

// Health check of the server.
export function health(req: Request, res: Response): void {
  res.json({ status: "ok" });
}
