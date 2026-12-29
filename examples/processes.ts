// The child reads stdin to EOF and writes to both output streams.
const result: ProcessOutput = runProcess("node", [
  "-e",
  "const text = require('node:fs').readFileSync(0, 'utf8'); process.stdout.write(text.toUpperCase()); process.stderr.write(process.argv[1]); process.exitCode = 7;",
  "two words & more",
], "café");
console.log(result.status, result.ok);
console.log(result.stdout);
console.log(result.stderr);
