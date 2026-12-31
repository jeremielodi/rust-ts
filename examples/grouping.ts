// Putting the elements of a list in groups, and changing the values of a dictionary in place.

interface Order {
  city: string;
  product: string;
  quantity: int;
}

const orders: Order[] = [
  { city: "Goma", product: "rice", quantity: 3 },
  { city: "Bukavu", product: "beans", quantity: 5 },
  { city: "Goma", product: "oil", quantity: 1 },
];

// The list of a city is created with its first order.
let byCity: Record<string, Order[]> = {};
for (const order of orders) {
  (byCity[order.city] ??= []).push(order);
}
for (const [city, list] of Object.entries(byCity)) {
  console.log(city, list.map(o => o.product).join("+"));
}

// The same, in two steps.
let products: Record<string, string[]> = {};
for (const order of orders) {
  if (!products[order.city]) products[order.city] = [];
  products[order.city].push(order.product);
}
console.log(products["Goma"].length, products["Goma"][1]);

// Totals: += on a key that is set.
let totals: Record<string, int> = {};
for (const order of orders) {
  totals[order.city] ??= 0;
  totals[order.city] += order.quantity;
}
console.log(JSON.stringify(totals));

// reduce changes its accumulator and gives it back.
const counts = orders.reduce((acc: Record<string, int>, order) => {
  acc[order.city] = (acc[order.city] ?? 0) + 1;
  return acc;
}, {});
console.log(JSON.stringify(counts));

// Object.groupBy and Map.groupBy.
const sizes: Partial<Record<string, Order[]>> = Object.groupBy(orders, order => (order.quantity > 2 ? "large" : "small"));
console.log(sizes["large"]?.length, sizes["small"]?.length, sizes["none"]?.length ?? 0);
for (const [quantity, list] of Map.groupBy(orders, ({ quantity }) => quantity)) {
  console.log(quantity, list[0].product);
}

// Dictionaries of dictionaries.
let stock: Record<string, Record<string, int>> = {};
for (const { city, product, quantity } of orders) (stock[city] ??= {})[product] = quantity;
stock["Goma"]["rice"] -= 1;
console.log(JSON.stringify(stock));

// An optional field.
interface Article {
  title: string;
  tags?: string[];
}
let article: Article = { title: "News" };
(article.tags ??= []).push("press");
console.log(article.title, article.tags?.join());
