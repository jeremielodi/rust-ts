// The handlers of the routes, which await the model.
import type { Request, Response } from "express";
import books from "../models/books";

class BooksController {
  async list(req: Request, res: Response): Promise<void> {
    res.json(await books.page());
  }

  async show(req: Request, res: Response): Promise<void> {
    const found = await books.findById(req.params.id);
    if (found.length === 0) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(found[0]);
  }
}

export default new BooksController();
