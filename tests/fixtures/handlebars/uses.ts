// Templates in constants, functions, classes, maps and files.
import Handlebars from "handlebars";
import { writeFileSync, readFileSync, rmSync } from "fs";
import { footer, register } from "./helpers";

interface Line { name: string; price: double }
interface Invoice { title: string; lines: Line[]; note?: string }

const page = Handlebars.compile("<h1>{{title}}</h1>{{#each lines}}<p>{{name}}: {{money price}}</p>{{/each}}{{#if note}}<i>{{note}}</i>{{/if}}");

function html(invoice: Invoice): string {
  return page(invoice);
}

class Mailer {
  private readonly body: HandlebarsTemplateDelegate;
  private readonly all: Map<string, HandlebarsTemplateDelegate>;
  constructor(source: string) {
    this.body = Handlebars.compile(source);
    this.all = new Map();
    this.all.set("hello", Handlebars.compile("Hello {{name}}"));
  }
  render(name: string): string {
    return this.body({ name, n: 3 });
  }
  named(key: string, name: string): string {
    const t = this.all.get(key);
    if (!t) throw new Error(`no template ${key}`);
    return t({ name });
  }
}

function render(source: string, title: string): string {
  const template = Handlebars.compile(source);
  return template({ title });
}

function safe(source: string): string {
  try {
    return render(source, "T");
  } catch (e) {
    return "failed: " + (e as Error).message;
  }
}

register();
const invoice: Invoice = { title: "A & B", lines: [{ name: "x", price: 2.5 }, { name: "y", price: 1e21 }] };
console.log(html(invoice));
console.log(html({ ...invoice, note: "ok <3" }));
const m = new Mailer("{{shout name}} {{n}}");
console.log(m.render("ann"), m.named("hello", "Bob"));
try { m.named("none", "x"); } catch (e) { console.log((e as Error).message); }
console.log(safe("{{title}}"), safe("{{#if title}}").split("\n")[0], safe("{{nope title}}"));
writeFileSync("tpl-probe.hbs", "{{#each xs}}{{this}};{{/each}} = {{sum xs}}\n");
const fromFile = Handlebars.compile(readFileSync("tpl-probe.hbs", "utf8"));
rmSync("tpl-probe.hbs");
console.log(fromFile({ xs: [1, 2, 3] }));
console.log(footer({ year: 2027 }));
const pages = ["a", "b"].map(n => Handlebars.compile(`${n}:{{v}}`));
console.log(pages.map(p => p({ v: 1 })).join(","));
const cells: Record<string, double> = { total: 3.10, tax: 0.2 };
console.log(Handlebars.compile("{{#each this}}{{@key}}={{this}} {{/each}}", { noEscape: true })(cells));
