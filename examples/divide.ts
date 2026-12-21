// Step 4: Result, Option and match.

function divide(a: int, b: int): Result<int, string> {
  if (b == 0) {
    return Err("division by zero");
  }
  return Ok(a / b);
}

/** `.try()` propagates the error to the caller (Rust's `?`). */
function compute(x: int, y: int): Result<int, string> {
  const q = divide(x, y).try();
  return Ok(q * 2);
}

function firstEven(a: int, b: int): Option<int> {
  if (a % 2 == 0) {
    return Some(a);
  }
  if (b % 2 == 0) {
    return Some(b);
  }
  return None;
}

function dayName(n: int): string {
  return match(n, {
    1: () => "monday",
    2: () => "tuesday",
    _: () => "another day",
  });
}

function main(): void {
  match(divide(10, 2), {
    Ok: (v) => console.log("10 / 2 =", v),
    Err: (e) => console.log("error:", e),
  });

  const message = match(compute(7, 0), {
    Ok: (v) => "result " + v,
    Err: (e) => {
      console.error("computation failed");
      return "error: " + e;
     },
  });
  
  console.log(message);

  console.log(firstEven(3, 8).unwrapOr(-1), firstEven(3, 5).isNone());
  console.log(dayName(2), dayName(7));
}
