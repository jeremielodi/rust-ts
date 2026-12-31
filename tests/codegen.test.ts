import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const e2e = hasRustc() ? it : it.skip;

describe("functions", () => {
  it("add: final value without `return`, number types → i32", () => {
    expect(rust("function add(a: number, b: number): number { return a + b; }")).toBe(
      ["fn add(a: i32, b: i32) -> i32 {", "    a + b", "}", "", "fn main() {", "}"].join("\n"),
    );
  });

  it("types: long, double, boolean, string", () => {
    expect(rust("function f(a: long, b: boolean, s: string): double { return 1.5; }")).toContain("fn f(a: i64, b: bool, s: &str) -> f64 {");
  });

  it("export → pub, snake_case names", () => {
    expect(rust("export function calculerTotal(prixUnitaire: int): int { return prixUnitaire; }")).toContain(
      "pub fn calculer_total(prix_unitaire: i32) -> i32 {",
    );
  });

  it("reassigned parameter → `mut`", () => {
    expect(rust("function f(x: int): int { x = x * 2; return x; }")).toContain("fn f(mut x: i32) -> i32 {");
  });

  it("integer literal passed to a double → 2.0", () => {
    expect(rust("function moitie(x: double): double { return x / 2; } function main() { console.log(moitie(5)); }")).toContain("moitie(5.0)");
  });

  e2e("main(): int → exit code (end of step 3 test)", () => {
    const r = compileAndRun("function add(a: number, b: number): number { return a + b; }\nfunction main(): int { return add(40, 2); }");
    expect(r.code).toBe(42);
    expect(r.warnings).toBe("");
  });
});

describe("variables", () => {
  it("const → let; unmodified let → let; modified let → let mut", () => {
    const out = rust("function main() { const a = 1; let b = 2; let c = 3; c = c + a + b; }");
    expect(out).toContain("let a = 1;");
    expect(out).toContain("let b = 2;");
    expect(out).toContain("let mut c = 3;");
  });

  it("annotated type kept, literal adapted to the double", () => {
    const out = rust("function main() { let x: int = 5; const r: double = 2; x += 1; }");
    expect(out).toContain("let mut x: i32 = 5;");
    expect(out).toContain("let r: f64 = 2.0;");
  });

  it("`let x: number = 1.5` → f64", () => {
    expect(rust("function main() { let x: number = 1.5; }")).toContain("let x: f64 = 1.5;");
  });

  it("strings: String::from, concatenation → format!, += → push_str", () => {
    const out = rust('function main() { let name = "Ada"; let s = "Hello " + name + " !"; s += "?"; }');
    expect(out).toContain('let name = String::from("Ada");');
    expect(out).toContain('let mut s = format!("Hello {name} !");');
    expect(out).toContain('s.push_str("?");');
  });

  it("=== → ==; comparison with a literal without allocation", () => {
    expect(rust('function f(s: string): boolean { return s === "ok"; }')).toContain('s == "ok"');
  });
});

describe("console.log", () => {
  it("several arguments, inlined literals, variables as {x}", () => {
    expect(rust('function main() { let x: int = 3; console.log("x =", x, x * 2); }')).toContain('println!("x = {x} {}", x * 2);');
  });

  it("console.error → eprintln!, escaped {}", () => {
    expect(rust('function main() { console.error("{oups}"); }')).toContain('eprintln!("{{oups}}");');
  });

  it("struct printed with {:?}", () => {
    const out = rust("class P { x: int = 1; } function main() { let p = new P(); console.log(p); }");
    expect(out).toContain('println!("{p:?}");');
  });
});

describe("if / else", () => {
  it("else if chain on one line, without parentheses", () => {
    const out = rust('function signe(x: int): string { if (x > 0) { return "+"; } else if (x < 0) { return "-"; } else { return "0"; } }');
    expect(out).toContain('    if x > 0 {\n        return String::from("+");\n    } else if x < 0 {');
    expect(out).toContain('    } else {\n        return String::from("0");\n    }');
  });

  it("parentheses kept only when needed", () => {
    expect(rust("function f(a: int, b: int): int { return (a + b) * (a - b) + a * b; }")).toContain("(a + b) * (a - b) + a * b");
  });
});

describe("main", () => {
  it("without main: empty fn main()", () => {
    expect(rust("function f(): int { return 1; }")).toContain("fn main() {\n}");
  });

  it("top-level statements → inside main", () => {
    expect(rust('console.log("hi");')).toBe('fn main() {\n    println!("hi");\n}');
  });
});

describe("classes and interfaces", () => {
  const counter = `
    class Counter {
      private count: int = 0;
      name: string;
      constructor(name: string) { this.name = name; }
      increment(): void { this.count += 1; }
      twice(): void { this.increment(); this.increment(); }
      value(): int { return this.count; }
      static zero(): Counter { return new Counter("zero"); }
    }`;

  it("struct + impl, new(), &self / &mut self inferred (including through calls)", () => {
    const out = rust(counter);
    expect(out).not.toContain("#[derive(");
    expect(out).toContain("struct Counter {\n    count: i32,\n    name: String,\n}");
    expect(out).toContain("fn new(name: String) -> Self {\n        Self { count: 0, name }\n    }");
    expect(out).toContain("fn increment(&mut self) {\n        self.count += 1;\n    }");
    expect(out).toContain("fn twice(&mut self) {");
    expect(out).toContain("fn value(&self) -> i32 {\n        self.count\n    }");
    expect(out).toContain('fn zero() -> Counter {\n        Counter::new(String::from("zero"))\n    }');
  });

  it("exported class: pub fields and methods except private ones", () => {
    const out = rust(`export ${counter}`);
    expect(out).toContain("pub struct Counter {\n    count: i32,\n    pub name: String,\n}");
    expect(out).toContain("pub fn value(&self)");
  });

  it("constructor with logic: fields as local variables", () => {
    const out = rust("class R { w: int; h: int; constructor(c: int) { this.w = c; this.h = this.w * 2; } }");
    expect(out).toContain("let w = c;\n        let h = w * 2;\n        Self { w, h }");
  });

  it("interface of fields → struct, optional field → Option", () => {
    expect(rust("export interface Point { x: double; y: double; label?: string }")).toContain(
      "pub struct Point {\n    pub x: f64,\n    pub y: f64,\n    pub label: Option<String>,\n}",
    );
  });

  e2e("complete program: classes, methods, strings", () => {
    const r = compileAndRun(`${counter}
      function main() {
        let c = new Counter("clicks");
        c.twice();
        c.increment();
        const z = Counter.zero();
        console.log(c.name + " = " + c.value(), z.value());
        if (c.value() == 3 && z.value() == 0) { console.log("ok"); }
      }`);
    expect(r.stdout).toBe("clicks = 3 0\nok\n");
    expect(r.warnings).toBe("");
  });
});

describe("clear errors", () => {
  const cases: [string, string, string, string?][] = [
    ["modifying a constant", "function main() { const x = 1; x = 2; }", "cannot modify `x`: it is a constant", "let x"],
    ["typed const", "function main() { const x: int = 1; x += 1; }", "it is a constant"],
    ["&mut method on a constant", "class C { n: int = 0; inc(): void { this.n += 1; } } function main() { const c = new C(); c.inc(); }", "`inc()` modifies `c`", "let c"],
    ["unknown variable", "function main() { console.log(y); }", "unknown variable `y`"],
    ["unknown function", "function main() { f(); }", "unknown function `f`"],
    ["wrong number of arguments", "function f(a: int): int { return a; } function main() { f(1, 2); }", "expects 1 argument(s), 2 given", "signature: (a: i32)"],
    ["missing return", "function f(a: int): int { if (a > 0) { return 1; } }", "must return a value of type `i32`"],
    ["value in a void function", "function f(): void { return 1; }", "returns nothing"],
    ["unknown type", "function f(): integer { return 1; }", "unknown type `integer`", "use `int`"],
    ["main with statements outside", 'console.log("a"); function main() {}', "outside a function"],
    ["array as a condition", "function main() { let x: int[] = [1]; if (x) { } }", "an array is always true in a condition", "test its length"],
    ["field never initialized", "class C { n: int; }", "`n` is never initialized"],
    ["unknown field", "class C { n: int = 0; f(): int { return this.m; } }", "has no field `m`"],
    ["unknown method", "class C { } function main() { let c = new C(); c.foo(); }", "has no method `foo`"],
    ["new on an interface", "interface P { x: int; } function main() { let p = new P(); }", "is an interface"],
    ["int/double mix", "function f(a: int, b: double): double { return a + b; }", "between `i32` and `f64`"],
  ];
  for (const [name, src, msg, hint] of cases) {
    it(name, () => {
      const e = compileError(src);
      expect(e.message).toContain(msg);
      if (hint) expect(e.hint).toContain(hint);
    });
  }
});
