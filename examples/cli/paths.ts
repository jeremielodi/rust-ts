import { basename, dirname, extname, isAbsolute, join, normalize, resolve } from "node:path";

const args = process.argv.slice(2);
console.log("arguments", args.length);
for (const arg of args) {
  const full = resolve(arg);
  console.log(basename(arg), extname(arg));
  console.log(dirname(full), isAbsolute(full));
  console.log(normalize(arg), join("output", basename(arg)));
}
