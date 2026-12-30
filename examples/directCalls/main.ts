// `impl Trait` found by the compiler, for exported results and for arguments (P8-5e).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/directCalls/main.ts
// Native:   rust-ts run examples/directCalls/main.ts
import { Barometer, spare, thermometer, type Sensor } from "./sensors";

// Each call gives a known class → sensor: &impl Sensor, a direct call.
function describe(sensor: Sensor): string {
  return `${sensor.name()}: ${sensor.read()}`;
}

function average(a: Sensor, b: Sensor): double {
  return (a.read() + b.read()) / 2.0;
}

// The elements of `all` can be of any class → sensor: &dyn Sensor
function reading(sensor: Sensor): double {
  return sensor.read();
}

const barometer = new Barometer();
const outside = thermometer(4.5);
console.log(describe(barometer), describe(outside));
console.log(average(outside, thermometer(21.0)));

const all: Sensor[] = [spare(1.5), new Barometer()];
console.log(all.map(s => reading(s)).join(", "));
