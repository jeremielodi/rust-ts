export namespace Shipping {
  function fee(): int {
    return 5;
  }

  export function withShipping(subtotal: int): int {
    return subtotal + fee();
  }
}
