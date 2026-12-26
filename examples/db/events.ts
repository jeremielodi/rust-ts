// Dates in PostgreSQL: Date parameters, and timestamptz, timestamp and date columns read
// into Date fields as pg reads them. Run it like users.ts.
// A Date parameter is an instant: it suits a timestamptz column. A timestamp or a date
// column receives it in the time zone of the server, where pg sends the local time.
import pg from "pg";

interface Event {
  id: int;
  title: string;
  starts: Date;
  ends?: Date;
}

interface Day {
  day: Date;
  noted: Date;
}

// A day in milliseconds.
const DAY_MS: double = 24 * 3600 * 1000;

async function addEvent(pool: pg.Pool, title: string, starts: Date, ends: Date | undefined): Promise<int> {
  const added = await pool.query("INSERT INTO events (title, starts, ends) VALUES ($1, $2, $3) RETURNING id, title, starts, ends", [title, starts, ends]);
  const events = added.rows as Event[];
  return events[0].id;
}

async function eventsFrom(pool: pg.Pool, from: Date): Promise<Event[]> {
  const result = await pool.query("SELECT id, title, starts, ends FROM events WHERE starts >= $1 ORDER BY starts", [from]);
  return result.rows as Event[];
}

export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: process.argv[2] });
  await pool.query("DROP TABLE IF EXISTS events; CREATE TABLE events (id SERIAL PRIMARY KEY, title TEXT NOT NULL, starts TIMESTAMPTZ NOT NULL, ends TIMESTAMPTZ)");
  const kickoff = new Date("2026-12-28T09:00:00Z");
  await addEvent(pool, "kickoff", kickoff, new Date(kickoff.getTime() + 2 * 3600 * 1000));
  await addEvent(pool, "review", new Date("2027-01-04T14:30:00+01:00"), undefined);
  await addEvent(pool, "retro", new Date(Date.UTC(2027, 0, 15, 16)), undefined);

  for (const e of await eventsFrom(pool, new Date("2027-01-01T00:00:00Z"))) {
    console.log(e.id, e.title, e.starts.toISOString(), e.ends?.toISOString() ?? "open");
  }
  const all = await eventsFrom(pool, new Date(0));
  const first = all[0];
  const ends = first.ends;
  if (ends) console.log(first.title, "lasts", (ends.getTime() - first.starts.getTime()) / 60000, "minutes");
  const gap = (all[2].starts.getTime() - all[0].starts.getTime()) / DAY_MS;
  console.log("from first to last:", Math.round(gap * 10) / 10, "days");

  // A date and a timestamp without zone are local times, as pg reads them.
  const days = await pool.query("SELECT DATE '2026-12-26' AS day, TIMESTAMP '2026-12-26 18:30:00' AS noted");
  const dayRows = days.rows as Day[];
  for (const d of dayRows) {
    console.log(d.day.getFullYear(), d.day.getMonth(), d.day.getDate(), d.day.getHours(), d.noted.getHours(), d.noted.getMinutes());
  }
  const now = await pool.query("SELECT NOW() AS day, NOW() AS noted");
  const clocks = now.rows as Day[];
  const clock = clocks[0];
  console.log("server clock is close:", Math.abs(clock.day.getTime() - Date.now()) < 60000);
  await pool.end();
}
