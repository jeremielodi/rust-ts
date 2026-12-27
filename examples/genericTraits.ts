interface Repository<T> {
  find(id: int): T;
  save(value: T): void;
}

interface User {
  name: string;
}

class Users implements Repository<User> {
  private rows: User[] = [];

  find(id: int): User {
    return this.rows[id];
  }

  save(value: User): void {
    this.rows.push(value);
  }
}

function register(repo: Repository<User>, name: string): void {
  repo.save({ name });
  console.log(repo.find(0).name);
}

let users = new Users();
register(users, "Ada");
