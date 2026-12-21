// Step 13: enums and switch.

/** Traffic light colors. */
enum Light {
  Red,
  Yellow,
  Green,
}

enum Level {
  Low = 1,
  High = 10,
}

enum Method {
  Get = "GET",
  Post = "POST",
  Delete = "DELETE",
}

/** Every case returns: the whole match is the function's value. */
function next(light: Light): Light {
  switch (light) {
    case Light.Red:
      return Light.Green;
    case Light.Green:
      return Light.Yellow;
    case Light.Yellow:
      return Light.Red;
  }
}

function describe(method: Method): string {
  switch (method) {
    case Method.Get:
      return "read";
    case Method.Post:
    case Method.Delete:
      return "write";
  }
}

function score(n: int): int {
  let total = 1;
  switch (n) {
    case 1:
      total += 10;
      break;
    case 2:
    case 3:
      // Two labels share one body.
      total += 20;
      break;
    case -1:
      return 0;
    default:
      total = -total;
  }
  return total;
}

function isLow(level: Level): boolean {
  return level === Level.Low;
}

function react(command: string): void {
  switch (command) {
    case "go":
      console.log("going");
      break;
    case "stop":
      console.log("stopping");
      break;
  }
}

function main(): void {
  let light = Light.Red;
  for (let i = 0; i < 3; i++) {
    light = next(light);
    console.log("light:", light);
  }
  console.log("level:", Level.High, isLow(Level.High), isLow(Level.Low));
  console.log(Method.Post, describe(Method.Post), describe(Method.Get));
  console.log(score(1), score(3), score(9), score(-1));

  let counts = new Map<Light, int>();
  counts.set(Light.Green, 2);
  console.log("greens:", counts.get(Light.Green) ?? 0);
  react("stop");
  react("wait");
}
