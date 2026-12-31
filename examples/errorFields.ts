// Errors that carry a status and a code, as the errors of a Node.js backend do.
// An interface that extends Error declares the fields; Object.assign gives them to an error.
// Node.js: node --import tsx --import ./prelude/node.mjs examples/errorFields.ts
// Native:  rust-ts run examples/errorFields.ts

interface HttpError extends Error {
  status?: int;
  code?: string;
  fields?: string[];
}

const fail = (status: int, code: string, message: string, fields?: string[]): HttpError =>
  Object.assign(new Error(message), { status, code, fields });

interface Order {
  id: int;
  customer: string;
  quantity: int;
}

function check(order: Order): Order {
  let missing: string[] = [];
  if (order.customer === "") missing.push("customer");
  if (order.quantity <= 0) missing.push("quantity");
  if (missing.length > 0) throw fail(400, "INVALID", "invalid order", missing);
  if (order.quantity > 100) throw new RangeError("too many");
  return order;
}

function save(order: Order): string {
  try {
    return `saved ${check(order).id}`;
  } catch (e) {
    const err = e as HttpError;
    // The errors that have no status become a conflict.
    if (err.status === undefined) throw fail(409, "CONFLICT", err.message);
    throw err;
  }
}

/** The answer of a route: 500 when the error says nothing. */
function answer(err: HttpError): string {
  const detail = err.fields !== undefined ? ` (${err.fields.join(", ")})` : "";
  return `${err.status ?? 500} ${err.code ?? "INTERNAL"}: ${err.message}${detail}`;
}

const orders: Order[] = [
  { id: 1, customer: "Ada", quantity: 2 },
  { id: 2, customer: "", quantity: 0 },
  { id: 3, customer: "Linus", quantity: 500 },
];
for (const order of orders) {
  try {
    console.log(save(order));
  } catch (e) {
    console.log(answer(e as HttpError));
  }
}
console.log(answer(new Error("unknown")));
