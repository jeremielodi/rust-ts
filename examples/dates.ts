// Dates: parsing ISO text, local and UTC parts, setters, arithmetic on the times,
// invalid dates and the ISO output. The local parts follow the time zone of the machine,
// for Node.js and for the native program alike.

// A day in milliseconds: a double, as the times of the dates.
const DAY_MS: double = 24 * 3600 * 1000;

interface Invoice {
  number: string;
  issued: Date;
  due: Date;
}

/** The day after a date, at the same time. */
function nextDay(d: Date): Date {
  return new Date(d.getTime() + DAY_MS);
}

/** Whole days from one date to another. */
function daysBetween(from: Date, to: Date): int {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

/** The text of a date as given by a form: undefined when it is not a date. */
function readDate(text: string): Date | undefined {
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return undefined;
  return d;
}

/** The first day of the next month, at midnight in local time. */
function startOfNextMonth(d: Date): Date {
  let first = new Date(d.getTime());
  first.setDate(1);
  first.setMonth(first.getMonth() + 1);
  first.setHours(0, 0, 0, 0);
  return first;
}

function describe(invoice: Invoice, today: Date): void {
  const late = invoice.due < today;
  console.log(`${invoice.number}: issued ${invoice.issued.toISOString().slice(0, 10)}, due in ${daysBetween(today, invoice.due)} days, late: ${late}`);
}

export function main(): void {
  const issued = new Date("2026-03-27T09:15:00Z");
  console.log(issued);
  console.log(issued.toISOString(), issued.toUTCString());
  console.log(issued.getUTCFullYear(), issued.getUTCMonth() + 1, issued.getUTCDate(), issued.getUTCDay(), issued.getUTCHours());

  // Local parts: the zone of the machine.
  const meeting = new Date(2026, 11, 24, 18, 30);
  console.log(meeting.getFullYear(), meeting.getMonth(), meeting.getDate(), meeting.getHours(), meeting.getMinutes());
  console.log(meeting.toISOString(), meeting.getTimezoneOffset());

  const due = nextDay(issued);
  console.log(due.toISOString(), daysBetween(issued, due));
  const invoice: Invoice = { number: "F-102", issued, due: new Date(issued.getTime() + 30 * DAY_MS) };
  describe(invoice, new Date("2026-04-10T00:00:00Z"));
  describe(invoice, new Date("2026-05-01T00:00:00Z"));

  // Setters roll over like JavaScript: January 31 plus one month is March 3.
  let end = new Date(Date.UTC(2026, 0, 31));
  end.setUTCMonth(1);
  console.log(end.toISOString());
  end.setUTCDate(end.getUTCDate() + 30);
  end.setUTCHours(23, 59, 59, 999);
  console.log(end.toISOString());
  console.log(startOfNextMonth(meeting).getDate(), startOfNextMonth(meeting).getMonth(), startOfNextMonth(meeting).getHours());

  // Text read from outside: ISO dates, dates and times, or nothing usable.
  for (const text of ["2026-02-30", "2026-12-26", "2026-12-26T10:00:00.5Z", "2026-12-26T10:00:00+01:00", "+002026-12-26T00:00:00Z", "2026-13-01", "soon"]) {
    const d = readDate(text);
    console.log(text, d ? d.toISOString() : "not a date");
  }
  const bad = new Date("soon");
  console.log(bad, Number.isNaN(bad.getTime()), Date.parse("2026-12-26T10:00:00Z"));

  // The clock: Date.now() moves forward.
  const started = Date.now();
  const now = new Date();
  console.log(started > 1767225600000, now.getTime() >= started, now > issued);
}
