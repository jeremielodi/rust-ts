// One error handler answers for the whole server: what a route, a middleware or a function
// that they call throws reaches app.use((err, req, res, next) => ...), without try or next(err).
// Run it: rust-ts run examples/http/errorHandler.ts, then open http://localhost:3000/orders/9
import express, { type NextFunction, type Request, type Response } from "express";

interface HttpError extends Error {
  status?: int;
}

interface Order { id: string; total: double }

const fail = (status: int, message: string): HttpError => Object.assign(new Error(message), { status });

class Orders {
  private orders: Order[] = [{ id: "7", total: 12.5 }, { id: "8", total: 3 }];

  find(id: string): Order {
    const order = this.orders.find(o => o.id === id);
    if (order === undefined) throw fail(404, `no order ${id}`);
    return order;
  }
}

async function price(id: string): Promise<double> {
  await new Promise<void>(resolve => setTimeout(resolve, 1));
  return new Orders().find(id).total;
}

const app = express();
let served: int = 0;

// A middleware that refuses a request throws too.
app.use("/orders", (req, res, next) => {
  if (req.query.key === "bad") throw fail(401, "unknown key");
  next();
});

app.get("/orders/:id", (req, res) => {
  served++;
  res.json({ order: new Orders().find(req.params.id), served });
});

// A rejected promise reaches the handler, as in Express 5.
app.get("/orders/:id/price", async (req, res) => {
  const total = await price(req.params.id);
  res.json({ total });
  // The reply is sent.
});

app.get("/ids", (req, res) => {
  const ids: int[] = JSON.parse((req.query.list as string | undefined) ?? "[1, 2]");
  res.json(ids.map(id => id * 2));
});

// The first handler keeps what it knows, and gives the others to the next one.
app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  const status = err.status;
  if (status === undefined || res.headersSent) return next(err);
  res.status(status).json({ error: err.message, path: req.path });
});

app.use((err: HttpError, req: Request, res: Response, next: NextFunction) => {
  console.error(`${req.method} ${req.path}: ${err.message}`);
  res.status(500).json({ error: err.name });
});

app.listen(Number(process.env.PORT ?? "3000"), () => console.log("ready"));
