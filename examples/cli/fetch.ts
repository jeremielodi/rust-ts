export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("usage: fetch <url>");
    return;
  }
  const response = await fetch(args[0]);
  const body = await response.text();
  console.log(response.status, response.ok, body);
}
