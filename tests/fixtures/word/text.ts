// Runs, paragraphs, tabs, borders, frames, styles.
import { writeFileSync } from "node:fs";
import { AlignmentType, Bookmark, BorderStyle, CarriageReturn, ColumnBreak, Document, EmphasisMarkType, EndnoteReferenceRun, FootnoteReferenceRun, FrameAnchorType, HeadingLevel, HeightRule, HighlightColor, HorizontalPositionAlign, InternalHyperlink, LeaderType, LineRuleType, NoBreakHyphen, Packer, Paragraph, ShadingType, SoftHyphen, Tab, TabStopPosition, TabStopType, TextEffect, TextRun, UnderlineType, VerticalPositionAlign, convertInchesToTwip, convertMillimetersToTwip, type IParagraphOptions, type IRunOptions, type ISectionOptions, type ParagraphChild } from "docx";

const look: IRunOptions = { bold: true, italics: true, color: "#00FF00" };
const strong: IRunOptions = { ...look, bold: false, size: "14pt" };
const inches = 1.27;
const big = process.argv.length > 99;

function run(text: string, more: IRunOptions): TextRun {
  return new TextRun({ text, ...more, ...(big && { size: 90 }) });
}

function para(options: IParagraphOptions): Paragraph {
  return new Paragraph(options);
}

let children: ParagraphChild[] = [];
for (let i = 0; i < 3; i++) children.push(new TextRun({ text: `part ${i} `, allCaps: i === 1, smallCaps: i === 2 }));
children.push(new InternalHyperlink({ anchor: "here", tooltip: "Go", children: [new TextRun("there")] }));

const first: ISectionOptions = {
  children: [
    new Paragraph({
      // A run of each look
      children: [
        run("one", look), run("two", strong), run("three", { underline: {} }),
        new TextRun({ text: "u", underline: { type: UnderlineType.WAVE, color: "990011" } }),
        new TextRun({ text: "marks", emphasisMark: { type: EmphasisMarkType.DOT }, strike: true }),
        new TextRun({ text: "double", doubleStrike: true, subScript: true }),
        new TextRun({ text: "sup", superScript: true, noProof: true, vanish: false }),
        new TextRun({ text: "font", font: { name: "Georgia", hint: "eastAsia" }, kern: 20, position: "3pt", scale: 120 }),
        new TextRun({ text: "set", font: { ascii: "Arial", hAnsi: "Calibri" }, characterSpacing: 40.7, size: 21.9 }),
        new TextRun({ text: "theme", font: { theme: "headings" }, color: { theme: "accent1", lighter: 40 } }),
        new TextRun({ text: "dark", color: { theme: "accent6", darker: 25 }, sizeComplexScript: 30 }),
        new TextRun({ text: "shade", shading: { type: ShadingType.REVERSE_DIAGONAL_STRIPE, color: "00FFFF", fill: "FF0000" }, highlight: HighlightColor.YELLOW }),
        new TextRun({ text: "box", border: { style: BorderStyle.DOUBLE, size: 4, space: 1, color: "auto" }, effect: TextEffect.SPARKLE, rightToLeft: true, complexScript: true }),
        new TextRun({ text: "lang", language: { value: "fr-FR", eastAsia: "zh-CN", bidirectional: "ar-SA" }, emboss: true, imprint: false, snapToGrid: true, specVanish: true, math: true }),
        new TextRun({ text: "lines\nof\r\ntext", break: 2 }),
        new TextRun({ children: [new Tab(), "after a tab", new SoftHyphen(), new NoBreakHyphen(), new CarriageReturn(), " & <end> \"quoted\" 'x' \t"] }),
        new TextRun(""), new ColumnBreak(),
      ],
    }),
    new Paragraph({ children }),
    new Paragraph({ children: [new Bookmark({ id: "here", children: [new TextRun("target")] }), new TextRun({ text: " styled", style: "Mine" })] }),
    new Paragraph(""),
    new Paragraph("plain & simple"),
    para({ text: "heading", heading: HeadingLevel.TITLE, pageBreakBefore: true, keepNext: true, keepLines: true, outlineLevel: 2, widowControl: false }),
    para({ text: "spacing", spacing: { before: 100, after: 200.9, line: 360, lineRule: LineRuleType.AT_LEAST, beforeAutoSpacing: true, afterAutoSpacing: false }, contextualSpacing: true }),
    para({ text: "indent", indent: { left: convertInchesToTwip(0.5), right: convertInchesToTwip(inches), hanging: convertMillimetersToTwip(10), firstLine: "1.5cm" }, alignment: AlignmentType.JUSTIFIED }),
    para({ text: "start", indent: { start: 20, end: "2.50mm", firstLineChars: 3 }, bidirectional: true }),
    para({ text: "a\tb", tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX, leader: LeaderType.DOT }, { type: TabStopType.CENTER, position: 2000 }] }),
    para({ text: "tabs", rightTabStop: 9000, leftTabStop: 300, suppressLineNumbers: true, wordWrap: true, overflowPunctuation: true, autoSpaceLatinAndEastAsianText: true, autoSpaceEastAsianText: false }),
    para({ text: "rule", thematicBreak: true }),
    para({ text: "borders", border: { top: { style: BorderStyle.SINGLE, size: 6, space: 2, color: "auto" }, left: { style: BorderStyle.DASHED, color: "FF0000", size: 3 }, between: { style: BorderStyle.NONE } }, shading: { fill: "EEEEEE" } }),
    para({ text: "frame", frame: { type: "absolute", position: { x: 1000, y: 3000 }, width: 4000, height: 1000, anchor: { horizontal: FrameAnchorType.MARGIN, vertical: FrameAnchorType.PAGE }, space: { horizontal: 100, vertical: 50 }, rule: HeightRule.EXACT, lines: 2, anchorLock: true } }),
    para({ text: "frame 2", frame: { type: "alignment", width: 400, height: 100, anchor: { horizontal: FrameAnchorType.TEXT, vertical: FrameAnchorType.MARGIN }, alignment: { x: HorizontalPositionAlign.CENTER, y: VerticalPositionAlign.TOP } } }),
    para({ text: "mark", run: { bold: true, color: "FF0000" }, style: "MyPara", bullet: { level: 3 } }),
    new Paragraph({ children: [new TextRun("note"), new FootnoteReferenceRun(1), new TextRun("and"), new FootnoteReferenceRun(2), new EndnoteReferenceRun(1), new FootnoteReferenceRun({ children: [new Paragraph("its own note")] })] }),
  ],
};

const doc = new Document({
  title: "Title & co", subject: "S", creator: "C", keywords: "a, b", description: "D", lastModifiedBy: "L", revision: 7,
  customProperties: [{ name: "Ref", value: "42" }, { name: "ref", value: "43" }, { name: "Other", value: "<x>" }],
  background: { color: "C45911" }, features: { updateFields: true, trackRevisions: false }, compatibility: { version: 15 }, evenAndOddHeaderAndFooters: true, defaultTabStop: 708,
  hyphenation: { autoHyphenation: true, hyphenationZone: 100, consecutiveHyphenLimit: 2, doNotHyphenateCaps: true },
  footnotes: { 1: { children: [new Paragraph("First note"), new Paragraph("again")] }, 2: { children: [new Paragraph({ children: [new TextRun({ text: "Second", bold: true })] })] } },
  endnotes: { 1: { children: [new Paragraph("End note")] } },
  styles: {
    default: { document: { run: { font: "Calibri", size: 22 }, paragraph: { spacing: { line: 276 } } }, heading1: { run: { size: 40, bold: true }, paragraph: { spacing: { after: 120 } } }, title: { run: { color: "FF0000" } }, listParagraph: { run: { color: "00FF00" } }, hyperlink: { run: { color: "0000EE" } } },
    paragraphStyles: [{ id: "MyPara", name: "My Para", basedOn: "Normal", next: "Normal", link: "Mine", quickFormat: true, uiPriority: 99, semiHidden: false, unhideWhenUsed: true, run: { italics: true }, paragraph: { indent: { left: 720 }, alignment: AlignmentType.RIGHT } }],
    characterStyles: [{ id: "Mine", name: "Mine", basedOn: "DefaultParagraphFont", run: { color: "0055AA" } }],
  },
  sections: [first],
});
writeFileSync("text.docx", await Packer.toBuffer(doc));
