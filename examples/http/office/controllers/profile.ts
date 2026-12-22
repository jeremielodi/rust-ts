// The profile of the signed-in user.
import type { Request, Response } from "express";

export class ProfileController {
  // The user, as authenticate set it.
  async show(req: Request, res: Response): Promise<void> {
    res.json({ id: req.user!.id, name: req.user!.name });
  }

  static role(req: Request, res: Response): void {
    res.send(`Role: ${req.user!.role}`);
  }
}

export default new ProfileController();
