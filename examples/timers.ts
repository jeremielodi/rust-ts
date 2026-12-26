// setTimeout and setInterval with callbacks, as a Node.js backend schedules its background
// jobs: a reminder later, a job every few milliseconds until it is done, a timer cancelled
// before it fires, a timer that does not keep the program alive.
// The program ends when no timer is left, as in Node.js.
// Node.js: node --import tsx examples/timers.ts
// Native:  rust-ts run examples/timers.ts

const service = "reports";

function announce(): void {
  console.log(`${service}: started`);
}

/** A job that ends after three runs: the counter lives in its callback. */
function startPolling(): void {
  let runs = 0;
  const poll = setInterval(() => {
    runs += 1;
    console.log(`poll ${runs}`);
    if (runs === 3) {
      clearInterval(poll);
      console.log("polling done");
    }
  }, 20);
}

// The callbacks run after the code of the program, in the order of their delays.
setTimeout(() => console.log(`${service}: reminder at 100 ms`), 100);
setTimeout(announce, 0);
startPolling();

// Cancelled before it fires.
const cancelled = setTimeout(() => console.log("never printed"), 30);
clearTimeout(cancelled);

// Does not keep the program alive: the program ends first.
setTimeout(() => console.log("never printed either"), 5000).unref();

// An async callback: it waits, then answers.
setTimeout(async () => {
  await new Promise(resolve => setTimeout(resolve, 10));
  console.log("async reminder at 130 ms");
}, 120);

// Runs that last longer than the interval overlap, as in Node.js: two runs start
// (150 ms, 300 ms) before the first one ends (350 ms). Another timer stops it.
const slow = setInterval(async () => {
  console.log("slow run starts");
  await new Promise(resolve => setTimeout(resolve, 200));
  console.log("slow run ends");
}, 150);
setTimeout(() => clearInterval(slow), 400);

console.log("scheduled");
