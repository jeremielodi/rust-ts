import { subtotal } from "@demo/cart";
import { withShipping } from "@demo/cart/fees";

console.log("Total", withShipping(subtotal(12, 2)));
