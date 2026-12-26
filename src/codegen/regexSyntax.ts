// Regular expressions: a JavaScript pattern translated at compile time to the syntax of
// the Rust regex crate, so that it matches the same texts.
//
// The crate guarantees a linear time and has no backtracking: lookarounds and
// backreferences have no equivalent and are refused. The rest follows JavaScript:
//   \d \w \b are ASCII, \s is the whitespace of JavaScript, `.` stops at the four line
//   terminators of JavaScript, and the m flag treats \r as a line break too.

export interface Translated {
  /** The pattern given to regex::Regex::new. */
  rust: string;
  global: boolean;
  /** The number of capturing groups. */
  groups: number;
}

/** An unsupported or invalid pattern; `offset` counts from the start of the pattern. */
export class RegexError extends Error {
  constructor(message: string, readonly offset: number, readonly hint?: string) {
    super(message);
  }
}

// \s of JavaScript: the White_Space of Unicode (\s in Rust) with the byte order mark, without U+0085.
const CLASSES = new Map([["d", "0-9"], ["w", "0-9A-Za-z_"], ["s", "\\s\\x{FEFF}--\\x{85}"]]);
const CONTROLS = new Map([["t", "\\t"], ["n", "\\n"], ["r", "\\r"], ["v", "\\x{B}"], ["f", "\\x{C}"]]);
// The characters that the regex crate reads as syntax, outside and inside a class.
const META = "\\.+*?()|[]{}^$";
const CLASS_META = "[]\\^-&~";

const FLAGS = new Map([
  ["y", "the y (sticky) flag is not supported: it depends on lastIndex"],
  ["d", "the d (indices) flag is not supported yet"],
  ["v", "the v (unicodeSets) flag is not supported yet"],
]);

/** One character of a class, or a class escape (\d) that cannot bound a range. */
interface Atom {
  text: string;
  code?: number;
}

export function translateRegex(pattern: string, flags: string): Translated {
  for (const f of flags) {
    const refused = FLAGS.get(f);
    if (refused) throw new RegexError(refused, -1, `remove the ${f} flag`);
  }
  try {
    new RegExp(pattern, flags);
  } catch (err) {
    throw new RegexError((err as Error).message, 0);
  }
  return new Translator(pattern, flags).run();
}

class Translator {
  private i = 0;
  private groups = 0;
  private readonly unicode: boolean;
  private readonly dotAll: boolean;
  /** A pattern with a named group: \k<name> is a backreference there. */
  private readonly named: boolean;

  constructor(private readonly p: string, private readonly flags: string) {
    this.unicode = flags.includes("u");
    this.dotAll = flags.includes("s");
    this.named = /\(\?<[^=!]/.test(p);
  }

  run(): Translated {
    let out = "";
    while (this.i < this.p.length) out += this.term();
    const modes = (this.flags.includes("i") ? "i" : "") + (this.flags.includes("m") ? "mR" : "");
    return { rust: (modes ? `(?${modes})` : "") + out, global: this.flags.includes("g"), groups: this.groups };
  }

  private refuse(message: string, hint?: string): never {
    throw new RegexError(message, this.i, hint);
  }

  private term(): string {
    const p = this.p;
    const c = p[this.i]!;
    switch (c) {
      case "\\": return this.escape(false).text;
      case "[": return this.klass();
      case "(": return this.group();
      case ".":
        this.i++;
        return this.dotAll ? "(?s:.)" : "[^\\n\\r\\x{2028}\\x{2029}]";
      case "{": {
        // a{2,3} is a quantifier; another { is a character (as JavaScript reads it).
        const q = /^\{\d+(?:,\d*)?\}/.exec(p.slice(this.i));
        this.i += q ? q[0].length : 1;
        return q ? q[0] : "\\{";
      }
      case "}": case "]":
        this.i++;
        return "\\" + c;
      case "^": case "$": case "|": case ")": case "*": case "+": case "?":
        this.i++;
        return c;
      default: {
        const code = p.codePointAt(this.i)!;
        this.i += code > 0xffff ? 2 : 1;
        return this.literal(code, false);
      }
    }
  }

  private group(): string {
    const rest = this.p.slice(this.i);
    if (rest.startsWith("(?:")) {
      this.i += 3;
      return "(?:";
    }
    const around = /^\(\?(<?[=!])/.exec(rest);
    if (around) this.refuse(`${around[1]!.startsWith("<") ? "lookbehind" : "lookahead"} (?${around[1]}...) is not supported: the Rust regex crate has no lookaround`,
      "match the surrounding text too and keep the part you need with a group");
    const name = /^\(\?<([^>]*)>/.exec(rest);
    if (name) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name[1]!)) this.refuse(`the group name \`${name[1]}\` is not supported`, "use letters, digits and _");
      this.i += name[0].length;
      this.groups++;
      return `(?P<${name[1]}>`;
    }
    if (rest.startsWith("(?")) this.refuse("pattern modifiers (?i:...) are not supported yet", "use a flag for the whole pattern");
    this.i++;
    this.groups++;
    return "(";
  }

  private klass(): string {
    const p = this.p;
    this.i++;
    const negated = p[this.i] === "^";
    if (negated) this.i++;
    if (p[this.i] === "]") {
      this.i++;
      // [] matches nothing, [^] any character.
      return negated ? "(?s:.)" : "[^\\x{0}-\\x{10FFFF}]";
    }
    let body = "";
    while (p[this.i] !== "]") {
      const a = this.classAtom();
      if (p[this.i] === "-" && p[this.i + 1] !== "]") {
        this.i++;
        const b = this.classAtom();
        // [\d-z]: next to a class escape, the dash is a character (as JavaScript reads it).
        body += a.code !== undefined && b.code !== undefined ? `${a.text}-${b.text}` : `${a.text}\\-${b.text}`;
        continue;
      }
      body += a.text;
    }
    this.i++;
    return `[${negated ? "^" : ""}${body}]`;
  }

  private classAtom(): Atom {
    if (this.p[this.i] === "\\") return this.escape(true);
    const code = this.p.codePointAt(this.i)!;
    this.i += code > 0xffff ? 2 : 1;
    return { text: this.literal(code, true), code };
  }

  /** The escape at `i` (its backslash included). */
  private escape(inClass: boolean): Atom {
    const p = this.p;
    const start = this.i;
    const c = p[this.i + 1]!;
    this.i += 2;
    const char = (code: number): Atom => ({ text: this.literal(code, inClass), code });
    const lower = c.toLowerCase();
    const known = CLASSES.get(lower);
    if (known) {
      // [\s,]: a set operation needs its own class inside another.
      if (c === lower) return { text: inClass && c !== "s" ? known : `[${known}]` };
      return { text: `[^${known}]` };
    }
    const control = CONTROLS.get(c);
    if (control) return { text: control, code: { t: 9, n: 10, r: 13, v: 11, f: 12 }[c as "t"] };
    switch (c) {
      case "b": return inClass ? char(8) : { text: "(?-u:\\b)" };
      case "B": return inClass ? char(66) : { text: "(?-u:\\B)" };
      case "0":
        if (!/[0-9]/.test(p[this.i] ?? "")) return char(0);
        this.i = start;
        return this.refuse("octal escapes are not supported", "write \\x followed by two hexadecimal digits");
      case "k":
        if (!this.unicode && !this.named) return char(107);
        this.i = start;
        return this.refuse("backreferences (\\k<name>) are not supported: the Rust regex crate has no backreferences");
      case "c": {
        const letter = p[this.i] ?? "";
        if (/[A-Za-z]/.test(letter)) {
          this.i++;
          return char(letter.charCodeAt(0) % 32);
        }
        // \c without a letter: a backslash, then c.
        this.i--;
        return char(92);
      }
      case "x": {
        const hex = /^[0-9A-Fa-f]{2}/.exec(p.slice(this.i));
        if (!hex) return char(120);
        this.i += 2;
        return char(parseInt(hex[0], 16));
      }
      case "u": return this.unicodeEscape(inClass, start);
      case "p": case "P": {
        if (!this.unicode) return char(c.charCodeAt(0));
        const end = p.indexOf("}", this.i);
        const name = p.slice(this.i + 1, end);
        this.i = end + 1;
        return { text: `\\${c}{${name}}` };
      }
    }
    if (/[1-9]/.test(c)) {
      this.i = start;
      this.refuse(`backreferences (\\${c}) are not supported: the Rust regex crate has no backreferences`);
    }
    // \/ \. \- ...: the character itself.
    const code = p.codePointAt(start + 1)!;
    this.i = start + (code > 0xffff ? 3 : 2);
    return char(code);
  }

  private unicodeEscape(inClass: boolean, start: number): Atom {
    const p = this.p;
    const char = (code: number): Atom => ({ text: this.literal(code, inClass), code });
    if (this.unicode && p[this.i] === "{") {
      const end = p.indexOf("}", this.i);
      const code = parseInt(p.slice(this.i + 1, end), 16);
      this.i = end + 1;
      return char(this.scalar(code, start));
    }
    const hex = /^[0-9A-Fa-f]{4}/.exec(p.slice(this.i));
    if (!hex) return char(117);
    this.i += 4;
    const code = parseInt(hex[0], 16);
    // \uD83D\uDE00: a surrogate pair is one character.
    const low = /^\\u([Dd][C-Fc-f][0-9A-Fa-f]{2})/.exec(p.slice(this.i));
    if (code >= 0xd800 && code <= 0xdbff && low) {
      this.i += 6;
      return char(0x10000 + ((code - 0xd800) << 10) + (parseInt(low[1]!, 16) - 0xdc00));
    }
    return char(this.scalar(code, start));
  }

  private scalar(code: number, start: number): number {
    if (code < 0xd800 || code > 0xdfff) return code;
    this.i = start;
    return this.refuse("a lone surrogate cannot be matched: Rust strings hold whole characters");
  }

  /** A character, escaped when the regex crate reads it as syntax. */
  private literal(code: number, inClass: boolean): string {
    if (code >= 0xd800 && code <= 0xdfff) this.refuse("a lone surrogate cannot be matched: Rust strings hold whole characters");
    const ch = String.fromCodePoint(code);
    if ((inClass ? CLASS_META : META).includes(ch)) return "\\" + ch;
    if (code < 0x20 || (code >= 0x7f && code < 0xa0) || code === 0x2028 || code === 0x2029)
      return `\\x{${code.toString(16).toUpperCase()}}`;
    return ch;
  }
}

/** The Rust raw string of a pattern: r"..." with enough # around it. */
export function rawString(text: string): string {
  let hashes = "";
  while (text.includes('"' + hashes)) hashes += "#";
  return `r${hashes}"${text}"${hashes}`;
}
