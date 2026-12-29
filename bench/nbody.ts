// Doubles and objects: the orbits of five bodies.

const ROUNDS = 4;

interface Body {
  x: double;
  y: double;
  z: double;
  vx: double;
  vy: double;
  vz: double;
  mass: double;
}

function bodies(): Body[] {
  return [
    { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 39.47 },
    { x: 4.84, y: -1.16, z: -0.1, vx: 0.6, vy: 2.81, vz: -0.02, mass: 0.037 },
    { x: 8.34, y: 4.12, z: -0.4, vx: -1.01, vy: 1.82, vz: 0.008, mass: 0.011 },
    { x: 12.89, y: -15.11, z: -0.22, vx: 1.08, vy: 0.86, vz: -0.01, mass: 0.0017 },
    { x: 15.37, y: -25.9, z: 0.179, vx: 0.979, vy: 0.594, vz: -0.034, mass: 0.002 },
  ];
}

function advance(list: Body[], dt: double): void {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const dx = list[i].x - list[j].x;
      const dy = list[i].y - list[j].y;
      const dz = list[i].z - list[j].z;
      const squared = dx * dx + dy * dy + dz * dz;
      const force = dt / (squared * Math.sqrt(squared));
      const mi = list[i].mass * force;
      const mj = list[j].mass * force;
      list[i].vx -= dx * mj;
      list[i].vy -= dy * mj;
      list[i].vz -= dz * mj;
      list[j].vx += dx * mi;
      list[j].vy += dy * mi;
      list[j].vz += dz * mi;
    }
  }
  for (let body of list) {
    body.x += dt * body.vx;
    body.y += dt * body.vy;
    body.z += dt * body.vz;
  }
}

function energy(list: Body[]): double {
  let total = 0.0;
  for (const body of list) {
    total += 0.5 * body.mass * (body.vx * body.vx + body.vy * body.vy + body.vz * body.vz);
  }
  return total;
}

export function main(): void {
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    let list = bodies();
    for (let step = 0; step < 4000000; step++) advance(list, 0.001);
    const result = energy(list);
    console.error(Date.now() - start);
    console.log(Math.round(result * 1000000));
  }
}
