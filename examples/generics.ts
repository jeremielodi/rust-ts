function identity<T>(value: T): T {
  return value;
}

function first<T>(values: T[]): T {
  return values[0];
}

class Pair<A, B> {
  left: A;
  right: B;

  constructor(left: A, right: B) {
    this.left = left;
    this.right = right;
  }

  second(): B {
    return this.right;
  }
}

interface Scored {
  score(): int;
}

class Player implements Scored {
  points: int;

  constructor(points: int) {
    this.points = points;
  }

  score(): int {
    return this.points;
  }
}

function bonus<T extends Scored>(player: T): int {
  return player.score() * 2;
}

function main(): void {
  const pair = new Pair(identity<int>(7), identity("Ada"));
  const scores = [21, 13, 8];
  const player = new Player(first(scores));
  console.log(pair.left, pair.second().toUpperCase());
  console.log(bonus(player), scores.length);
}
