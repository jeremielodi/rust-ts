import type { OxcError } from "oxc-parser";
import { CompileError } from "./diagnostics.js";

/** Translate syntax failures at the offending span, before lowering the AST. */
export function syntaxError(source: string, error: OxcError): CompileError {
  const pos = error.labels[0]?.start ?? 0;
  const message = error.message;
  const fail = (text: string, hint?: string) => new CompileError(text, pos, hint);
  const duplicate = /^Identifier (`[^`]+`) has already been declared/.exec(message);
  if (duplicate) return new CompileError("identifier already declared: " + duplicate[1], error.labels[1]?.start ?? pos,
    "rename the second declaration or use an assignment");
  if (message.startsWith("Illegal break")) return fail("break requires a loop");
  if (message.startsWith("Illegal continue")) return fail("continue requires a loop");
  if (message.startsWith("Multiple constructor")) return fail("only one constructor per class");
  if (message.includes("required parameter cannot follow")) return fail("a required parameter must come before optional parameters");
  if (message.includes("Unterminated string")) return fail("unterminated string");
  if (message.includes("Unterminated template")) return fail("unterminated template string");
  if (message.includes("Unterminated multiline comment")) return fail("unterminated comment", "add */");
  if (message.includes("coalesce")) return fail("use parentheses to combine ?? with && or ||");
  if (message.includes("return") && message.includes("function body")) return fail("return must be inside a function");
  if (message.includes("only allowed within async functions"))
    return fail(`${message.startsWith("`for await`") ? "for await" : "await"} requires an async function`,
      "async function name(): Promise<void> { ... }");
  const before = source.slice(0, pos);
  if (before.lastIndexOf("${") > before.lastIndexOf("}"))
    return fail("invalid or unterminated interpolation", "write an expression, then close it with }");
  const start = Math.max(before.lastIndexOf("\n"), before.lastIndexOf(";"), before.lastIndexOf("{")) + 1;
  const line = source.slice(start).split(/[\r\n]/, 1)[0]!.trimStart();
  if (/^pub\s/.test(line)) return fail("pub is not TypeScript", "use export");
  if (/^let\s+mut\s+\w/.test(line)) return fail("let mut is not TypeScript", "write just `let`");
  if (/\bmatch\s*\(/.test(line)) return fail("invalid match syntax", "match(value, { Ok: (v) => ..., Err: (e) => ... })");
  // Suggestions for C-style declarations only run after an actual syntax error.
  const param = /[(,]\s*([\w$]+)\s+([\w$]+)\s*[,)]/.exec(line);
  const decl = /^([\w$]+(?:<[^;(){}]+>)?(?:\[\])*)\s+([\w$]+)\s*([=(;])/.exec(line);
  const cStyle = "C-style syntax (`Type name`) is not TypeScript";
  if (param) return fail(cStyle, `write ${param[2]}: ${param[1]}`);
  if (decl && !/^(let|const|var|function|class|interface|return|export|import)$/.test(decl[1]!)) {
    const type = decl[1]!.replace(/\s/g, "");
    const name = decl[2];
    const member = /(?:class|interface)\s+\w+[^{}]*\{[^{}]*$/.test(before);
    const hint = decl[3] === "("
      ? member ? `${name}(...): ${type}` : `function ${name}(a: int): ${type}`
      : member ? `${name}: ${type};` : `let ${name}: ${type} = ...;`;
    return fail(cStyle, "write " + hint);
  }
  if (message.includes("semicolon")) return fail("';' expected", "end the statement or start a new line");
  const expected = /^Expected `([^`]+)`/.exec(message);
  if (expected) return fail(`'${expected[1]}' expected`);
  const token = source.slice(pos, error.labels[0]?.end ?? pos);
  return fail(token ? `invalid TypeScript syntax near ${JSON.stringify(token)}` : "invalid TypeScript syntax",
    "check the delimiters and expressions at this location");
}
