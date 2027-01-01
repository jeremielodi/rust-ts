// static next: a field of the class itself, shared by all its objects.

class Ticket {
  // Each new ticket takes the next number.
  private static next: int = 1;
  static open = 0;

  /** The price of a ticket, by kind. */
  static readonly PRICES: Map<string, int> = new Map<string, int>([["child", 5], ["adult", 12]]);
  static readonly UNIT = "F";

  readonly id: int;

  constructor(readonly kind: string) {
    this.id = Ticket.next++;
    Ticket.open++;
  }

  close(): void {
    Ticket.open--;
  }

  get label(): string {
    return `#${this.id} ${this.kind}: ${Ticket.PRICES.get(this.kind) ?? 0} ${Ticket.UNIT}`;
  }

  // In a static method, `this` is the class.
  static summary(): string {
    return `${this.open} open, next is #${this.next}`;
  }
}

const first = new Ticket("adult");
let second = new Ticket("child");
console.log(first.label);
console.log(second.label);
console.log(Ticket.summary());

second.close();
console.log(Ticket.summary());
