// Functions kept in objects, lists and module constants, in a program whose classes have the
// names of Rust types: `Box` and `Option` become `Box_` and `Option_` in the generated code.
interface Option {
  label: string;
  accepts: (size: int) => boolean;
}

class Box {
  size: int;

  constructor(size: int) {
    this.size = size;
  }
}

// A module constant that holds functions: the whole program can call them.
const OPTIONS: Option[] = [
  { label: "small", accepts: n => n < 5 },
  { label: "even", accepts: n => n % 2 === 0 },
];

// The function received is kept with the one that calls it.
function not(label: string, accepts: (size: int) => boolean): Option {
  return { label, accepts: n => !accepts(n) };
}

// The values of any type, given back later.
class Later<T> {
  makers: (() => T)[] = [];

  add(value: T): void {
    this.makers.push(() => value);
  }

  all(): T[] {
    return this.makers.map(make => make());
  }
}

// A generic function that returns a function.
function plusOne<T>(measure: (value: T) => int): (value: T) => int {
  return value => measure(value) + 1;
}

const box = new Box(4);
for (const o of OPTIONS) console.log(o.label, o.accepts(box.size));

const large = not("large", n => n < 5);
console.log(large.label, large.accepts(box.size), large.accepts(9));

let words = new Later<string>();
words.add("one");
words.add("two");
console.log(words.all().join(" "));

const length = plusOne((s: string) => s.length);
const double = plusOne((n: int) => n * 2);
console.log(length("four"), double(box.size));
