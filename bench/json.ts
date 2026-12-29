// JSON: reading a typed list of orders, then totals per customer.

const ROUNDS = 4;

interface Line {
  product: string;
  price: double;
  count: int;
}

interface Order {
  id: int;
  customer: string;
  paid: boolean;
  lines: Line[];
}

function source(count: int): string {
  let text = "[";
  for (let i = 0; i < count; i++) {
    if (i > 0) text += ",";
    text += `{"id":${i},"customer":"customer ${i % 50}","paid":${i % 3 === 0},"lines":[`;
    text += `{"product":"book","price":${i % 40}.5,"count":${i % 4}},{"product":"pen","price":1.25,"count":2}]}`;
  }
  return text + "]";
}

function total(order: Order): double {
  let sum = 0.0;
  for (const line of order.lines) sum += line.price * (line.count as double);
  return sum;
}

export function main(): void {
  const text = source(100000);
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    let sum = 0.0;
    for (let i = 0; i < 4; i++) {
      const orders: Order[] = JSON.parse(text);
      for (const order of orders) {
        if (order.paid && order.customer !== "customer 7") sum += total(order);
      }
    }
    console.error(Date.now() - start);
    console.log(Math.round(sum));
  }
}
