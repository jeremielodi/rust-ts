use std::time::Instant;

struct Tree {
    value: i32,
    left: Option<Box<Tree>>,
    right: Option<Box<Tree>>,
}

fn build(depth: i32) -> Tree {
    if depth == 0 {
        return Tree { value: 1, left: None, right: None };
    }
    Tree { value: depth, left: Some(Box::new(build(depth - 1))), right: Some(Box::new(build(depth - 1))) }
}

fn sum(tree: &Tree) -> i32 {
    tree.value + tree.left.as_deref().map_or(0, sum) + tree.right.as_deref().map_or(0, sum)
}

#[derive(Clone, Copy)]
enum Op {
    Push,
    Add,
    Mul,
    #[allow(dead_code)]
    Pop,
}

struct Instruction {
    op: Op,
    value: i32,
}

#[derive(Default)]
struct Machine {
    stack: Vec<i32>,
    steps: i32,
}

impl Machine {
    fn run(&mut self, code: &[Instruction]) -> i32 {
        for instruction in code {
            self.steps += 1;
            match instruction.op {
                Op::Push => self.stack.push(instruction.value),
                Op::Add => {
                    let (a, b) = (self.take(), self.take());
                    self.stack.push((a + b) % 10007);
                }
                Op::Mul => {
                    let (a, b) = (self.take(), self.take());
                    self.stack.push((a * b) % 10007);
                }
                Op::Pop => {
                    self.take();
                }
            }
        }
        self.take()
    }

    fn take(&mut self) -> i32 {
        self.stack.pop().unwrap_or(0)
    }
}

fn program(length: i32) -> Vec<Instruction> {
    let mut code = vec![Instruction { op: Op::Push, value: 3 }];
    for i in 0..length {
        code.push(Instruction { op: Op::Push, value: i % 100 });
        code.push(Instruction { op: if i % 3 == 0 { Op::Mul } else { Op::Add }, value: 0 });
    }
    code
}

fn main() {
    let code = program(1000);
    for _ in 0..4 {
        let start = Instant::now();
        let mut total = 0;
        for _ in 0..10 {
            total += sum(&build(16));
        }
        let mut machine = Machine::default();
        for _ in 0..40_000 {
            total = (total + machine.run(&code)) % 1000003;
        }
        eprintln!("{}", start.elapsed().as_millis());
        println!("{total} {}", machine.steps);
    }
}
