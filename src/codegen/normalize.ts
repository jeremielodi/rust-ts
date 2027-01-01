// text.normalize(form): the Unicode forms of a text, on the unicode-normalization crate.
//
//   name.normalize()                                  →  crate::rust_ts_normalize_nfc(&name)
//   name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")  →  the text without its accents
import type { CallExpr, MemberExpr } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { regexText } from "./regex.js";

const FORMS = ["NFC", "NFD", "NFKC", "NFKD"];

/** The form is known when compiling: one function for each. */
export function emitNormalize(e: CallExpr, c: MemberExpr, ctx: Ctx): string {
  const [form] = e.args;
  const none = !form || (form.kind === "Identifier" && (form.name === "undefined" || form.name === "None"));
  if (e.args.length > 1 || (!none && (form.kind !== "Literal" || form.litKind !== "string")))
    fail("normalize takes the name of a form", e.pos, `text.normalize("NFD"), with ${FORMS.join(", ")}`);
  const name = none ? "NFC" : String((form as { value: unknown }).value);
  if (!FORMS.includes(name)) fail(`The normalization form should be one of ${FORMS.join(", ")}.`, form!.pos);
  ctx.features.add("normalization");
  return `crate::rust_ts_normalize_${name.toLowerCase()}(${regexText(c.object, ctx)})`;
}

/** The functions of rust_ts/normalize.rs that the program calls. */
export function normalizeRuntime(rust: string): string | undefined {
  const parts = FORMS.map(f => f.toLowerCase()).filter(f => new RegExp(`\\brust_ts_normalize_${f}\\b`).test(rust)).map(f => `
/// text.normalize("${f.toUpperCase()}")
pub fn rust_ts_normalize_${f}(text: &str) -> String {
    // A text of ASCII characters is the same in every form.
    if text.is_ascii() {
        return text.to_owned();
    }
    text.${f}().collect()
}`);
  return parts.length ? "use unicode_normalization::UnicodeNormalization;\n" + parts.join("\n") : undefined;
}
