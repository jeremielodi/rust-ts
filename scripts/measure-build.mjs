// Run after npm run build. Each profile starts with a fresh output path.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const dir = mkdtempSync(join(tmpdir(), "rust-ts-timing-"));
try {
  for (const example of ["loops", "inventory"]) {
    for (const profile of ["dev", "release"]) {
      const args = ["dist/index.js", "run", `examples/${example}.ts`, "-o", join(dir, example + profile)];
      if (profile === "dev") args.push("--dev");
      const run = () => {
        const start = performance.now();
        execFileSync(process.execPath, args);
        return Math.round(performance.now() - start);
      };
      const cold = run();
      const cached = [run(), run(), run()].sort((a, b) => a - b)[1];
      console.log(`${example} ${profile}: cold ${cold} ms, cached median ${cached} ms`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
