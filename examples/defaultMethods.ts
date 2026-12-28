// The abstract class only describes behavior. Each subclass stores its own data.
abstract class Score {
  abstract points(): int;

  twice(): int {
    return this.points() * 2;
  }
}

class Player extends Score {
  value: int;

  constructor(value: int) {
    super();
    this.value = value;
  }

  points(): int {
    return this.value;
  }
}

class Guest extends Score {
  points(): int {
    return 4;
  }

  override twice(): int {
    return this.points();
  }
}

function report(score: Score): void {
  console.log(score.twice());
}

const player = new Player(5);
console.log(player.twice());
report(player);
report(new Guest());
