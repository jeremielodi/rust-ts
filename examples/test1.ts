export interface Line {
  price: number;
  quantity: number;
  discount?: number;
}

export function lineTotal(line: Line): number {
  const gross = line.price * line.quantity;
  const rate = line.discount ?? 0;
  return gross * (1 - rate);
}
