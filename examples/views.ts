// Local views: a subarray is a slice of the array (writes go to it), and a slice of text at
// the last use of its source borrows it, without a copy.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/views.ts
// Native:  rust-ts run examples/views.ts
let values = [10, 20, 30, 40];
let middle = values.subarray(1, -1);
middle[0] = 99;
const tail = values.subarray(-3);
console.log(values.join(), tail.join());

const text = "A🌍B";
const planet = text.slice(1, 3);
console.log(planet, planet.length);
