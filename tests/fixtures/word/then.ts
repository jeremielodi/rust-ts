// The promise of docx, without await.
import { writeFileSync } from "node:fs";
import { Document, Packer, Paragraph } from "docx";
const doc = new Document({ sections: [{ children: [new Paragraph("Hello")] }] });
Packer.toBuffer(doc).then((buffer) => {
  writeFileSync("then.docx", buffer);
  console.log("written");
});
