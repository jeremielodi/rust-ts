import { Router, Request, Response } from "express";
import Handlebars from "handlebars";

const row = Handlebars.compile("<td>{{upper name}}</td>");
const router = Router();
router.get("/row/:name", async (req: Request, res: Response) => {
  res.send(row({ name: req.params.name }));
});
export default router;
