import os from "node:os";
import { createHash } from "node:crypto";

console.log(os.platform(), os.arch(), os.type(), os.endianness());
console.log(os.homedir(), os.tmpdir(), os.EOL.length);
console.log(import.meta.dirname);

const hash = createHash("sha256");
hash.update("café ");
console.log(hash.update("🌍").digest("hex"));
console.log(createHash("sha512").update("rust-ts").digest("base64"));
