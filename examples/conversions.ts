function nextByte(x: u8): u8 {
  requires(x < 255);
  ensures(result => result > x);
  return x + 1;
}

function main(): void {
  const value: u32 = 300;
  const small = value as u8;
  const wide: u64 = value as u64;
  const index: usize = 1;
  console.log(small, wide, tryInto<u8>(value).isErr(), nextByte(8));

  const parts = "red,green,blue".split(",");
  console.log(parts[index], parseInt("42").unwrap(), parseInt<u8>("ff", 16).unwrap());
  console.log(parseInt("7x").isErr(), parseInt<u8>("256").isErr());

  const text = "é🌍!";
  console.log(text.length, text.chars().length, text.slice(1, -1), text.charAt(0));
}
