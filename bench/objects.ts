// Classes and recursive objects: binary trees and a stack machine.

const ROUNDS = 4;

interface Tree {
  value: int;
  left?: Tree;
  right?: Tree;
}

function build(depth: int): Tree {
  if (depth === 0) return { value: 1 };
  return { value: depth, left: build(depth - 1), right: build(depth - 1) };
}

function sum(tree: Tree): int {
  let total = tree.value;
  if (tree.left !== undefined) total += sum(tree.left);
  if (tree.right !== undefined) total += sum(tree.right);
  return total;
}

enum Op { Push, Add, Mul, Pop }

interface Instruction {
  op: Op;
  value: int;
}

class Machine {
  private stack: int[] = [];
  steps: int = 0;

  run(code: Instruction[]): int {
    for (const instruction of code) {
      this.steps += 1;
      switch (instruction.op) {
        case Op.Push: this.stack.push(instruction.value); break;
        case Op.Add: { const a = this.take(); const b = this.take(); this.stack.push((a + b) % 10007); break; }
        case Op.Mul: { const a = this.take(); const b = this.take(); this.stack.push((a * b) % 10007); break; }
        default: this.take();
      }
    }
    return this.take();
  }

  private take(): int {
    return this.stack.pop() ?? 0;
  }
}

function program(length: int): Instruction[] {
  let code: Instruction[] = [{ op: Op.Push, value: 3 }];
  for (let i = 0; i < length; i++) {
    code.push({ op: Op.Push, value: i % 100 });
    code.push({ op: i % 3 === 0 ? Op.Mul : Op.Add, value: 0 });
  }
  return code;
}

export function main(): void {
  const code = program(1000);
  for (let round = 0; round < ROUNDS; round++) {
    const start = Date.now();
    let total = 0;
    for (let i = 0; i < 10; i++) total += sum(build(16));
    let machine = new Machine();
    for (let i = 0; i < 40000; i++) total = (total + machine.run(code)) % 1000003;
    console.error(Date.now() - start);
    console.log(total, machine.steps);
  }
}
