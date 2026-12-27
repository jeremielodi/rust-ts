// The TypeScript version of the statistics, run by Node.js. rust-ts uses stats.rs instead:
// the same functions, written by hand in Rust, with the same types.
import { Order } from "./models";

/** A 32-bit FNV-1a hash of bytes, as a signed int. */
export function checksum(data: byte[]): int {
  let hash = 0x811c9dc5 | 0;
  for (const b of data) hash = Math.imul(hash ^ b, 0x01000193);
  return hash;
}

/** Lowers every total by a rate, in place. */
export function applyDiscount(orders: Order[], rate: double): void {
  for (const order of orders) order.total = order.total * (1 - rate);
}

/** The order with the largest total, if any. */
export function largest(orders: Order[]): Order | undefined {
  let best: Order | undefined = undefined;
  for (const order of orders) {
    if (best === undefined || order.total > best.total) best = order;
  }
  return best;
}

/** The median of values, which it sorts. */
export function median(values: double[]): double {
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  return values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

/** A customer name as a label. */
export function label(customer: string): string {
  return customer.charAt(0).toUpperCase() + customer.slice(1);
}
