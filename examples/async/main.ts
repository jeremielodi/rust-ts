import { divide } from "./service";

async function describe(count: int): Promise<string> {
  const result = await divide(12, count);
  return match(result, {
    Ok: value => "share: " + value,
    Err: message => "error: " + message,
  });
}

async function main(): Promise<void> {
  console.log(await describe(3));
  console.log(await describe(0));
}
