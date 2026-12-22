import type { ImportDecl } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { BOOL, STRING } from "./types.js";

const functions = new Set(["basename", "dirname", "extname", "isAbsolute", "join", "normalize", "resolve"]);
export const variadicPath = (name: string) => name === "join" || name === "resolve";

export function pathSignature(name: string, count: number): FnSig {
  return { ret: name === "isAbsolute" ? BOOL : STRING,
    params: Array.from({ length: variadicPath(name) ? count : 1 },
      (_, i) => ({ name: "path" + i, ty: STRING, mode: "ref" as const })) };
}

export function bindPath(imp: ImportDecl, ctx: Ctx, reserved: Set<string>): void {
  for (const b of imp.bindings) {
    if (!functions.has(b.name)) fail("unsupported node:path function " + b.name, b.pos);
    if (b.typeOnly) fail("a path function cannot be imported as a type", b.pos);
    if (!ctx.unbound(b.local)) fail("duplicate import " + b.local, b.pos);
    let rust = rustName(b.local);
    while (reserved.has(rust)) rust += "_";
    reserved.add(rust);
    ctx.fns.set(b.local, pathSignature(b.name, 0));
    ctx.importedFns.set(b.local, { name: b.name, source: "node:path", rust });
  }
}

// Node path operations are lexical. They must work for paths that do not exist.
export function pathHelper(name: string, rust: string): string {
  const input = variadicPath(name) ? "parts: &[&str]" : "path: &str";
  const head = `fn ${rust}(${input}) -> ${name === "isAbsolute" ? "bool" : "String"} {`;
  if (name === "isAbsolute") return `${head}
    std::path::Path::new(path).has_root()
}`;
  if (name === "basename" || name === "extname" || name === "dirname") {
    const prefix = `${head}
    let drive = if cfg!(windows) && path.as_bytes().get(1) == Some(&b':') && path.as_bytes()[0].is_ascii_alphabetic() { 2 } else { 0 };
    let tail = &path[drive..];
    let trimmed = tail.trim_end_matches(std::path::is_separator);`;
    if (name === "dirname") return `${prefix}
    if let Some(i) = trimmed.rfind(std::path::is_separator) {
        if let Some(std::path::Component::Prefix(p)) = std::path::Path::new(path).components().next() {
            if matches!(p.kind(), std::path::Prefix::UNC(_, _)) {
                let n = p.as_os_str().len();
                if i <= n { return path[..if i == n { n + 1 } else { path.len() }].to_owned(); }
            }
        }
        if !cfg!(windows) && i == 1 && path.starts_with("//") { return "//".to_owned(); }
        return path[..drive + i.max(1)].to_owned();
    }
    if tail.starts_with(std::path::is_separator) { return path[..drive + 1].to_owned(); }
    if drive > 0 { path[..drive].to_owned() } else { ".".to_owned() }
}`;
    const base = `${prefix}
    let base = trimmed.rsplit(std::path::is_separator).next().unwrap_or("");`;
    return name === "basename" ? `${base}
    base.to_owned()
}` : `${base}
    match base.rfind('.') {
        Some(i) if i > 0 && base != ".." => base[i..].to_owned(),
        _ => String::new(),
    }
}`;
  }
  const start = name === "resolve" ? `let mut input = std::env::current_dir().expect("current directory");
    for part in parts { if !part.is_empty() { input.push(part); } }` : name === "join"
    ? `let joined = parts.iter().copied().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(std::path::MAIN_SEPARATOR_STR);
    let input = std::path::Path::new(&joined);`
    : "let input = std::path::Path::new(path);";
  return `${head}
    use std::path::{Component, PathBuf};
    ${start}
    let mut result = PathBuf::new();
    for component in input.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir if result.file_name().is_some() => { result.pop(); }
            Component::ParentDir if result.has_root() => {}
            Component::RootDir => result.push(std::path::MAIN_SEPARATOR_STR),
            _ => result.push(component),
        }
    }
    if result.as_os_str().is_empty() { result.push("."); }${name === "resolve" ? "" : `
    if input.to_string_lossy().ends_with(std::path::is_separator) && !result.to_string_lossy().ends_with(std::path::is_separator) {
        result.push("");
    }`}
    let text = result.to_string_lossy();
    if cfg!(windows) { text.replace('/', std::path::MAIN_SEPARATOR_STR) } else { text.into_owned() }
}`;
}
