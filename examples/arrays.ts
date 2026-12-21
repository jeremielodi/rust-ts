function main(): void {
  const values = [1, 2, 3, 4, 5, 6];
  const factor = 3;
  const scaled = values.filter(n => n % 2 === 0).map(n => n * factor);
  console.log(scaled.join(", "));
  console.log(values.includes(3), scaled.includes(3));

  const names = ["Ada", "Grace", "Linus"];
  const labels = names.map((name, index) => {
    const number = index + 1;
    return "#" + number + " " + name.toUpperCase();
  });
  console.log(labels.join(" | "));
  console.log(names.join());
}
