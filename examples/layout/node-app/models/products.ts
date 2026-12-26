// The products of the shop, shared by the server and the report script.
export interface Product {
  id: int;
  name: string;
  price: double;
  stock: double;
}

export const products: Product[] = [
  { id: 1, name: "Pen", price: 1.5, stock: 120 },
  { id: 2, name: "Notebook", price: 3.25, stock: 40 },
  { id: 3, name: "Backpack", price: 24.9, stock: 0 },
];

/** The value of the stock of a product, rounded to the cent. */
export function stockValue(product: Product): double {
  return Math.round(product.price * product.stock * 100) / 100;
}
