// Rate limits with express-rate-limit: the requests of each client IP address, counted in
// memory over a window of time, refused with 429 Too Many Requests past the limit.
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";

interface Credentials {
  email: string;
  password: string;
}

const app = express();

// The whole API: 100 requests per 15 minutes, announced by the RateLimit headers.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

// Five login attempts per hour, refused with a JSON message.
const loginLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: "Too many login attempts, please try again in an hour" },
});

/** Every reply says which version of the API answered it. */
function apiVersion(req: Request, res: Response, next: NextFunction) {
  res.set("X-Api-Version", "2");
  next();
}

app.use(express.json());
app.use(apiVersion);
app.use("/api", apiLimiter);

app.get("/api/status", (req, res) => {
  res.json({ status: "ok" });
});

app.post("/api/login", loginLimiter, (req, res) => {
  const credentials: Credentials = req.body;
  if (credentials.password !== "secret") {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  res.json({ token: "token-" + credentials.email });
});

// Three searches a minute, with the RateLimit header of draft 7.
app.get("/search", rateLimit({ windowMs: 60 * 1000, max: 3, standardHeaders: "draft-7", message: "Slow down" }), (req, res) => {
  res.send("results");
});

app.listen(3000, () => console.log("Server on :3000"));
