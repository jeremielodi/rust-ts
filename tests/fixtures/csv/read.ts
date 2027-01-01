// The result of Papa.parse, given by another module that this one does not name.
import Papa from "papaparse";
import { first, load } from "./load";

const r = load("\ufeffname;price;qty;ok\r\n\"a;\"\"b\"\"\";2.50;3;true\r\nz;1e3;;FALSE\r\nw; -.5 ;7.0;TRUE;more\r\n");
for (const l of r.data) console.log(l.name, l.price + 1, l.qty ?? -1, l.ok);
console.log(first(r.errors), r.meta.delimiter, r.meta.linebreak === "\r\n", r.meta.truncated, (r.meta.fields ?? []).join());
const { data, errors } = Papa.parse<string[]>("a,b\n1,2,3\n\"x");
console.log(data.length, data[1].join("|"), data[2][0], first(errors));
const rows = Papa.parse<Record<string, string>>("A a,B\n1,2\n3", { header: true, transformHeader: h => h.trim().toLowerCase(), transform: v => v + "!" });
for (const row of rows.data) console.log(Object.keys(row).join(), row["a a"], row["b"] ?? "-");
function total(r: Papa.ParseResult<double[]>): string { return r.data.map(x => x.reduce((a, b) => a + b, 0.0)).join(); }
console.log(total(Papa.parse<double[]>("1|2\n3|4.5", { dynamicTyping: true })));
const limit = 2, mark = "#";
console.log(Papa.parse<string[]>("#c\na,b\nc,d\ne,f", { comments: mark, preview: limit }).data.length);
try { console.log(Papa.parse<string[]>("a", { comments: ",", delimiter: "," }).data.length); } catch (e) { console.log((e as Error).message); }
