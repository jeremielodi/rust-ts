// Timers in an Express application: a route schedules a reminder and answers at once, a job
// runs in the background from the start, as in a real Node.js backend.
// Node.js: node --import tsx examples/http/reminders.ts
import express from "express";

const app = express();

app.get("/remind", (req, res) => {
  const name = (req.query.name as string | undefined) ?? "nobody";
  const delay = 20;
  // The reply leaves now; the reminder comes later.
  setTimeout(() => console.log(`reminder for ${name}`), delay);
  res.json({ scheduled: name, delay });
});

app.get("/health", (req, res) => {
  res.send("ok");
});

// A background job, which does not keep the server alive by itself.
setInterval(() => console.log("cleanup"), 60 * 60 * 1000).unref();

app.listen(3000, () => console.log("Server on :3000"));
