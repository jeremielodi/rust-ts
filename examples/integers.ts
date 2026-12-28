// Native integer widths are part of the compiled program.
const high: u8 = 250;
console.log(high.wrappingAdd(10), high.saturatingAdd(10));
console.log(high.checkedMul(2).isNone());
const [sum, overflow] = high.overflowingAdd(10);
console.log(sum, overflow);

const word = u32.fromBeBytes([18, 52, 86, 120]);
console.log(word.rotateLeft(8), word.countOnes(), word.leadingZeros());
const bytes = word.toLeBytes();
console.log(bytes[0], bytes[3], u32.fromLeBytes(bytes));

const wide: u128 = 340282366920938463463374607431768211455;
console.log(wide.wrappingAdd(1), wide.countOnes());
console.log(i128.MIN.checkedNeg().isNone());
