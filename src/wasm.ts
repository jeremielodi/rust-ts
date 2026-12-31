import type { Program, TypeNode } from "./ast.js";
import { rustName } from "./codegen/context.js";

const scalars = new Map(Object.entries({
  number: "i32", int: "i32", long: "i64", short: "i16", byte: "u8",
  float: "f32", double: "f64", boolean: "bool", bool: "bool", void: "()",
}));

export function wasmBindings(program: Program, rust = "") {
  const wrappers: string[] = [];
  const methods: string[] = [];
  for (const fn of program.body) {
    if (fn.kind !== "FnDecl") {
      if (["InterfaceDecl", "ClassDecl", "EnumDecl", "UnionDecl", "KindDecl"].includes(fn.kind)) continue;
      throw new Error("WebAssembly does not run top-level statements");
    }
    if (fn.name === "main") throw new Error("WebAssembly libraries cannot have a main function");
    if (!fn.exported) continue;
    if (fn.async || fn.generator || fn.typeParams?.length ||
        fn.params.some(p => p.optional || p.defaultValue || p.rest))
      throw new Error("unsupported WebAssembly export: " + fn.name);
    const scalar = (node?: TypeNode) => {
      const type = node?.kind === "TypeRef" && scalars.get(node.name);
      if (!type) throw new Error("WebAssembly requires explicit numeric, boolean or void types on " + fn.name);
      return type;
    };
    const result = scalar(fn.returnType);
    if (new RegExp(`\\bfn ${rustName(fn.name)}\\([^{]*-> Result<`).test(rust))
      throw new Error(`the errors of the WebAssembly export ${fn.name} reach a try/catch: throw them from another function that it calls`);
    const types = fn.params.map(p => scalar(p.type));
    const names = types.map((_, i) => "a" + i);
    const params = types.map((t, i) => names[i] + ": " + (t === "bool" ? "i32" : t));
    const args = types.map((t, i) => names[i] + (t === "bool" ? " != 0" : ""));
    const symbol = "rust_ts_export_" + wrappers.length;
    wrappers.push(`#[no_mangle]
pub extern "C" fn ${symbol}(${params.join(", ")}) -> ${result} {
    ${rustName(fn.name)}(${args.join(", ")})
}`);
    const inputs = types.map((t, i) => t === "bool" ? `Number(Boolean(${names[i]}))` : names[i]);
    const call = `instance.exports.${symbol}(${inputs.join(", ")})`;
    methods.push(`    [${JSON.stringify(fn.name)}]: (${names.join(", ")}) => ${result === "bool" ? "Boolean(" + call + ")" : call}`);
  }
  if (!methods.length) throw new Error("WebAssembly needs at least one exported function");
  return {
    rust: "\n" + wrappers.join("\n") + "\n",
    js: `export async function instantiate(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes);
  return {
${methods.join(",\n")}
  };
}
`,
  };
}
