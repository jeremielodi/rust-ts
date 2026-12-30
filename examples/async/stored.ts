interface Task {
  run: (n: int) => Promise<int>;
}

async function twice(n: int): Promise<int> {
  return n * 2;
}

export async function main(): Promise<void> {
  const task: Task = { run: async n => await twice(n) };
  const prefix: string = "item";
  const labels: ((text: string) => Promise<string>)[] = [
    async text => {
      const count = await twice(2);
      return prefix + text + count.toString();
    }
  ];
  const ops: ((n: int) => Promise<int>)[] = [twice];
  let actions = new Map<string, (n: int) => Promise<int>>([
    ["inc", async n => n + 1]
  ]);
  actions.set("dec", async n => n - 1);
  console.log(await task.run(4), await ops[0](3));
  console.log(await labels[0]("A"), await labels[0]("B"));
  console.log(await actions.get("inc")!(6), await actions.get("dec")!(6));
}
