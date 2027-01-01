// Each template of this list gives the same text, or the same error, in Rust and in Node.js.
import Handlebars from "handlebars";
interface Line { name: string; qty: int; price: double; tags: string[]; note?: string }
interface Owner { name: string; city?: string }
interface Order { title: string; paid: boolean; zero: int; empty: string; lines: Line[]; none: Line[]; owner: Owner; counts: Record<string, int> }
const order: Order = { title: "Tea & <Co> \"x\" 'y' `z` a=b", paid: true, zero: 0, empty: "", lines: [
  { name: "Green", qty: 2, price: 3.5, tags: ["hot", "bio"], note: "n1" }, { name: "Black", qty: 1, price: 4.0, tags: [] }, { name: "Red", qty: 12, price: 1250000.125, tags: ["x"] }], none: [], owner: { name: "Ann" }, counts: { b: 1, "10": 2, a: 3, "2": 4 } };
Handlebars.registerHelper("money", (value: double, unit: string) => value.toFixed(2) + " " + unit);
Handlebars.registerHelper("upper", (s: string) => s.toUpperCase());
Handlebars.registerHelper({ inc: (i: int) => i + 1, eq: (a: string, b: string) => a === b, bold: (s: string) => new Handlebars.SafeString("<b>" + Handlebars.escapeExpression(s) + "</b>"), orElse: (s?: string) => s ?? "(none)" });
function total(lines: Line[]): double { return lines.reduce((sum, l) => sum + l.price * (l.qty as double), 0.0); }
Handlebars.registerHelper("total", total);
Handlebars.registerPartial("line", "<li>{{name}} x{{qty}}</li>\n");
Handlebars.registerPartial("deep", "{{#each tags}}[{{this}} {{../name}} {{suffix}}]{{/each}}{{suffix}}");
Handlebars.registerPartial("two", "a\nb{{name}}\n\nc");
const templates: string[] = [
  "{{title}} {{{title}}} {{&title}} {{missing}} {{zero}} {{paid}} {{empty}}|",
  "{{#if paid}}yes{{else}}no{{/if}} {{#if zero}}a{{else}}b{{/if}} {{#if zero includeZero=true}}a{{else}}b{{/if}} {{#if none}}a{{else}}b{{/if}} {{#if empty}}a{{/if}}|{{#if owner}}o{{/if}}",
  "{{#unless paid}}u{{else}}v{{/unless}} {{#unless none}}w{{/unless}}",
  "<ul>\n  {{#each lines}}\n    <li>{{@index}} {{@key}} {{name}} {{price}} {{#if @first}}first{{/if}}{{#unless @last}},{{/unless}}</li>\n  {{/each}}\n</ul>\n",
  "{{#each none}}x{{else}}nothing{{/each}} {{#each missing}}x{{else}}nothing{{/each}}",
  "{{#each lines}}{{#each tags}}{{this}}:{{../name}}:{{../../title}}:{{@index}}{{@../index}};{{/each}}{{/each}}",
  "{{#each lines}}{{#if note}}{{note}}{{../title}}{{else}}-{{/if}}{{/each}}",
  "{{#each counts}}{{@key}}={{this}}{{#unless @last}},{{/unless}}{{/each}}",
  "{{#with owner}}{{name}} {{city}} {{../title}}{{/with}}{{#with missing}}x{{else}}no{{/with}}",
  "{{#lines}}{{name}} {{/lines}}{{^none}}none{{/none}}{{#paid}}P{{title}}{{/paid}}{{#owner}}{{name}}{{/owner}}{{^missing}}M{{/missing}}{{#zero}}Z{{this}}{{/zero}}",
  "{{money 3 \"F\"}} {{#each lines}}{{money price \"€\"}} {{inc @index}} {{upper name}} {{bold name}} {{/each}}{{money (total lines) 'x'}}",
  "{{#if (eq owner.name \"Ann\")}}is Ann{{else if (eq owner.name \"Bob\")}}Bob{{else}}other{{/if}} {{orElse owner.city}} {{orElse owner.name}}",
  "{{#if zero}}0{{else if empty}}e{{else if paid}}paid{{else}}z{{/if}}\n",
  "a\n{{#if paid}}\n  yes\n{{else}}\n  no\n{{/if}}\nb\n{{#if zero}}\n  yes\n{{else if paid}}\n  chain\n{{else}}\n  no\n{{/if}}\nc",
  "x {{~#if paid~}}  y  {{~else~}}  n {{~/if~}}  z  {{~title~}}  w {{! c }} q {{!-- a }} b --}} r\n{{! alone }}\nlast\n  {{!-- x --}}  \nend",
  "{{#each lines}}\n{{> line}}\n{{/each}}",
  "<ul>\n    {{> two owner}}\n</ul>\n  {{> two name=\"N\"}}\nz {{> two}} z",
  "{{#each lines}}{{> deep suffix=\"!\"}}{{/each}}{{> (lookup lines.[0] 'zz')}}",
  "{{lines.[1].name}} {{lines.1.name}} {{lines.length}} {{title.length}} {{lookup lines 0}} {{#with (lookup lines 2)}}{{name}}{{/with}} {{lookup owner 'name'}}",
  "{{#each lines as |l i|}}{{i}}{{l.name}}{{#each l.tags as |t|}}{{t}}{{l.name}}{{/each}}{{/each}} {{#with owner as |o|}}{{o.name}}{{/with}}",
  "{{@root.title}} {{#each lines}}{{@root.owner.name}}{{/each}} {{this.title}} {{./zero}} {{owner}} {{lines}} {{lines.0.tags}}",
  "\\{{title}} \\\\{{zero}} \\{{a}} {{zero}} {{'title'}} {{\"zero\"}} {{[title]}} {{owner.[name]}} {{12}} {{true}} {{this.[paid]}}",
  "{{nope 1}}", "{{#nope 1}}{{/nope}}", "{{> nothere}}", "{{#if paid}}x{{/each}}", "ab\n {{#each lines}}x{{/if}}", "{{#if}}x{{/if}}", "{{#each}}x{{/each}}", "{{foo.bar 1}}", "{{(upper 'a')}}",
  "{{#each lines}}{{#if @first}}{{../title}}|{{name}}{{/if}}{{#with this}}{{../owner.name}}{{/with}}{{/each}}", "{{upper (upper 'é')}} {{inc -4}} {{money 2.5 '$'}}x", "",
  "\r\n{{#if paid}}\r\n  crlf\r\n{{/if}}\r\nend\r\n", "  {{#if paid}}  \n a\n  {{/if}}  \n  tail", "{{#if paid}}{{#if paid}}\nin\n{{/if}}\n{{/if}}\nq", "{{#each lines}}\n\n{{name}}\n\n{{/each}}\n\n", "{{else}}", "{{title", "{{#if paid}}x", "}} {{ title }} {{\ttitle\n}}", "{{^paid}}a{{else}}b{{/paid}} {{#paid}}a{{^}}b{{/paid}}", "{{#if paid}}a{{^}}b{{/if}}",
];
for (const t of templates) {
  const page = Handlebars.compile(t);
  try { console.log(`[${page(order)}]`); } catch (e) { console.log("error " + (e as Error).message.split("\n")[0]); }
}
const raw = Handlebars.compile("{{t}} {{{t}}}", { noEscape: true }); console.log(raw({ t: "<a>" }));
const names = Handlebars.compile("{{#each this}}{{this}},{{/each}}"); console.log(names(["a", "b"]), names([1, 2]), names([1, 1]), Handlebars.compile("{{x}}-{{y.z}}")({ x: 0.1 + 0.2, y: { z: [1, 2] } }));
console.log(Handlebars.escapeExpression("<&>"));
