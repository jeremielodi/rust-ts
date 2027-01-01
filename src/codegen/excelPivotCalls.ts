// The pivot tables of a worksheet: a method that rust-ts adds to the sheets of exceljs (excelPivots.ts).
//
//   summary.addPivotTable({ source: sheet, rows: ["Region"], columns: ["Year"], values: [{ field: "Amount", metric: "sum" }], at: "A3" });
//       →  summary.add_pivot_table(&sheet, serde_json::json!({ "rows": ["Region"], ... }))
//
// Under Node.js, prelude/node.mjs adds the method: it prints a warning, and the file has no pivot table.
import type { CallExpr, Expr, ObjectExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";

export interface PivotArgs {
  options(e: Expr): string;
  /** The method, or its try_ form in a try of the program. */
  fallible(method: string): string;
  isPlace(text: string): boolean;
  /** `&sheet`, or undefined for another value. */
  sheet(e: Expr): string | undefined;
}

const METRICS = ["sum", "count", "average", "max", "min", "product", "countNums", "stdDev", "stdDevp", "var", "varp"];
const USAGE = 'sheet.addPivotTable({ source: data, rows: ["Region"], columns: ["Year"], values: [{ field: "Amount", metric: "sum" }], at: "A3" })';
const text = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;
const fieldsOf = (e: ObjectExpr): Map<string, Expr> => new Map(e.fields.map(f => [f.name, f.value]));

export function emitExcelPivot(e: CallExpr, args: PivotArgs, ctx: Ctx): string {
  const [pivot] = e.args;
  if (pivot?.kind !== "ObjectExpr" || e.args.length !== 1) return fail("the pivot table is written in the call", pivot?.pos ?? e.pos, USAGE);
  ctx.features.add("excelParts").add("excelPivots");
  const fields = fieldsOf(pivot);
  for (const name of ["source", "rows", "values", "at"]) if (!fields.has(name)) fail(`a pivot table has the field ${name}`, pivot.pos, USAGE);
  const source = args.sheet(fields.get("source")!) ?? fail("the source of a pivot table is a worksheet", fields.get("source")!.pos, "its first row holds the names of the fields");
  const at = text(fields.get("at")), rows = fields.get("rows")!, values = fields.get("values")!;
  if (at !== undefined && !args.isPlace(at)) fail(`\`${at}\` is not the address of a cell`, fields.get("at")!.pos, 'at: "A3", the first cell of the pivot table');
  if (rows.kind === "ArrayExpr" && !rows.items.length) fail("a pivot table has at least one field in its rows", rows.pos, USAGE);
  const used = new Set<string>();
  for (const name of ["rows", "columns", "filters"]) {
    const list = fields.get(name);
    if (list?.kind === "ArrayExpr") for (const { value } of list.items) {
      const field = text(value);
      if (field !== undefined && used.has(field)) fail(`the field ${field} is used twice in the rows, the columns and the filters`, value.pos);
      if (field !== undefined) used.add(field);
    }
  }
  if (values.kind === "ArrayExpr") {
    if (!values.items.length) fail("a pivot table has at least one value", values.pos, USAGE);
    for (const { value } of values.items) if (value.kind === "ObjectExpr") {
      const given = fieldsOf(value), metric = text(given.get("metric"));
      if (!given.has("field")) fail("a value of a pivot table has its field", value.pos, '{ field: "Amount", metric: "sum" }');
      if (metric !== undefined && !METRICS.includes(metric)) fail(`\`${metric}\` is not a metric of a pivot table`, given.get("metric")!.pos, "metrics: " + METRICS.join(", "));
    }
  }
  const options = { ...pivot, fields: pivot.fields.filter(f => f.name !== "source") };
  return args.fallible(`add_pivot_table(${source}, ${args.options(options)})`);
}
