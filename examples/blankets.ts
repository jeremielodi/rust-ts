interface Show {
  show(): string;
}

interface Print {
  print(): void;
}

/** @blanket Print */
function print<T extends Show>(value: T): void {
  console.log(value.show());
}

class Label implements Show {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
  show(): string {
    return this.text;
  }
}

class Status implements Show {
  show(): string {
    return "ready";
  }
}

print(new Label("server"));
print(new Status());
