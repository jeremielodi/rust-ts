export async function divide(total: int, count: int): Promise<Result<int, string>> {
  if (count === 0) return Err("division by zero");
  return Ok(total / count);
}
