// get total(): a value computed at each read, written without parentheses.

interface Line { name: string; price: int; quantity: int }

abstract class Priced {
  abstract get total(): int;

  // A getter of the base class reads the one of the class.
  get label(): string {
    return `${this.total} F`;
  }
}

class Order extends Priced {
  private lines: Line[] = [];

  constructor(private readonly customer: string) {
    super();
  }

  add(line: Line): void {
    this.lines.push(line);
  }

  get name(): string {
    return this.customer;
  }

  get total(): int {
    return this.lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  }

  get isEmpty(): boolean {
    return this.lines.length === 0;
  }

  get largest(): Line | undefined {
    return this.lines.toSorted((a, b) => b.price - a.price).at(0);
  }
}

let order = new Order("Ann");
console.log(order.isEmpty, order.total, order.largest?.name ?? "none");

order.add({ name: "tea", price: 3, quantity: 2 });
order.add({ name: "pan", price: 20, quantity: 1 });
console.log(order.name, order.label, order.largest?.name ?? "none");

const orders = [order, new Order("Bob")];
console.log(orders.filter(o => !o.isEmpty).map(o => o.name).join());
