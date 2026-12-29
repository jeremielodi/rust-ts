// Press Ctrl+C within five seconds.
export async function main(): Promise<void> {
  console.log("Waiting for SIGINT");
  const received = await waitForSignal("SIGINT", 5000);
  console.log(received);
}
