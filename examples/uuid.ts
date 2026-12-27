import { Uuid } from "rust:uuid";
import { Duration } from "rust:std/time";

function formatId(id: Uuid): string {
  return id.toString();
}

const id = Uuid.newV4();
const timeout = Duration.fromSecs(30);
console.log(formatId(id));
console.log(id.isNil());
console.log(Uuid.nil().toString());
console.log(timeout.asMillis());
