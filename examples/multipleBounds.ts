interface Named {
  name(): string;
}

interface Scored {
  score(): int;
}

class Player implements Named, Scored {
  name(): string { return "Ada"; }
  score(): int { return 42; }
}

interface Ranking<T extends Named & Scored> {
  winner: T;
}

function describe<T extends Named & Scored>(player: T): string {
  return `${player.name()}: ${player.score()}`;
}

class Board {
  show<T extends Named & Scored>(player: T): void {
    console.log(describe(player));
  }
}

const board = new Board();
const ranking: Ranking<Player> = { winner: new Player() };
board.show(ranking.winner);
