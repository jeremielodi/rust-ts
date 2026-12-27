// Option and Result combinators (P7-3), and errors converted by `static from`.
// Run it with: rust-ts run examples/optionResult.ts

class ConfigError {
  message: string;

  constructor(message: string) {
    this.message = message;
  }

  // Becomes `impl From<String> for ConfigError`: `.try()` converts string errors.
  static from(reason: string): ConfigError {
    return new ConfigError("config: " + reason);
  }
}

function setting(key: string): Option<string> {
  if (key === "port") return Some("8080");
  if (key === "name") return Some("shop");
  return None;
}

function parsePort(text: string): Result<int, string> {
  const n = parseInt(text).unwrapOr(-1);
  if (n < 1 || n > 65535) return Err("bad port " + text);
  return Ok(n);
}

function half(n: int): Option<int> {
  if (n % 2 === 0) return Some(n / 2);
  return None;
}

// okOr turns a missing setting into an error; both errors become ConfigError.
function port(key: string): Result<int, ConfigError> {
  const text = setting(key).okOr("missing " + key).try();
  const value = parsePort(text).try();
  return Ok(value);
}

function report(result: Result<int, ConfigError>): void {
  match(result, {
    Ok: (value) => console.log("port", value),
    Err: (error) => console.log(error.message),
  });
}

// Option
const name = setting("name");
console.log(name.map(text => text.length).unwrapOr(0));
console.log(name.filter(text => text.startsWith("x")).isNone(), name.isSomeAnd(text => text === "shop"));
console.log(setting("host").or(Some("localhost")).unwrap());
console.log(setting("host").orElse(() => setting("name")).unwrapOrElse(() => "none"));
console.log(Some(12).andThen(n => half(n)).andThen(n => half(n)).unwrapOrDefault());

// Result
const parsed = parsePort("8080");
const broken = parsePort("eighty");
console.log(parsed.map(value => value + 1).unwrap(), broken.mapErr(error => error.length).unwrapErr());
console.log(broken.orElse(error => parsePort("80")).unwrap(), broken.unwrapOrElse(error => 0));
console.log(parsed.ok().isSome(), broken.err().unwrap());
console.log(parsed.isOkAnd(value => value > 1024), broken.isErrAnd(error => error.endsWith("eighty")));

// Propagation with conversion
report(port("port"));
report(port("host"));
