// Async arrow functions given to functions, methods and constructors.
// Node.js: node examples/async/run.mjs examples/async/callbacks.ts
// Native:  rust-ts run examples/async/callbacks.ts

interface Order {
  id: int;
  total: int;
}

// The listeners are kept, and called later.
class Bus {
  listeners: ((order: Order) => Promise<void>)[] = [];

  on(listener: (order: Order) => Promise<void>): void {
    this.listeners.push(listener);
  }

  async emit(order: Order): Promise<int> {
    for (const listener of this.listeners) await listener(order);
    return this.listeners.length;
  }
}

async function charge(total: int): Promise<int> {
  if (total > 100) throw new RangeError(`cannot charge ${total}`);
  return total;
}

// The function given is called several times.
async function retry(times: int, work: (attempt: int) => Promise<string>): Promise<string> {
  for (let attempt: int = 1; attempt < times; attempt++) {
    try {
      return await work(attempt);
    } catch (e) {
      console.log(`attempt ${attempt}: ${String(e)}`);
    }
  }
  return await work(times);
}

// An async function made by another one.
function discount(percent: int): (total: int) => Promise<int> {
  return async total => await charge(total - total * percent / 100);
}

export async function main(): Promise<void> {
  const shop = "shop";
  let bus = new Bus();
  bus.on(async order => { console.log(shop, "received", order.id); });
  bus.on(async order => { console.log("charged", await charge(order.total)); });

  const orders: Order[] = [{ id: 1, total: 40 }, { id: 2, total: 150 }];
  for (const order of orders) {
    try {
      console.log(await bus.emit(order), "listeners");
    } catch (e) {
      console.log(String(e));
    }
  }

  console.log(await retry(3, async attempt => {
    if (attempt < 3) throw new Error("not ready");
    return "ready";
  }));

  const half = discount(50);
  console.log(await half(150));
}
