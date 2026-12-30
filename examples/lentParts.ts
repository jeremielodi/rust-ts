// Methods and functions that return a part of a value: rust-ts returns a reference, without a copy.

interface Row {
  name: string;
  tags: string[];
}

class Table {
  private rows: Row[];
  private title: string;
  private subtitle: string;

  constructor(rows: Row[]) {
    this.rows = rows;
    this.title = "stock";
    this.subtitle = "in Lyon";
  }

  // fn top(&self) -> &Row
  top(): Row {
    return this.rows[0];
  }

  // Each branch reads the same object.
  heading(short: boolean): string {
    return short ? this.title : this.subtitle;
  }

  // The variable of a loop is a part of the list.
  find(name: string): Row {
    for (const row of this.rows) {
      if (row.name === name) return row;
    }
    return this.rows[0];
  }

  rename(name: string): void {
    this.rows[0].name = name;
  }
}

function nameOf(row: Row, shown: boolean): string {
  if (!shown) return "hidden";
  return row.name;
}

let table = new Table([{ name: "paper", tags: ["a4", "white"] }, { name: "ink", tags: [] }]);
console.log(table.top().tags.length, table.heading(true), table.find("ink").tags.length);

// A value that is kept is copied, as before.
const first = table.top().name;
table.rename("card");
console.log(first, table.top().name, nameOf(table.top(), true), nameOf(table.top(), false));
if (table.heading(false) === "in Lyon") console.log("found");
