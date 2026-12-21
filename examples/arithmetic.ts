interface Line {
  price: double;
  quantity: double;
  discount?: double;
}

function total(line: Line): double {
  const gross = line.price * line.quantity;
  const rate = line.discount ?? 0;
  return gross * (1 - rate);
}

function main(): void {
  const first = total({ price: 100, quantity: 2 });
  const second = total({ price: 100, quantity: 2, discount: 0.15 });
  console.log(first, second, first + second);
}
