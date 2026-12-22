import { Shipping as Delivery } from "./pricing";
import { add } from "./math";

namespace Discount {
  export function apply(amount: int): int {
    return amount - 2;
  }
}

function main(): void {
  const subtotal = add(24, 6);
  console.log(Delivery.withShipping(Discount.apply(subtotal)));
}
