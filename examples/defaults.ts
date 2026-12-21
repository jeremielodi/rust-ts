function price(unit: int, count = 1, discount?: int): int {
  if (count < 0) {
    throw new Error(`Negative quantity: ${count}`);
  }
  const total = unit * count - (discount ?? 0);
  return total < 0 ? 0 : total;
}

function receipt(total: int, currency = "EUR", label = total === 0 ? "Free" : "Total"): string {
  return `${label}: ${total} ${currency}`;
}

function main(): void {
  console.log(receipt(price(12)));
  console.log(receipt(price(12, 3, 6), "USD"));
  console.log(receipt(price(12, undefined, 15)));
}
