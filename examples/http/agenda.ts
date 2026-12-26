// Dates in an Express application: dates read from the query string, compared and sent
// in JSON replies as ISO text, as JSON.stringify writes them.
// Node.js: node --import tsx examples/http/agenda.ts
import express from "express";

interface Meeting {
  title: string;
  starts: Date;
  minutes: int;
}

// A day in milliseconds.
const DAY_MS: double = 24 * 3600 * 1000;

const meetings: Meeting[] = [
  { title: "planning", starts: new Date("2026-12-28T09:00:00Z"), minutes: 30 },
  { title: "review", starts: new Date("2027-01-04T14:30:00Z"), minutes: 60 },
  { title: "retro", starts: new Date("2027-01-15T16:00:00Z"), minutes: 45 },
];

const app = express();

// GET /meetings?from=2027-01-01: the meetings from a date on.
app.get("/meetings", (req, res) => {
  const text = (req.query.from as string | undefined) ?? "2026-01-01";
  const from = new Date(text);
  if (Number.isNaN(from.getTime())) {
    res.status(400).json({ error: "from is not a date" });
    return;
  }
  const found = meetings.filter(m => m.starts >= from);
  res.json(found);
});

// GET /meetings/next?after=...: the first meeting after a date, with its end and the days before it.
app.get("/meetings/next", (req, res) => {
  const after = new Date((req.query.after as string | undefined) ?? "2026-12-26T00:00:00Z");
  const next = meetings.find(m => m.starts.getTime() > after.getTime());
  if (!next) {
    res.status(404).json({ error: "no meeting" });
    return;
  }
  const ends = new Date(next.starts.getTime() + (next.minutes as double) * 60000);
  res.json({
    title: next.title,
    starts: next.starts,
    ends,
    day: next.starts.toISOString().slice(0, 10),
    daysAway: Math.ceil((next.starts.getTime() - after.getTime()) / DAY_MS),
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "OK", invalid: new Date("later") });
});

app.listen(3000, () => console.log("Server on :3000"));
