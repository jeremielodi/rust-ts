// Dates written for a language: toLocaleDateString, toLocaleTimeString and toLocaleString.
//   rust-ts run examples/dateTexts.ts

interface Meeting {
  title: string;
  at: Date;
}

// The language and the time zone are known when the program compiles.
function invitation(m: Meeting): string {
  const day = m.at.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Kinshasa" });
  const hour = m.at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kinshasa" });
  return `${m.title} : ${day} à ${hour}`;
}

// The language and the time zone of a user are known when the program runs.
function forUser(d: Date, language: string, zone: string): string {
  return d.toLocaleString(language, { dateStyle: "medium", timeStyle: "short", timeZone: zone });
}

// An unknown time zone is a RangeError.
function isTimeZone(zone: string): boolean {
  try {
    new Date(0).toLocaleString("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const meeting: Meeting = { title: "Budget", at: new Date("2026-09-01T13:30:00Z") };
console.log(invitation(meeting));

for (const language of ["fr-FR", "fr-CA", "en-US", "en-GB", "en-CA", "sv-SE"]) {
  console.log(language, forUser(meeting.at, language, "Europe/Paris"));
}
console.log(forUser(meeting.at, "en-US", "America/New_York"));
console.log(forUser(meeting.at, "en-US", "+05:30"));

// Swedish writes the date as a database does.
console.log(meeting.at.toLocaleDateString("sv-SE", { timeZone: "UTC" }));

console.log(isTimeZone("Asia/Tokyo"), isTimeZone("Mars/Base"));

// Without timeZone, the text is in local time.
const local = new Date(2026, 11, 31, 9, 5);
console.log(local.toLocaleDateString("fr-FR"), local.toLocaleTimeString("en-US"));
