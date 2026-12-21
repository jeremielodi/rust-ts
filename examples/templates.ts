interface Product {
  name: string;
  quantity: int;
}

function describe(product: Product): string {
  return `${product.name}: ${product.quantity} units`;
}

function main(): void {
  const products: Product[] = [
    { name: "Notebook", quantity: 4 },
    { name: "Pencil", quantity: 12 },
  ];
  const labels = products.map((product, index) => `${index + 1}. ${describe(product)}`);
  console.log(`Inventory (${products.length})
${labels.join("\n")}`);
}
