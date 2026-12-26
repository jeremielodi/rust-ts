// Optional values in conditions and in console.log, as a Node.js backend uses them.
// A missing value is false in a condition, and so are "", 0 and NaN, as in JavaScript.
// Node.js: node --import tsx examples/truthiness.ts
// Native:  rust-ts run examples/truthiness.ts

interface Account {
  id: int;
  email: string;
  nickname?: string;
  score?: double;
  verified?: boolean;
  visits?: int;
}

const accounts: Account[] = [
  { id: 1, email: "ada@example.com", nickname: "ada", score: 9.5, verified: true, visits: 3 },
  { id: 2, email: "bob@example.com", nickname: "", score: 0, verified: false, visits: 0 },
  { id: 3, email: "cy@example.com" },
];

/** The name shown for an account: its nickname when it has a non-empty one. */
function displayName(account: Account): string {
  const nickname = account.nickname;
  if (nickname) {
    return nickname.toUpperCase();
  }
  return account.email;
}

/** The nickname, or "anonymous": the same test in a ternary. */
function label(nickname: string | undefined): string {
  return nickname ? nickname : "anonymous";
}

/** The account with this id, if there is one. */
function findAccount(id: int): Account | undefined {
  return accounts.find(a => a.id === id);
}

/** A guard that leaves early, then works with the account itself. */
function describe(id: int): string {
  const account = findAccount(id);
  if (!account) {
    return `no account ${id}`;
  }
  const score = account.score;
  // A score of 0 counts as no score, as in JavaScript.
  if (!score) {
    return `${account.email}: no score`;
  }
  return `${account.email}: score ${score}`;
}

/** Several tests on the same optional value. */
function isRegular(visits: int | undefined): boolean {
  return visits !== undefined && visits > 1;
}

function hasVisits(visits: int | undefined): boolean {
  // `visits && visits > 1` reads the value after the test.
  if (visits && visits > 1) {
    return true;
  }
  return false;
}

function needsReview(account: Account): boolean {
  // A missing flag is false.
  if (!account.verified) {
    return true;
  }
  return false;
}

/** The first characters of a nickname, when there is one and it is long enough. */
function initials(nickname: string | undefined): string {
  if (!nickname || nickname.length < 2) {
    return "?";
  }
  return nickname.slice(0, 2);
}

/** Counts down a value that may be missing. */
function countdown(start: int | undefined): int {
  let left: int | undefined = start;
  let steps = 0;
  while (left) {
    steps += 1;
    left = (left ?? 0) - 1;
  }
  return steps;
}

for (const account of accounts) {
  console.log(displayName(account), label(account.nickname), needsReview(account));
  console.log("nickname:", account.nickname, "score:", account.score, "visits:", account.visits);
  console.log(`verified=${account.verified} visits=${account.visits}`);
  console.log(isRegular(account.visits), hasVisits(account.visits), initials(account.nickname), countdown(account.visits));
}
console.log(describe(1));
console.log(describe(2));
console.log(describe(4));
const missing: string | undefined = undefined;
console.log(missing, !missing, !!missing);
