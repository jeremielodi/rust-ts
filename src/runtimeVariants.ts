// The programs of a folder share rust_ts/ (folders.ts), but a support module depends on what the
// program uses: the fields of its errors, the joins of its Promise.all, the features of its Date.
// Where two programs of one folder need different versions of a module, the first keeps
// rust_ts/error.rs and the next one names its own:
//
//   mod rust_ts {
//       #[path = "error_worker.rs"]
//       pub mod error;
//   }
import { basename, dirname, join } from "node:path";

interface Program { rs: string; rust: string; files: { name: string; path: string; code: string }[] }

export function separateRuntimes(programs: Program[]): void {
  const written = new Map<string, string>();
  for (const program of programs) {
    const own = basename(program.rs, ".rs").replace(/\W/g, "_");
    for (const file of program.files) {
      if (file.path !== `rust_ts/${file.name}.rs`) continue;
      const at = (path: string) => join(dirname(program.rs), path);
      const line = `\n    pub mod ${file.name};\n`;
      if (written.has(at(file.path)) && written.get(at(file.path)) !== file.code && program.rust.includes(line)) {
        file.path = `rust_ts/${file.name}_${own}.rs`;
        program.rust = program.rust.replace(line, `\n    #[path = "${file.name}_${own}.rs"]${line}`);
      }
      written.set(at(file.path), file.code);
    }
  }
}
