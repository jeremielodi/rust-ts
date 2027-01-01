// More of the less used options, each alone.
import { writeFileSync } from "node:fs";
import { AlignmentType, BorderStyle, Document, EndnoteReferenceRun, FootnoteReferenceRun, Footer, Header, HeadingLevel, InternalHyperlink, Bookmark, LineRuleType, PageTextDirectionType, Packer, Paragraph, ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, ExternalHyperlink, ImageRun, WidthType, TableLayoutType, type IStylesOptions, type ITableCellOptions, type IBorderOptions } from "docx";

const thin: IBorderOptions = { style: BorderStyle.SINGLE, size: 1, color: "808080" };
const all = { top: thin, bottom: thin, left: thin, right: thin };
const styles: IStylesOptions = {
  default: {
    heading2: { run: { color: { theme: "accent2", darker: 50 }, allCaps: true } }, heading3: { paragraph: { numbering: { reference: "h", level: 1 } } }, heading6: {}, strong: { run: { bold: true } },
    caption: { run: { size: 18 } }, bibliography: {}, footnoteReference: { run: { superScript: true } }, footnoteText: { run: { size: 16 } }, footnoteTextChar: {}, endnoteReference: {}, endnoteText: {}, endnoteTextChar: {}, lineNumber: { run: { color: "FF00FF" } },
  },
  paragraphStyles: [{ id: "Cell", name: "Cell", run: { size: 18 } }, { id: "Heading4", name: "my heading", basedOn: "Heading1" }],
};
function cell(text: string, more: Omit<ITableCellOptions, "children">): TableCell { return new TableCell({ ...more, borders: all, children: [new Paragraph({ text, style: "Cell" })] }); }

const shared = new Paragraph({ text: "twice", bullet: { level: 1 } });
const note = new FootnoteReferenceRun({ children: [new Paragraph({ children: [new TextRun("shared note "), new ExternalHyperlink({ link: "https://a.b/c#part", children: [new TextRun("out")] })] }), new Paragraph("2")] });
const values = ["é", "ü", "日本", "😀", "a\u0001b", "tab\there"];
const rows: TableRow[] = values.map((v, i) => new TableRow({ children: [cell(v, {}), cell(String(i), { shading: { type: ShadingType.PERCENT_10, fill: i % 2 ? "FFFFFF" : "EEEEEE" }, width: { size: 20, type: WidthType.PERCENTAGE } })] }));

const doc = new Document({
  styles, compatabilityModeVersion: 12, features: { trackRevisions: true },
  numbering: { config: [{ reference: "h", levels: [{ level: 0, text: "%1" }, { level: 1, format: "decimalZero", text: "%1.%2", alignment: AlignmentType.END }] }] },
  sections: [
    { headers: { first: new Header({ children: [new Paragraph({ children: [new Bookmark({ id: "top", children: [new TextRun("T")] })] })] }) }, properties: { page: { textDirection: PageTextDirectionType.TOP_TO_BOTTOM_RIGHT_TO_LEFT }, bidirectional: true },
      children: [new TableOfContents(), shared, shared, new Paragraph({ children: [note, note, new EndnoteReferenceRun({ children: [new Paragraph("e")] })] }),
        new Paragraph({ text: "H2 & co", heading: HeadingLevel.HEADING_2 }), new Paragraph({ children: [new TextRun("Split "), new TextRun({ text: "heading", bold: true }), new Bookmark({ id: "b", children: [new TextRun(" end")] })], heading: HeadingLevel.HEADING_3 }),
        new Table({ rows, width: { size: "80%", type: WidthType.PERCENTAGE }, layout: TableLayoutType.AUTOFIT }), new Table({ rows, style: "Cell" }),
        new Paragraph({ children: [new InternalHyperlink({ anchor: "top", children: [new ImageRun({ type: "gif", data: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"), transformation: { width: 33.4, height: 7 } })] })] }),
        new Paragraph({ text: "last", spacing: { line: 200, lineRule: LineRuleType.EXACT } })] },
    { children: [new Table({ rows })], footers: { even: new Footer({ children: [shared] }) } },
    { children: [shared], properties: {} },
  ],
});
writeFileSync("notes.docx", await Packer.toBuffer(doc));
console.log((await Packer.toBase64String(doc)).startsWith("UEsD"));
