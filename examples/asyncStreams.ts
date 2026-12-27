// Async generators, as a Node.js backend reads a paged API: each page is fetched only when
// the loop asks for more, a second generator filters the rows on the way, and the loop
// stops early once it has what it needs (the pages after it are never fetched).
// Node.js: node --import tsx examples/async/run.mjs examples/asyncStreams.ts
// Native:  rust-ts run examples/asyncStreams.ts

export interface Order {
  id: int;
  customer: string;
  total: double;
}

const customers = ["ada", "bob", "eve"];

/** One page of orders, as a query that takes 10 ms. */
async function fetchPage(page: int, size: int): Promise<Order[]> {
  await new Promise(resolve => setTimeout(resolve, 10));
  console.log(`page ${page} fetched`);
  let orders: Order[] = [];
  for (let i = 0; i < size; i++) {
    const id = page * size + i + 1;
    orders.push({ id, customer: customers[id % 3], total: (id as double) * 12.5 });
  }
  return orders;
}

/** Every order, page after page: the next page is fetched when the loop needs it. */
async function* allOrders(pages: int, size: int): AsyncGenerator<Order> {
  for (let page = 0; page < pages; page++) {
    const orders = await fetchPage(page, size);
    for (const order of orders) yield order;
  }
}

/** The orders of one customer, read from another stream. */
async function* ordersOf(customer: string, orders: AsyncGenerator<Order>): AsyncGenerator<Order> {
  for await (const order of orders) {
    if (order.customer !== customer) continue;
    yield order;
  }
}

/** A countdown that waits between its values. */
async function* countdown(from: int): AsyncGenerator<int> {
  for (let n = from; n > 0; n--) {
    yield n;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

export async function main(): Promise<void> {
  // The pipeline: pages → orders → the orders of "bob".
  let spent: double = 0;
  for await (const order of ordersOf("bob", allOrders(3, 4))) {
    spent += order.total;
    console.log(`#${order.id} ${order.customer} ${order.total}`);
  }
  console.log(`bob spent ${spent}`);

  // Leaving early: the third page is never fetched.
  let big: int[] = [];
  for await (const order of allOrders(3, 4)) {
    if (order.total > 60) big.push(order.id);
    if (big.length === 2) break;
  }
  console.log(`first big orders: ${big.join(", ")}`);

  for await (const n of countdown(3)) console.log(`${n}...`);
  console.log("done");
}
