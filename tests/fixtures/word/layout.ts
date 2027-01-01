// Tables, lists, images, sections, a table of contents.
import { writeFileSync } from "node:fs";
import { AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, HeightRule, HorizontalPositionAlign, HorizontalPositionRelativeFrom, ImageRun, LevelFormat, LevelSuffix, LineNumberRestartFormat, NumberFormat, OverlapType, Packer, PageBorderDisplay, PageBorderOffsetFrom, PageBreak, PageNumber, PageNumberSeparator, PageOrientation, Paragraph, RelativeHorizontalPosition, RelativeVerticalPosition, SectionType, StyleLevel, Table, TableAnchorType, TableBorders, TableCell, TableLayoutType, TableOfContents, TableRow, TextDirection, TextRun, TextWrappingSide, TextWrappingType, VerticalAlignSection, VerticalAlignTable, VerticalMergeType, VerticalPositionAlign, VerticalPositionRelativeFrom, WidthType } from "docx";

type Block = Paragraph | Table | TableOfContents;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const border = { style: BorderStyle.SINGLE, size: 4, color: "AAAAAA" };

let body: Block[] = [new TableOfContents("Summary", { hyperlink: true, headingStyleRange: "1-3", stylesWithLevels: [new StyleLevel("Extra", 1)] })];
for (const title of ["One", "Two", "Three"]) {
  body.push(new Paragraph({ text: title, heading: title === "Two" ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1, pageBreakBefore: title === "Three" }));
  for (let level = 0; level < 4; level++) body.push(new Paragraph({ text: `${title} ${level}`, numbering: { reference: "steps", level, instance: title === "Two" ? 2 : 1 } }));
  body.push(new Paragraph({ text: "dash", numbering: { reference: "dashes", level: 0 } }));
}
body.push(new Table({
  columnWidths: [3000, 2000, 4000], width: { size: 9000, type: WidthType.DXA }, layout: TableLayoutType.FIXED, alignment: AlignmentType.CENTER, indent: { size: 100, type: WidthType.DXA }, margins: { top: 50, bottom: 60, left: 70, right: 80, marginUnitType: WidthType.DXA },
  borders: { top: { style: BorderStyle.DOUBLE, size: 2, color: "FF0000" }, insideVertical: { style: BorderStyle.NONE } }, tableLook: { firstRow: true, noHBand: true }, cellSpacing: { value: 20, type: WidthType.DXA },
  rows: [
    new TableRow({ tableHeader: true, cantSplit: true, height: { value: 600, rule: HeightRule.ATLEAST }, children: [
      new TableCell({ columnSpan: 2, children: [new Paragraph("span 2")], verticalAlign: VerticalAlignTable.CENTER, borders: { top: border, start: { style: BorderStyle.DASHED, size: 1, color: "00FF00" }, diagonalDown: { style: BorderStyle.SINGLE } } }),
      new TableCell({ rowSpan: 2, children: [new Paragraph("tall")], textDirection: TextDirection.BOTTOM_TO_TOP_LEFT_TO_RIGHT, wrapText: false }),
    ] }),
    new TableRow({ children: [new TableCell({ children: [], margins: { top: 10 } }), new TableCell({ width: { size: "50%", type: WidthType.PERCENTAGE }, children: [new Table({ borders: TableBorders.NONE, rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph("inner")] })] })] })] })] }),
    new TableRow({ children: [new TableCell({ verticalMerge: VerticalMergeType.RESTART, children: [new Paragraph("x")] }), new TableCell({ children: [new Paragraph("y")], shading: { fill: "auto" } }), new TableCell({ children: [new Paragraph("z")], width: { size: 12.5, type: WidthType.PERCENTAGE } })] }),
  ],
}));
body.push(new Table({ float: { horizontalAnchor: TableAnchorType.MARGIN, verticalAnchor: TableAnchorType.PAGE, relativeHorizontalPosition: RelativeHorizontalPosition.RIGHT, relativeVerticalPosition: RelativeVerticalPosition.BOTTOM, overlap: OverlapType.NEVER, leftFromText: 100, topFromText: "1cm" }, visuallyRightToLeft: true, rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph("float")] })] })] }));
body.push(new Paragraph({ children: [
  new ImageRun({ type: "png", data: png, transformation: { width: 100, height: 60, rotation: 45, flip: { horizontal: true } }, altText: { title: "t", description: "d & e", name: "n" }, crop: { left: 10, bottom: 5 }, locks: { aspectRatio: false, rotation: true } }),
  new ImageRun({ type: "png", data: png, transformation: { width: 20, height: 20 }, floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 1014400 }, verticalPosition: { align: VerticalPositionAlign.BOTTOM, relative: VerticalPositionRelativeFrom.MARGIN }, wrap: { type: TextWrappingType.SQUARE, side: TextWrappingSide.LARGEST }, margins: { top: 201440, left: 11 }, zIndex: 7, behindDocument: true, allowOverlap: false, lockAnchor: true, layoutInCell: false } }),
  new ImageRun({ type: "png", data: png, transformation: { width: 20, height: 20 }, floating: { horizontalPosition: { align: HorizontalPositionAlign.CENTER }, verticalPosition: { offset: 5 }, wrap: { type: TextWrappingType.TOP_AND_BOTTOM } } }),
  new PageBreak(),
] }));

const pages = new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES_IN_SECTION, " / ", PageNumber.CURRENT_SECTION], bold: true })] })] });
const doc = new Document({
  numbering: { config: [
    { reference: "steps", levels: [0, 1, 2, 3].map(level => ({ level, format: level === 0 ? LevelFormat.UPPER_ROMAN : LevelFormat.LOWER_LETTER, text: `%${level + 1}.`, start: level + 1, suffix: LevelSuffix.SPACE, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 260 } }, run: { bold: level === 0 } } })) },
    { reference: "dashes", levels: [{ level: 0, format: LevelFormat.BULLET, text: "-", isLegalNumberingStyle: true }] },
  ] },
  sections: [
    { children: body, footers: { default: pages, first: new Footer({ children: [] }) }, headers: { default: new Header({ children: [new Paragraph({ children: [new ImageRun({ type: "png", data: png, transformation: { width: 10, height: 10 } })] })] }), even: new Header({ children: [new Paragraph("even"), new Table({ rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph("h")] })] })] })] }) },
      properties: { titlePage: true, page: { size: { orientation: PageOrientation.LANDSCAPE, width: 12240, height: 15840 }, margin: { top: "2cm", left: 700, header: 300, gutter: 10 }, pageNumbers: { start: 3, formatType: NumberFormat.LOWER_ROMAN, separator: PageNumberSeparator.EM_DASH, chapterHeadingLevel: 1 }, borders: { pageBorders: { display: PageBorderDisplay.FIRST_PAGE, offsetFrom: PageBorderOffsetFrom.TEXT }, pageBorderTop: { style: BorderStyle.SINGLE, size: 8, color: "FF0000", space: 24 } } } } },
    { children: [new Paragraph("columns")], footers: { default: pages }, properties: { type: SectionType.CONTINUOUS, column: { count: 2, space: 708, separate: true, equalWidth: true }, lineNumbers: { countBy: 1, start: 2, restart: LineNumberRestartFormat.NEW_SECTION, distance: 100 }, verticalAlign: VerticalAlignSection.CENTER, grid: { linePitch: 300 } } },
    { children: [] },
  ],
});
const file = await Packer.toBuffer(doc);
writeFileSync("layout.docx", file);
