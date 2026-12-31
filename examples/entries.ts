// Lists of [key, value] pairs, forEach on a Map and a Set, and Array.isArray.

interface Player {
  id: int;
  name: string;
  points: int;
  badges?: string[];
}

const players: Player[] = [
  { id: 7, name: "Ada", points: 120, badges: ["founder", "helper"] },
  { id: 3, name: "Linus", points: 45 },
  { id: 5, name: "Grace", points: 90, badges: [] },
];

// An array literal is a pair where a list of entries is expected.
const byId = new Map(players.map(p => [p.id, p]));
console.log(byId.get(3)?.name ?? "nobody");

const points = Object.fromEntries(players.map(p => [p.name, p.points]));
console.log(Object.keys(points).join(", "));

// The entries of an object, changed one by one.
const best = Object.fromEntries(Object.entries(points).filter(([, n]) => n >= 90));
for (const [name, n] of Object.entries(best)) console.log(name, n);

// Integer keys become texts, and come first in increasing order.
const names = Object.fromEntries(players.map(p => [p.id, p.name]));
console.log(Object.entries(names).map(([id, name]) => `${id}:${name}`).join(" "));

// The value, then the key, in insertion order.
let total = 0;
byId.forEach((player, id) => {
  if (player.points < 50) return;
  total += player.points;
  console.log(id, player.name);
});
console.log(total);

const words = new Set(["to", "be", "or", "not", "to", "be"]);
words.forEach(word => console.log(word.length, word));

// A copy of another collection.
let more = new Set(words);
more.add("question");
console.log(words.size, more.size);

// true for an array, false when it is absent.
function badges(player: Player): string {
  return Array.isArray(player.badges) && player.badges.length > 0 ? player.badges.join("+") : "none";
}
for (const player of players) console.log(player.name, badges(player));
