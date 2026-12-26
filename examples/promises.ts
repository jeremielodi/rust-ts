// Promise.all and waits, as a Node.js backend loads a page: the count and the rows at the
// same time, the details of each item together, a retry after a pause.
// The waits overlap: the slower call does not delay the faster one.
// Node.js: node --import tsx examples/async/run.mjs examples/promises.ts
// Native:  rust-ts run examples/promises.ts

interface Item {
  id: int;
  name: string;
}

const items: Item[] = [
  { id: 1, name: "pen" },
  { id: 2, name: "ink" },
  { id: 3, name: "pad" },
];

/** The number of items, as a count query that takes 60 ms. */
async function countItems(): Promise<int> {
  await new Promise(resolve => setTimeout(resolve, 60));
  console.log("count ready");
  return items.length;
}

/** A page of items, as a query that takes 20 ms. */
async function pageOfItems(limit: int): Promise<Item[]> {
  await new Promise(resolve => setTimeout(resolve, 20));
  console.log("page ready");
  return items.slice(0, limit);
}

/** The stock of an item: the later items answer first. */
async function stockOf(item: Item): Promise<int> {
  await new Promise<void>(resolve => {
    setTimeout(resolve, 80 - item.id * 20);
  });
  console.log(`stock of ${item.name} ready`);
  return item.id * 10;
}

export async function main(): Promise<void> {
  const started = "loading";
  console.log(started);
  // Both calls run together: the page is ready before the count.
  const [total, page] = await Promise.all([countItems(), pageOfItems(2)]);
  console.log(`total=${total} page=${page.length} first=${page[0].name}`);

  // One future per item; the results keep the order of the items.
  const stocks = await Promise.all(items.map(async (item) => {
    const stock = await stockOf(item);
    return `${item.name}: ${stock} (${started})`;
  }));
  console.log(stocks.join(", "));

  // An arrow that returns the call is awaited too.
  const again = await Promise.all(items.map(item => stockOf(item)));
  console.log(again.join("+"));

  // A pause before a retry.
  await new Promise(r => setTimeout(r, 10));
  console.log("done");
}
