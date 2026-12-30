// Compare the same relay body on both lowering paths. Generic generators
// currently use a coroutine. Rust monomorphizes it for each payload type.
import { execFileSync } from "node:child_process";
import { cpus } from "node:os";
import { compile } from "../src/compiler.ts";
import { runRust } from "../tests/helpers.ts";

function relay(name, type) {
  return `function* ${name}(first: ${type}): Generator<${type}, void, ${type}> {
    let current = first;
    while (true) current = yield current;
  }`;
}

const rust = compile(`
  /** @derive(Clone, Eq) */
  interface Packet { name: string; size: int; }
  ${relay("text", "string")}
  ${relay("packet", "Packet")}
  ${relay("reference<T>", "T")}
  function main(): void {}
`);
if (rust.match(/RustTsExchange::machine\(/g)?.length !== 2 ||
    rust.match(/RustTsExchange::new\(/g)?.length !== 1 || !rust.includes("fn main() {"))
  throw new Error("Expected two machines, one coroutine and a main function");

// Reuse the returned payload so constructing strings is outside the timed loop.
// Hide both the implementation and the input from the optimizer.
const harness = `
fn measure<T: PartialEq + Clone>(make: fn(T) -> RustTsExchange<T, T>, input: T) -> f64 {
    use std::hint::black_box;
    const CALLS: usize = 10_000_000;
    let mut g = black_box(make(input.clone()));
    let mut value = g.send(None).unwrap();
    assert!(value == input);
    let start = std::time::Instant::now();
    for _ in 0..CALLS {
        value = g.send(Some(black_box(value))).unwrap();
    }
    let ns = start.elapsed().as_nanos() as f64 / CALLS as f64;
    assert!(value == input);
    ns
}

fn main() {
    for make in [text, reference::<String>] {
        let mut g = make(String::from("first"));
        assert_eq!(g.send(None).unwrap(), "first");
        assert_eq!(g.send(Some(String::from("second"))).unwrap(), "second");
    }
    for make in [packet, reference::<Packet>] {
        let mut g = make(Packet { name: "first".into(), size: 1 });
        assert_eq!(g.send(None).unwrap().size, 1);
        let next = g.send(Some(Packet { name: "second".into(), size: 2 })).unwrap();
        assert_eq!((next.name.as_str(), next.size), ("second", 2));
    }
    let mut results = [[0.0; 5]; 4];
    for round in 0..5 {
        for i in 0..4 {
            let case = (round + i) % 4;
            let message = String::from("a persistent payload");
            let data = Packet { name: message.clone(), size: 20 };
            results[case][round] = match case {
                0 => measure(text, message),
                1 => measure(reference, message),
                2 => measure(packet, data),
                _ => measure(reference, data),
            };
        }
    }
    for (label, mut samples) in ["string machine", "string coroutine", "record machine", "record coroutine"].into_iter().zip(results) {
        samples.sort_by(f64::total_cmp);
        println!("{label}: {:.2} ns/call (median), samples {samples:.2?}", samples[2]);
    }
}`;
console.log(cpus()[0].model, execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim());
const result = runRust(rust.replace("fn main() {", "fn generated_main() {") + harness, "release", "2021");
if (result.code !== 0) throw new Error(result.stderr);
console.log(result.stdout.trim());
