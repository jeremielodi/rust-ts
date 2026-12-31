// The errors of the calls of a Promise.all reach a try/catch: a page that loads several
// things at once answers with the first error.
// All the calls run to their end; then the catch receives the first error that happened.
// Node.js: node --import tsx examples/async/run.mjs examples/async/promiseErrors.ts
// Native:  rust-ts run examples/async/promiseErrors.ts

interface Order {
  id: int;
  customer: string;
}

const orders: Order[] = [
  { id: 1, customer: "Ada" },
  { id: 2, customer: "Linus" },
];

async function pause(ms: int): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

async function findOrder(id: int): Promise<Order> {
  await pause(20);
  const order = orders.find(o => o.id === id);
  if (order === undefined) throw new Error(`order ${id} not found`);
  return order;
}

async function countLines(id: int): Promise<int> {
  await pause(5);
  if (id > 100) throw new RangeError(`no lines for ${id}`);
  return id * 3;
}

async function title(): Promise<string> {
  await pause(1);
  return "Order";
}

/** The errors of the calls go to the caller. */
async function page(id: int): Promise<string> {
  const [name, order, lines] = await Promise.all([title(), findOrder(id), countLines(id)]);
  return `${name} ${order.id}: ${order.customer}, ${lines} lines`;
}

/** An error thrown in the arrow function goes to the caller too. */
async function customers(ids: int[]): Promise<string[]> {
  return await Promise.all(ids.map(async (id) => {
    const order = await findOrder(id);
    if (order.customer.length > 4) throw new TypeError(`${order.customer} is too long`);
    return order.customer;
  }));
}

async function archive(id: int): Promise<void> {
  const order = await findOrder(id);
  console.log("archived", order.customer);
}

export async function main(): Promise<void> {
  // 500: both calls fail; the lines answer first.
  for (const id of [1, 7, 500]) {
    try {
      console.log(await page(id));
    } catch (e) {
      console.log(String(e));
    }
  }

  for (const ids of [[1, 1], [1, 2]]) {
    try {
      const names = await customers(ids);
      console.log(names.join(", "));
    } catch (e) {
      console.log((e as Error).message);
    }
  }

  // The arrow function may return nothing.
  try {
    await Promise.all([1, 9].map(async (id) => {
      await archive(id);
    }));
  } catch (e) {
    console.log((e as Error).message);
  } finally {
    console.log("done");
  }
}
