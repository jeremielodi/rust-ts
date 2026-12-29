// A value computed once: after the assignment, the optional field is read as its value.

interface Profile {
  name: string;
  nick?: string;
  visits?: int;
}

class Settings {
  text?: string;
  sizes?: int[];
  loads: int = 0;

  load(): string {
    this.loads += 1;
    return `theme=dark #${this.loads}`;
  }

  get(): string {
    if (this.text === undefined) {
      this.text = this.load();
    }
    return this.text;
  }

  largest(): int {
    if (!this.sizes) this.sizes = [3, 8, 5];
    let best = 0;
    for (const size of this.sizes) if (size > best) best = size;
    return best;
  }
}

function visit(p: Profile): int {
  if (p.visits === undefined) p.visits = 0;
  p.visits += 1;
  return p.visits;
}

function nickOf(p: Profile): string {
  let nick = p.nick;
  if (nick === undefined) {
    nick = p.name.toLowerCase();
  }
  return nick;
}

let settings = new Settings();
console.log(settings.get());
console.log(settings.get());
console.log(settings.largest());

let ada: Profile = { name: "Ada" };
console.log(visit(ada));
console.log(visit(ada));
console.log(nickOf(ada), nickOf({ name: "Bob", nick: "b" }));
