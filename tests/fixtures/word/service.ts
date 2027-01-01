// The errors of the options, and a small service.
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, type IParagraphOptions, type ISectionOptions, type FileChild } from "docx";

interface Report { title: string; sections: ISectionOptions[]; extra?: Paragraph }

class ReportService {
  private parts: FileChild[] = [];
  add(part: Paragraph): void { this.parts.push(part); }
  addAll(parts: Paragraph[]): void { for (const p of parts) this.parts.push(p); }
  async build(title: string): Promise<Buffer> {
    const doc = new Document({ title, sections: [{ children: this.parts }] });
    return Packer.toBuffer(doc);
  }
  async text(): Promise<string> {
    return await Packer.toBase64String(new Document({ sections: [{ children: [new Paragraph("x")] }] }));
  }
}

function options(text: string, large: boolean): IParagraphOptions {
  return large ? { text, run: { size: 40 } } : { text };
}

async function attempt(name: string, make: () => Document): Promise<void> {
  try {
    const file = await Packer.toBuffer(make());
    console.log(name, "ok", file.length > 100);
  } catch (e) {
    console.log(name, (e as Error).message);
  }
}

async function main(): Promise<void> {
  let service = new ReportService();
  service.add(new Paragraph(options("a", true)));
  service.addAll(["b", "c"].map(t => new Paragraph(options(t, false))));
  const file = await service.build("R");
  console.log(file.length > 1000, file.subarray(0, 2).toString());
  console.log((await service.text()).slice(0, 4));
  const report: Report = { title: "x", sections: [{ children: [new Paragraph("1")] }, { children: [] }] };
  console.log(report.title, report.sections.length, report.extra === undefined);
  const color = process.argv.length > 50 ? "FF0000" : "red";
  const size = process.argv.length > 50 ? 1 : 1 / Number("0");
  const columns = [1, 2, 3];
  await attempt("color", () => new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun({ text: "x", color })] })] }] }));
  await attempt("size", () => new Document({ sections: [{ children: [new Paragraph({ text: "x", indent: { left: size } })] }] }));
  await attempt("list", () => new Document({ sections: [{ children: [new Paragraph({ text: "x", numbering: { reference: "none", level: 0 } })] }] }));
  await attempt("level", () => new Document({ sections: [{ children: [new Paragraph({ text: "x", bullet: { level: 12 } })] }] }));
  await attempt("table", () => new Document({ sections: [{ children: [new Table({ rows: columns.map(n => new TableRow({ children: [new TableCell({ children: [new Paragraph(`${n}`)] })] })) })] }] }));
  await attempt("empty", () => new Document({ sections: [] }));
}
