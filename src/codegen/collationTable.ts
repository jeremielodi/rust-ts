// The order of the characters for localeCompare (textOrder.ts), read from Intl.Collator when the
// program compiles, as the patterns of dates and numbers are.
//
// A character gives weights, packed in an int: 16 bits for the letter, 8 for the accent, 8 for the
// case. "é" gives those of e, then those of its accent; "œ" gives those of o and e. Two texts are
// compared by all their letters, then by their accents, then by their case.

export type Composed = [letter: string, accent: string, both: string];
type Weight = [letter: number, accent: number, shape: number];
export type Weights = Map<string, Weight[]>;

/** Latin, Greek and Cyrillic letters, accents, punctuation, currencies and a few signs. */
const RANGES: [number, number][] = [[0x00, 0x4ff], [0x1e00, 0x1eff], [0x2000, 0x209f], [0x20a0, 0x20cf], [0x2190, 0x2193], [0xfb00, 0xfb04]];
const SIGNS = "℃℉№™ΩKÅ−∞≠≤≥≈∑√";
const PAIRS: Record<string, string> = { æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ß: "ss", ẞ: "SS", ȸ: "db", ȹ: "qp", ʣ: "dz", ʤ: "dʒ", ʥ: "dʑ", ʦ: "ts", ʧ: "tʃ", ʨ: "tɕ", ƾ: "ts" };
/** The weights of the letters leave room for those that a language adds. */
const STEP = 16;
const PLAIN = 1, SMALL = 2, CAPITAL = 8, JOINED = 4, JOINED_CAPITAL = 10;
/** The accents that no mark gives, as the second quote of a pair. */
const OTHERS = 200;

export interface CharTable {
  weights: Weights;
  /** The weights of the letters: unknown signs go after `signs`, the digits start at `zero`. */
  signs: number;
  zero: number;
  /** After every Latin letter, where Swedish puts å, ä and ö. */
  latin: number;
  /** Letters written as a letter and an accent that have their own place: й. */
  composed: Composed[];
}

let table: CharTable | undefined;

/** é → e and its accent */
const split = (c: string): [string, string] | undefined => {
  const parts = [...c.normalize("NFD")];
  return parts.length > 1 ? [parts.slice(0, -1).join("").normalize("NFC"), parts.at(-1)!] : undefined;
};

export function charTable(): CharTable {
  if (table) return table;
  const at = (sensitivity: "base" | "accent" | "variant") => new Intl.Collator("en", { sensitivity }).compare;
  const letters = at("base"), accents = at("accent"), all = at("variant");
  const chars = [...SIGNS];
  for (const [from, to] of RANGES) for (let i = from; i <= to; i++) if (!/\p{Cn}/u.test(String.fromCodePoint(i))) chars.push(String.fromCodePoint(i));
  const nothing = (c: string) => all(`a${c}b`, "ab") === 0;
  const isMark = (c: string) => !nothing(c) && letters(`a${c}b`, "ab") === 0;
  const composed: CharTable["composed"] = [["l", "·", "ŀ"], ["L", "·", "Ŀ"]];
  const spelled = (c: string): string | undefined => {
    const text = PAIRS[c] ?? c.normalize("NFKD");
    return [...text].length > 1 && !isMark(c) && letters(text, c) === 0 ? text : undefined;
  };

  const marks = chars.filter(c => isMark(c) && c.normalize("NFD") === c).sort((a, b) => all("a" + a, "a" + b));
  const accentOf = new Map<string, number>();
  let accent = PLAIN;
  marks.forEach((m, i) => accentOf.set(m, i && accents("a" + marks[i - 1]!, "a" + m) === 0 ? accent : ++accent));

  const single = chars.filter(c => {
    if (nothing(c) || isMark(c)) return false;
    const parts = split(c);
    if (parts) {
      if (letters(parts[0], c) === 0) return false;
      composed.push([parts[0], parts[1], c]);
      return true;
    }
    return c.normalize("NFD") === c && !spelled(c);
  }).sort(all);
  const groups: string[][] = [];
  for (const c of single) if (groups.length && letters(groups.at(-1)![0]!, c) === 0) groups.at(-1)!.push(c); else groups.push([c]);

  const weights: Weights = new Map();
  groups.forEach((group, i) => {
    const letter = (i + 1) * STEP, head = group[0]!;
    let shape = SMALL, other = OTHERS, before = head;
    for (const c of group) {
      const same = all(before, c) === 0;
      if (accents(head, c) !== 0) {
        // đ is a d with a bar: the accent that gives the same text.
        const mark = marks.find(m => accents(head + m, c) === 0);
        if (!mark && accents(before, c) !== 0) other++;
        weights.set(c, [[letter, PLAIN, c === c.toLowerCase() ? SMALL : CAPITAL], [0, mark ? accentOf.get(mark)! : other, SMALL]]);
        before = c;
        continue;
      }
      if (!same) before = c;
      shape = same ? shape : c === head ? SMALL : c === head.toUpperCase() ? Math.max(CAPITAL, shape + 1) : shape + 1;
      weights.set(c, [[letter, PLAIN, shape]]);
    }
  });
  const weigh = (c: string): Weight[] => {
    const known = weights.get(c);
    if (known) return known;
    let made: Weight[];
    const parts = split(c), text = spelled(c);
    if (nothing(c)) made = [];
    else if (accentOf.has(c)) made = [[0, accentOf.get(c)!, SMALL]];
    else if (parts) made = [...parts[0]].concat(parts[1]).flatMap(weigh);
    else if (c.normalize("NFD") !== c) made = [...c.normalize("NFD")].flatMap(weigh);
    else if (!text) throw new Error(`no weights for ${JSON.stringify(c)} ${c.codePointAt(0)!.toString(16)}`);
    else {
      made = [...text].flatMap(part => weigh(part).map(([l, a]): Weight => [l, a, part === part.toLowerCase() ? JOINED : JOINED_CAPITAL]));
      // ß is not only a shape of ss: it differs as an accent does.
      if (accents(text, c) !== 0) made.splice(1, 0, [0, OTHERS - 1, SMALL]);
    }
    weights.set(c, made);
    return made;
  };
  chars.forEach(weigh);
  const letterOf = (c: string) => weights.get(c)![0]![0];
  const after = (c: string) => Math.max(...single.filter(x => all(x, c) < 0).map(letterOf));
  return table = { weights, composed, signs: after("ː"), zero: letterOf("0"), latin: after("ǀ") };
}

/**
 * What Swedish changes: å, ä and ö come after z, with æ and ø as shapes of ä and ö; đ and ð
 * follow d, þ is a th, ü and ű follow y.
 */
export function swedishTable(): { weights: Weights; composed: Composed[] } {
  const { weights, latin } = charTable(), own: Weights = new Map(), composed: Composed[] = [];
  const letter = (c: string) => weights.get(c)![0]![0];
  const add = (c: string, at: number, accent: number) => {
    for (const [x, shape] of [[c, SMALL], [c.toUpperCase(), CAPITAL]] as const) {
      own.set(x, accent ? [[at, PLAIN, shape], [0, OTHERS + 10 + accent, SMALL]] : [[at, PLAIN, shape]]);
      const parts = split(x);
      if (parts) composed.push([parts[0], parts[1], x]);
    }
  };
  add("å", latin + 1, 0);
  [..."äæę"].forEach((c, i) => add(c, latin + 2, i));
  [..."öøőœô"].forEach((c, i) => add(c, latin + 3, i));
  [..."đð"].forEach((c, i) => add(c, letter("d"), i + 1));
  [..."üű"].forEach((c, i) => add(c, letter("y"), i + 1));
  own.set("þ", [[letter("t"), PLAIN, SMALL + 1], [letter("h"), PLAIN, SMALL]]);
  own.set("Þ", [[letter("t"), PLAIN, CAPITAL + 1], [letter("h"), PLAIN, SMALL]]);
  // ǻ is an å with an accent.
  const weigh = (c: string): Weight[] | undefined => {
    const known = own.get(c), parts = split(c);
    if (known || !parts) return known;
    const start = weigh(parts[0]), accent = weights.get(parts[1]);
    return start && accent && [...start, ...accent];
  };
  for (const c of weights.keys()) {
    const made = weigh(c);
    if (made) own.set(c, made);
  }
  return { weights: own, composed };
}
