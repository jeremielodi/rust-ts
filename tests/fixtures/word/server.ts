// A Word file in the reply of a route.
import express, { type Request, type Response } from "express";
import { Document, Packer, Paragraph, TextRun, type IRunOptions } from "docx";
const app = express();
const look: IRunOptions = { bold: true };
app.get("/report/:name", async (req: Request, res: Response) => {
  const doc = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun({ text: req.params.name, ...look })] })] }] });
  const file = await Packer.toBuffer(doc);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}.docx"`);
  res.send(file);
});
app.listen(Number(process.env.PORT), () => console.log("ready"));
