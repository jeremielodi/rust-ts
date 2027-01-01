import express, { Request, Response } from "express";
import Handlebars from "handlebars";
import routes from "./routes";

interface Item { name: string; price: double }

Handlebars.registerHelper("money", (v: double) => v.toFixed(2) + " €");
Handlebars.registerHelper("upper", (s: string) => s.toUpperCase());
const page = Handlebars.compile("<h1>{{title}}</h1>{{#each items}}<li>{{name}} {{money price}}</li>{{/each}}");
const broken = Handlebars.compile("{{oops title}}");

const app = express();
app.get("/page", (req: Request, res: Response) => {
  const items: Item[] = [{ name: "a<b", price: 2 }];
  res.send(page({ title: (req.query.t as string | undefined) ?? "none", items }));
});
app.get("/async", async (req: Request, res: Response) => {
  res.send(page({ title: "async", items: [] }));
});
app.get("/broken", (req: Request, res: Response) => {
  res.send(broken({ title: "x" }));
});
app.get("/caught", (req: Request, res: Response) => {
  try { res.send(broken({ title: "x" })); } catch (e) { res.status(422).json({ error: (e as Error).message }); }
});
app.use("/api", routes);
app.listen(Number(process.env.PORT), () => console.log("ready"));
