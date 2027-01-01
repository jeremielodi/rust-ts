// The charts of a worksheet: a method that rust-ts adds to the sheets of exceljs (excelCharts.ts).
//
//   sheet.addChart({ type: "column", title: "Sales", categories: "A2:A13", series: [{ name: "2026", values: "B2:B13" }], range: "E2:L18" });
//       →  sheet.add_chart(serde_json::json!({ "type": "column", ... }))
//
// Under Node.js, prelude/node.mjs adds the method: it prints a warning, and the file has no chart.
import type { CallExpr, Expr, ObjectExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";

export interface ChartArgs {
  options(e: Expr): string;
  /** The method, or its try_ form in a try of the program. */
  fallible(method: string): string;
  isRange(text: string): boolean;
}

const TYPES = ["column", "bar", "line", "pie", "doughnut", "area", "scatter"], LEGENDS = ["right", "left", "top", "bottom", "none"];
const USAGE = 'sheet.addChart({ type: "column", categories: "A2:A13", series: [{ name: "2026", values: "B2:B13" }], range: "E2:L18" })';
const text = (e: Expr | undefined): string | undefined => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;
const fieldsOf = (e: ObjectExpr): Map<string, Expr> => new Map(e.fields.map(f => [f.name, f.value]));

export function emitExcelChart(e: CallExpr, args: ChartArgs, ctx: Ctx): string {
  const [chart] = e.args;
  if (chart?.kind !== "ObjectExpr" || e.args.length !== 1) return fail("the chart is written in the call", chart?.pos ?? e.pos, USAGE);
  ctx.features.add("excelParts").add("excelCharts");
  const fields = fieldsOf(chart);
  for (const name of ["type", "series", "range"]) if (!fields.has(name)) fail(`a chart has the field ${name}`, chart.pos, USAGE);
  const type = text(fields.get("type")), legend = text(fields.get("legend")), range = text(fields.get("range")), series = fields.get("series")!;
  if (type !== undefined && !TYPES.includes(type)) fail(`\`${type}\` is not a type of chart`, fields.get("type")!.pos, "types: " + TYPES.join(", "));
  if (legend !== undefined && !LEGENDS.includes(legend)) fail(`\`${legend}\` is not a place of the legend`, fields.get("legend")!.pos, "places: " + LEGENDS.join(", "));
  for (const name of ["stacked", "labels"]) {
    const value = fields.get(name);
    if (text(value) !== undefined && text(value) !== "percent") fail(`${name} is true, false or "percent"`, value!.pos);
  }
  if (range !== undefined && !args.isRange(range)) fail(`\`${range}\` is not a range of cells`, fields.get("range")!.pos, 'range: "E2:L18", the cells that the chart covers');
  checkCells(fields.get("categories"), args);
  if (series.kind === "ArrayExpr") {
    if (!series.items.length) fail("a chart has at least one series", series.pos, USAGE);
    if (type === "pie" && series.items.length > 1) fail("a pie chart has one series", series.pos, 'type: "doughnut" shows several ones');
    for (const { value } of series.items) if (value.kind === "ObjectExpr") {
      const given = fieldsOf(value);
      if (!given.has("values")) fail("a series has its values", value.pos, '{ name: "2026", values: "B2:B13" }');
      checkCells(given.get("values"), args);
      checkCells(given.get("categories"), args);
    }
  }
  return args.fallible(`add_chart(${args.options(chart)})`);
}

/** "B2:B13", or "Data!B2:B13": one column or one row. */
function checkCells(e: Expr | undefined, args: ChartArgs): void {
  const given = text(e);
  if (given === undefined) return;
  const range = given.slice(given.lastIndexOf("!") + 1), places = range.replaceAll("$", "").split(":"), [from, to = from] = places;
  if (!args.isRange(range)) fail(`\`${given}\` is not a range of cells`, e!.pos, '"B2:B13", or "Data!B2:B13" in another sheet');
  if (from!.replace(/\d+/, "") !== to!.replace(/\d+/, "") && from!.replace(/\D+/, "") !== to!.replace(/\D+/, "")) fail("the cells of a series are in one column or in one row", e!.pos, '"B2:B13"');
}
