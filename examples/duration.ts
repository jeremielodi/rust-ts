import { Duration } from "rust:std/time";

function seconds(timeout: Duration): double {
  return timeout.asSecsF64();
}

const timeout = Duration.fromSecs(30);
const delay = Duration.fromMillis(1250);
console.log(timeout.asMillis());
console.log(seconds(delay));
console.log(Duration.fromNanos(0).isZero());
