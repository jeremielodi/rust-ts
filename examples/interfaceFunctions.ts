// Each step of a price gives a function; the steps are kept in one list. A variable gets its
// value in the branches: Rust declares it without the first one, which nothing reads.
interface Step {
  label(): string;
  prepare(rate: int): (price: int) => int;
}

class Discount implements Step {
  label(): string {
    return "discount";
  }

  prepare(rate: int): (price: int) => int {
    return price => price - price * rate / 100;
  }
}

class Shipping implements Step {
  free: int = 50;

  label(): string {
    return "shipping";
  }

  prepare(rate: int): (price: int) => int {
    const free = this.free;
    return price => price >= free ? price : price + rate;
  }
}

function size(price: int): string {
  let name = "";
  if (price > 80) name = "large";
  else if (price > 40) name = "medium";
  else name = "small";
  return name;
}

const steps: Step[] = [new Discount(), new Shipping()];
let total = 60;
for (const step of steps) {
  const apply = step.prepare(20);
  total = apply(total);
  console.log(step.label(), total, size(total));
}
