// Namespace imports and re-exports.
import * as shapes from "./index";
import { loud, label, line } from "./index";
import * as text from "./text";

// A local name that the namespace import must not take.
function distance(n: int): int {
  return n * 2;
}

const origin: shapes.Point = { x: 1, y: 2 };
const rect = new shapes.Rect(origin, 3, 4);
const far = rect.corner(shapes.Corner.BottomRight);
console.log(label("area", rect.area()), label("x", far.x), label("y", far.y));
console.log("distance", shapes.distance(origin, far), distance(3));
console.log(line([loud("done"), text.shout("ok")]) + shapes.SEPARATOR + text.label("n", 1));
