// Values given by default with ??=, ||= and &&=, and do...while.

interface Options {
  title: string;
  limit?: int;
  tags?: string[];
}

function complete(given: Options): Options {
  let options = { ...given };
  // Only when the value is undefined: 0 stays.
  options.limit ??= 10;
  options.tags ??= ["all"];
  // Also when the text is empty.
  options.title ||= "Untitled";
  return options;
}

for (const o of [complete({ title: "" }), complete({ title: "News", limit: 0, tags: [] })])
  console.log(o.title, o.limit ?? -1, (o.tags ?? []).length);

// The body runs at least once.
function digits(value: int): string {
  let text = "";
  let rest = value;
  do {
    text = `${rest % 10}${text}`;
    rest = Math.trunc(rest / 10);
  } while (rest > 0);
  return text;
}
console.log(digits(0), digits(2026));

// continue goes to the test.
let n = 0;
do {
  n++;
  if (n % 2 === 0) continue;
  console.log("odd", n);
} while (n < 6);
