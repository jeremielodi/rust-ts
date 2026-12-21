interface Node {
  value: int;
  next?: Node;
}

interface Tree {
  value: int;
  left?: Tree;
  right?: Tree;
}

function listSum(node: Node): int {
  return node.value + match(node.next, {
    Some: (next) => listSum(next),
    None: () => 0,
  });
}

function treeSum(node: Tree): int {
  const left = match(node.left, {
    Some: (child) => treeSum(child),
    None: () => 0,
  });
  const right = match(node.right, {
    Some: (child) => treeSum(child),
    None: () => 0,
  });
  return left + node.value + right;
}

function main(): void {
  const list: Node = { value: 1, next: { value: 2, next: { value: 3 } } };
  let tree: Tree = { value: 4, left: { value: 2, right: { value: 3 } } };
  tree.right = { value: 5 };
  console.log(listSum(list), treeSum(tree));
}
