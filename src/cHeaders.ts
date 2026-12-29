// A deliberately small C prototype grammar. Never guess a typedef or skip a directive.
const names = new Map(Object.entries({
  void: "void", char: "i8", int: "i32", "unsigned int": "u32",
  float: "f32", double: "f64", size_t: "usize", intptr_t: "isize", uintptr_t: "usize",
  int8_t: "i8", int16_t: "i16", int32_t: "i32", int64_t: "i64",
  uint8_t: "u8", uint16_t: "u16", uint32_t: "u32", uint64_t: "u64",
}));

export function cDeclarations(header: string): string {
  const source = header.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ")
    .replace(/^[ \t]*#[ \t]*(?:pragma\s+once|include\s*<(?:stdint|stddef)\.h>)[ \t]*\r?$/gm, "");
  const tokens = source.match(/[A-Za-z_]\w*|\S/g) ?? [];
  let i = 0;
  const error = (reason: string): never => {
    throw new Error(reason + " near " + (tokens.slice(i, i + 5).join(" ") || "end of header"));
  };
  const take = (word: string) => {
    if (tokens[i] !== word) return false;
    i++;
    return true;
  };
  const need = (word: string) => { if (!take(word)) error("expected " + word); };
  const identifier = () => /^[A-Za-z_]\w*$/.test(tokens[i] ?? "") &&
    !/^(?:long|short|int|char|double|float|signed|unsigned|const|volatile|restrict|void)$/.test(tokens[i]!);
  function type(): string {
    const constant = take("const");
    const raw = take("unsigned") ? "unsigned int" : tokens[i++]!;
    if (raw === "unsigned int") need("int");
    const t = names.get(raw) ?? error("unsupported C type " + raw);
    if (take("*")) {
      if (t === "void") error("opaque pointers require a manual binding");
      return (constant ? "Ptr" : "MutPtr") + "<" + t + ">";
    }
    if (raw === "char") error("use int8_t or uint8_t for scalar char");
    return t;
  }
  function parameters(callback = false): string {
    need("(");
    if (tokens[i] === "void" && tokens[i + 1] === ")") { i += 2; return ""; }
    const params: string[] = [];
    do {
      let t = type();
      if (!callback && take("(")) {
        need("*");
        if (identifier()) i++;
        need(")");
        t = "(" + parameters(true) + ") => " + t;
      } else {
        if (t === "void") error("invalid void parameter");
        if (identifier()) i++;
      }
      params.push("arg" + params.length + ": " + t);
    } while (take(","));
    need(")");
    return params.join(", ");
  }
  const declarations = new Map<string, string>();
  while (i < tokens.length) {
    take("extern");
    const result = type();
    if (!identifier()) error("expected a function name");
    const name = tokens[i++]!;
    const declaration = '/** @extern("C") */\ndeclare function ' + name + "(" + parameters() + "): " + result + ";\n";
    need(";");
    if (declarations.has(name) && declarations.get(name) !== declaration) error("conflicting declarations for " + name);
    declarations.set(name, declaration);
  }
  if (!declarations.size) error("no C prototypes");
  return [...declarations.values()].join("\n");
}
