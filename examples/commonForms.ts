// Short forms of JavaScript that many programs use.

interface Seat {
  row: int;
  label: string;
  taken: boolean;
}

interface Plan {
  room: string;
  seats: Seat[];
}

class Journal {
  constructor(name: string) {
    console.log(`journal ${name} opened`);
  }
}

// An array made from its length: the function receives each index.
const letters = ["A", "B", "C"];
const seats: Seat[] = Array.from({ length: 6 }, (_, i) => ({
  row: 1 + i % 2,
  label: letters[i % 3],
  taken: false,
}));
const plan: Plan = { room: "Blue", seats };
console.log(plan.seats.map(s => `${s.row}${s.label}`).join(" "));

// 0, 1, 2, 3
const days = 4;
console.log([...Array(days).keys()].join());

// Array.from with a function reads any collection.
console.log(Array.from(new Set(letters), x => x.toLowerCase()).join(""));

// The characters of a text.
console.log([..."été"].reverse().join(""));

// A deep copy: the first plan does not change.
let draft = structuredClone(plan);
draft.room = "Green";
draft.seats[0].taken = true;
console.log(plan.room, plan.seats[0].taken, draft.room, draft.seats[0].taken);

// Two variables that move together.
function isPalindrome(text: string): boolean {
  const chars = [...text];
  for (let i = 0, j = chars.length - 1; i < j; i++, j--) {
    if (chars[i] !== chars[j]) return false;
  }
  return true;
}
console.log(isPalindrome("kayak"), isPalindrome("canoe"));

// ++n on its own line is n++.
let visits = 0;
for (let i = 0; i < 3; ++i) ++visits;
console.log(visits);

// The text of a URL; a bad one gives a URIError.
function readName(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch (e) {
    return `refused: ${(e as Error).message}`;
  }
}
console.log(readName("caf%C3%A9%20%26%20th%C3%A9"));
console.log(readName("100%"));
console.log(encodeURI("https://example.org/a b?q=é"));

// The constructor does the work: its object is not kept.
new Journal("main");
