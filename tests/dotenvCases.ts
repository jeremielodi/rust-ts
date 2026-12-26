// .env files for the dotenv reader of rust-ts: hand-written cases, then files assembled at
// random (with a fixed seed) from the pieces that the regular expression of dotenv treats
// differently. Every key of case i starts with `RTX<i>_`, so that no case reads the
// variables of another one, nor a variable of the machine.

const HANDWRITTEN = [
  "A=1\nB=2",
  "A=\nB=2",
  "A= \nB=2",
  "A=\n\"x\"",
  "A\n=1",
  "export A=1\nexport  B = 2\nexport=3\nexport C",
  "A: 1\nB:2\nC:  3",
  "A=1 # comment\nB=x#y\nC= # only a comment\n# D=4\n  E=5",
  "A='single'\nB=\"double\"\nC=`back`",
  "A=\"x\\ny\\rz\"\nB='x\\ny'\nC=`x\\ny`",
  "A=\"line1\nline2\"\nB='l1\nl2'\nC=`a\nb`",
  "A=\"unterminated\nB=2",
  "A='it\\'s'\nB=\"say \\\"hi\\\"\"\nC=`a\\`b`",
  "A=\"a\" trailing\nB='a' # c\nC=\"a\"#c",
  "A=  spaced value  \nB=\t\ttabs\t",
  "A=${HOME}\nB=$OTHER\nC=pre${X}post",
  "A=é🌍\nB=\u00a0nb\u00a0\nC=\ufeffbom",
  "\ufeffA=1\nB=2",
  "A=1\r\nB=2\r\nC=\"x\r\ny\"",
  "A=1\rB=2\r\rC=3",
  "A=1\nA=2\nB=3\nA=4",
  "a.b=1\nc-d=2\ne_f=3\n1g=4",
  "A=\"\"\nB=''\nC=``",
  "A=\"'\"\nB='\"'\nC=\"`\"",
  "A='a'b'\nB=\"a\"b\"",
  "A=\"a\\\"\nB=2\"",
  "A=\"\\\\n\"",
  "  # indented comment\n\n\n   A=1\n\t\tB = 2",
  "A=\"first\"\n\"second\"",
  "A='x'\n'y'\nB=1",
  "A=1#\nB=#\nC==\nD=a=b",
  "A=\u2028x\nB=y\u2028z",
  "A=1\n# \"quote in comment\nB='multi\n# not a comment\n'\nC=3",
  "A=\"a\"\"b\"\nB='a''b'",
  "A=\"\\n\"\nB=\"\\r\\n\"\nC=\"\\t\"",
  "A=`x\ny` # c\nB=`unterminated\nC=3",
  "=1\nA==2\n==\n",
  "A",
  "",
];

const KEYS = ["A", "b", "C_1", "d.e", "f-g", "H"];
const SEPARATORS = ["=", " = ", "=  ", ": ", ":", " =", "\t=\t", "=\t", ":  "];
const VALUES = [
  "", "abc", "a b", "  spaced  ", "with # hash", "a#b", "'single'", "\"double\"", "`back`",
  "\"esc\\n\"", "'esc\\n'", "`esc\\n`", "\"multi\nline\"", "'multi\nline'", "`multi\nline`",
  "\"unterminated", "'unterminated", "`unterminated", "'it\\'s'", "\"say \\\"hi\\\"\"",
  "\"a\" trailing", "'a' # c", "=x", "${HOME}", "é🌍", "\u00a0nb\u00a0", "\"\"", "''", "x\\ny",
  "\"x\" \"y\"", "'\"mixed\"'", "\"\\r\\n\"", "\"a\\\\\"", "a'b", "a\"b", "#", " # c", "\\",
];
const PREFIXES = ["", "", "", "export ", "  ", "\t", "export\t"];
const ENDINGS = ["\n", "\n", "\n", "\r\n", "\r"];
const EXTRA = ["# comment", "", "   ", "# KEY=no", "garbage line", "export", "=", "KEY_ONLY"];

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** The .env files, each with the keys that its variables may have. */
export function dotenvCases(): { text: string; keys: string[] }[] {
  const cases: { text: string; keys: string[] }[] = [];
  // The keys of a hand-written case: its letters, and the words before = or :.
  HANDWRITTEN.forEach(text => {
    const i = cases.length;
    const prefix = `RTX${i}_`;
    const names = new Set<string>();
    const renamed = text.replace(/(^|[\n\r]|\ufeff)([ \t]*)(export[ \t]+)?([\w.-]+)/g, (m, start: string, space: string, exp: string | undefined, key: string) => {
      if (key === "export" && !exp) names.add(prefix + key);
      names.add(prefix + key);
      return `${start}${space}${exp ?? ""}${prefix}${key}`;
    });
    for (const key of ["A", "B", "C", "D", "E"]) names.add(prefix + key);
    cases.push({ text: renamed, keys: [...names] });
  });
  const next = random(20261226);
  const pick = <T>(list: T[]): T => list[Math.floor(next() * list.length)]!;
  for (let n = 0; n < 400; n++) {
    const prefix = `RTX${cases.length}_`;
    const lines: string[] = [];
    const count = 1 + Math.floor(next() * 6);
    for (let l = 0; l < count; l++) {
      if (next() < 0.2) lines.push(pick(EXTRA).replace("KEY", prefix + "KEY"));
      lines.push(pick(PREFIXES) + prefix + pick(KEYS) + pick(SEPARATORS) + pick(VALUES) + (next() < 0.15 ? " # note" : ""));
    }
    const ending = pick(ENDINGS);
    cases.push({ text: lines.join(ending) + (next() < 0.5 ? ending : ""), keys: [...KEYS, "KEY", "KEY_ONLY"].map(k => prefix + k) });
  }
  return cases;
}
