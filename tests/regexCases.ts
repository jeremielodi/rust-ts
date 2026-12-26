// Patterns and texts on which Node.js and the native programs must agree (regex.test.ts,
// regexNew.test.ts): CRLF, no-break spaces, the byte order mark, NEL, accents, emoji.
export const PATTERNS = String.raw`/\d+/g /\w+/g /\s+/g /[\s,]+/g /[^\s]+/g /\S+/g /\bfoo\b/g /\Bo/g /.+/g /.+/gs /^a.*$/gm /^\w+$/gm /[a-z]+/gi /colou?r/gi /a{2}/g /a{,2}/g /x{/g /}/g /]/g /[\]\-^]/g /[a\-z]/g /[\d-z]/g /\x41\u0042\u{43}/gu /\cJ/g /\//g /[^]/g /[]/g /\p{Lu}+/gu /(?<year>\d{4})-(?<month>\d\d)/g /é+/gi /\./g /a|b|c/g /(a)|(b)/g /\0/g /\t/g /[\b]/g /\$\d/g /#/g /&&/g /-/g /~/g /[~&]+/g /x*/g /(\d)(\d)?/g /\W+/g /[\W\d]+/g /[^\S\n]+/g /(?:ab)+/g /a+?/g /\u00e9|\u0065\u0301/g /\uD83D\uDE00/g /[😀-😂]/gu /./gu /[\D]+/g /[\w-]+/g /\r\n|\n/g /\S+/gu /[^a]/gu`.split(" ");
export const TEXTS = ["", "foo bar  baz", "a1b22c333", "Colour color COLOR", "x\r\ny\nz\r", "tab\there\u00a0nbsp\ufeffbom\u0085nel", "été Été ÉTÉ é",
  "aa aaa a{,2} x{ } ] -^", "2026-12-26 and 1999-01-02", "a/b.c$1 #&&~-", "ab", "foo_bar foo-bar", "\b\u0000\n", "Straße KELVIN", "e\u0301 \u00e9"];
export const ASTRAL = ["😀 😁 😂 ok", "a😀b"];
