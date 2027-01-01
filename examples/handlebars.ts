// Handlebars templates, with the npm API: an invoice in HTML.
// Run: rust-ts run examples/handlebars.ts
import Handlebars from "handlebars";

interface Line { name: string; quantity: int; price: double }
interface Invoice { customer: string; lines: Line[]; paid: boolean; note?: string }

// A helper becomes a Rust function. The values that the template gives are checked.
Handlebars.registerHelper("money", (value: double) => value.toFixed(2) + " €");
Handlebars.registerHelper("total", (lines: Line[]) => lines.reduce((sum, l) => sum + (l.quantity as double) * l.price, 0.0));
Handlebars.registerHelper("badge", (paid: boolean) => new Handlebars.SafeString(paid ? "<b>paid</b>" : "<i>to pay</i>"));

Handlebars.registerPartial("line", "<tr><td>{{@index}}</td><td>{{name}}</td><td>{{quantity}} x {{money price}}</td></tr>");

const page = Handlebars.compile(`<h1>{{customer}} {{badge paid}}</h1>
<table>
  {{#each lines}}
    {{> line}}
  {{else}}
    <tr><td>no line</td></tr>
  {{/each}}
</table>
{{#if note}}
<p>{{note}}</p>
{{/if}}
<p>Total: {{money (total lines)}}</p>`);

function html(invoice: Invoice): string {
  return page(invoice);
}

console.log(html({ customer: "Ann & Bob", lines: [{ name: "Tea <green>", quantity: 3, price: 2.5 }, { name: "Cup", quantity: 1, price: 12.25 }], paid: true }));
console.log(html({ customer: "Zoe", lines: [], paid: false, note: "Nothing yet" }));

// The errors of a template are caught like the others.
try {
  console.log(Handlebars.compile("{{discount price}}")({ price: 3 }));
} catch (error) {
  console.log((error as Error).message);
}
