// node --import tsx --import ./prelude/node.mjs examples/withCapacity.ts
function capacity(): int {
  console.log("reserve");
  return 2;
}

let values = withCapacity<int>(capacity());
console.log(values.length);
values.push(10, 20, 30);
console.log(values.length, values[2]);

let words = withCapacity<string>(0);
words.push("hello", "world");
console.log(words.join(" "));
