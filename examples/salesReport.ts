// Run:  rust-ts run examples/salesReport.ts
// Node: npx tsx --import ./prelude/node.mjs examples/salesReport.ts
// A Word file with the API of docx: a title, a numbered list, a table, a header and page numbers.
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, LevelFormat, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType, convertMillimetersToTwip, type IRunOptions } from "docx";

interface Sale {
  product: string;
  quantity: double;
  price: double;
}

const BLUE = "1F4E78";
const total: IRunOptions = { bold: true, color: BLUE };

function cell(text: string, width: int, look: IRunOptions, right = false): TableCell {
  return new TableCell({
    width: { size: width, type: WidthType.PERCENTAGE },
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text, ...look })] })],
  });
}

function salesTable(sales: Sale[]): Table {
  const sum = sales.reduce((s, sale) => s + sale.quantity * sale.price, 0);
  const line = { style: BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
  const title = (text: string) => new TableCell({
    shading: { type: ShadingType.CLEAR, fill: BLUE },
    children: [new Paragraph({ children: [new TextRun({ text, bold: true, color: "FFFFFF" })] })],
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
    rows: [
      new TableRow({ tableHeader: true, children: ["Product", "Quantity", "Amount"].map(title) }),
      ...sales.map(s => new TableRow({
        cantSplit: true,
        children: [cell(s.product, 50, {}), cell(`${s.quantity}`, 20, {}, true), cell((s.quantity * s.price).toFixed(2), 30, {}, true)],
      })),
      new TableRow({ children: [cell("Total", 50, total), cell("", 20, {}), cell(sum.toFixed(2), 30, total, true)] }),
    ],
  });
}

async function main(): Promise<void> {
  const sales: Sale[] = [
    { product: "Notebook", quantity: 4, price: 3.5 },
    { product: "Pen & ink", quantity: 10, price: 1.25 },
  ];
  const doc = new Document({
    title: "Sales report",
    creator: "rust-ts",
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    numbering: {
      config: [{ reference: "steps", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }],
    },
    sections: [{
      properties: { page: { margin: { top: convertMillimetersToTwip(20), bottom: convertMillimetersToTwip(20) } } },
      headers: { default: new Header({ children: [new Paragraph({ text: "Sales report", alignment: AlignmentType.RIGHT })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ["Page ", PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES] })] })] }) },
      children: [
        new Paragraph({ text: "Sales of January", heading: HeadingLevel.HEADING_1, spacing: { after: 200 } }),
        salesTable(sales),
        new Paragraph({ text: "Next steps", heading: HeadingLevel.HEADING_2, spacing: { before: 400 } }),
        ...["Call the customers", "Order more paper"].map(text => new Paragraph({ text, numbering: { reference: "steps", level: 0 } })),
      ],
    }],
  });
  const file = await Packer.toBuffer(doc);
  writeFileSync(join(tmpdir(), "rust-ts-sales.docx"), file);
  console.log(file.length > 1000 ? "the report is in the temporary folder: rust-ts-sales.docx" : "the file is too small");
}
