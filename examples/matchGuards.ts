// Pattern matching with guards and nested patterns (P7-6).
//
// when(test, arm): the arm applies only when the test holds (a Rust guard, `x if test =>`).
// An object in place of an arm matches the value inside: Ok: { Some: ..., None: ... } → Ok(Some(x)), Ok(None).
// Run it with: rust-ts run examples/matchGuards.ts

function lookup(id: int): Result<Option<int>, string> {
  if (id < 0) return Err("negative id");
  if (id === 0) return Ok(None);
  return Ok(Some(id * 10));
}

// Each case of a Result holding an Option, with a guard on the value.
function describe(id: int): string {
  return match(lookup(id), {
    Ok: {
      Some: [
        when(n => n > 100, n => "large: " + n),
        n => "small: " + n,
      ],
      None: () => "not found",
    },
    Err: (e) => "error: " + e,
  });
}

// Guards on an Option, then the other cases with `_`.
function grade(score: Option<int>): string {
  return match(score, {
    Some: [
      when(s => s >= 90, () => "A"),
      when(s => s >= 50, () => "B"),
      s => "C (" + s + ")",
    ],
    _: () => "absent",
  });
}

// Guards on literal arms test something other than the value.
function label(code: int, strict: boolean): string {
  return match(code, {
    200: () => "ok",
    404: [
      when(() => strict, () => "missing (strict)"),
      () => "missing",
    ],
    _: [
      when(c => c >= 500, c => "server error " + c),
      (c) => "other " + c,
    ],
  });
}

// A string inside an Option is tested with when.
function greet(name: Option<string>): string {
  return match(name, {
    Some: [
      when(n => n === "admin", () => "welcome back"),
      n => "hello " + n,
    ],
    None: () => "who are you?",
  });
}

function main(): void {
  for (const id of [-1, 0, 5, 42]) {
    console.log(id, describe(id));
  }
  console.log(grade(Some(95)), grade(Some(70)), grade(Some(12)), grade(None));
  console.log(label(200, true), label(404, true), label(404, false), label(503, false), label(301, false));
  console.log(greet(Some("admin")), greet(Some("Ana")), greet(None));
}
