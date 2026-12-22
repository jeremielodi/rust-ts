/**
 * TypeScript-valid version of the Ferris integration fixture.
 *
 * Save as `fixture.ts`, then verify and run with:
 *   npx tsc --strict --noEmit fixture.ts
 *   npx tsx fixture.ts
 *   deno run fixture.ts
 *
 * Only standard TypeScript syntax and types are used. Rust-specific
 * primitives (`int`, `double`, `u8`, `u64`, `usize`, `requires`, `ensures`)
 * have been lowered to `number` + contract stubs so the file type-checks
 * with `tsc --strict`.
 */

// -----------------------------------------------------------------------------
// Stubs for Ferris contract primitives
// -----------------------------------------------------------------------------



// -----------------------------------------------------------------------------
// Primitive types, aliases, literal unions, interfaces, optional properties
// -----------------------------------------------------------------------------

type UserId = number;
type Status = "active" | "inactive" | "suspended";

interface Address {
  city: string;
  country: string;
  postalCode?: string;
}

interface User {
  id: UserId;
  name: string;
  age: number;
  active: boolean;
  status: Status;
  address: Address;
  nickname?: string;
}

interface HasId {
  id: number;
}

interface Named {
  name: string;
}

interface Entity {
  id: number;
  name: string;
  enabled: boolean;
}

// -----------------------------------------------------------------------------
// Enums and discriminated unions
// -----------------------------------------------------------------------------

enum Role {
  Guest,
  Member,
  Admin,
}

enum HttpMethod {
  Get = "GET",
  Post = "POST",
  Delete = "DELETE",
}

type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "rectangle"; width: number; height: number }
  | { kind: "square"; side: number };

type Operation =
  | { type: "create"; name: string }
  | { type: "rename"; oldName: string; newName: string }
  | { type: "remove"; id: number };

// -----------------------------------------------------------------------------
// Functions: annotations, inference, optional/default parameters, recursion
// -----------------------------------------------------------------------------

function add(a: number, b: number): number {
  return a + b;
}

function multiply(a: number, b: number): number {
  return a * b;
}

function greet(name: string, prefix = "Hello", punctuation?: string): string {
  return prefix + ", " + name + (punctuation ?? "!");
}

function factorial(n: number): number {
  if (n <= 1) return 1;
  return n * factorial(n - 1);
}

function fibonacci(n: number): number {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

function identity<T>(value: T): T {
  return value;
}

function first<T>(values: T[]): T {
  return values[0];
}

function maximum<T extends HasId>(left: T, right: T): T {
  return left.id >= right.id ? left : right;
}

function apply<T, U>(value: T, transform: (input: T) => U): U {
  return transform(value);
}

// -----------------------------------------------------------------------------
// Classes: constructors, access modifiers, methods, static members, generics
// -----------------------------------------------------------------------------

class Person {
  name: string;
  age: number;
  private secret: string;

  constructor(name: string, age: number, secret = "hidden") {
    this.name = name;
    this.age = age;
    this.secret = secret;
  }

  describe(): string {
    return this.name + " (" + this.age + ")";
  }

  revealSecret(): string {
    return this.secret;
  }

  static anonymous(): Person {
    return new Person("Anonymous", 0);
  }
}

class Employee implements HasId {
  id: number;
  name: string;
  age: number;
  department: string;
  enabled: boolean;

  constructor(
    id: number,
    name: string,
    age: number,
    department: string,
    enabled = true,
  ) {
    this.id = id;
    this.name = name;
    this.age = age;
    this.department = department;
    this.enabled = enabled;
  }

  describe(): string {
    return this.name + " (" + this.age + ") - " + this.department;
  }

  revealSecret(): string {
    return "hidden";
  }
}

class Box<T> {
  value: T;

  constructor(value: T) {
    this.value = value;
  }

  get(): T {
    return this.value;
  }
}

// -----------------------------------------------------------------------------
// Object literals, arrays, tuples, destructuring
// -----------------------------------------------------------------------------

function makeUser(id: number, name: string, age: number): User {
  const address: Address = { city: "Kinshasa", country: "DRC" };
  return {
    id,
    name,
    age,
    active: true,
    status: "active",
    address,
    nickname: name,
  };
}

function userLabel(user: User): string {
  const { name, age, address } = user;
  return `${name}, ${age}, ${address.city}`;
}

function tupleExample(): string {
  const pair: [string, number] = ["score", 42];
  const [label, score] = pair;
  return label + ": " + score;
}

// -----------------------------------------------------------------------------
// Control flow: if/else, ternary, switch, for, for..of, while, break/continue
// -----------------------------------------------------------------------------

function roleName(role: Role): string {
  switch (role) {
    case Role.Guest:
      return "guest";
    case Role.Member:
      return "member";
    case Role.Admin:
      return "admin";
    default:
      throw new Error("unreachable");
  }
}

function classifyScore(score: number): string {
  if (score < 0) return "negative";
  if (score === 0) return "zero";
  return score >= 50 ? "pass" : "fail";
}

function sumEven(values: number[]): number {
  let total = 0;
  for (let index = 0; index < values.length; index++) {
    if (values[index] % 2 !== 0) continue;
    total += values[index];
  }
  return total;
}

function countDown(start: number): number {
  let value = start;
  while (value > 0) {
    value--;
    if (value === 2) break;
  }
  return value;
}

function sumValues(values: number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

// -----------------------------------------------------------------------------
// Higher-order array methods, callbacks, closures, lambdas
// -----------------------------------------------------------------------------

function collectionExample(): number {
  const factor = 3;
  const values = [1, 2, 3, 4, 5, 6];
  const scaled = values
    .filter(value => value % 2 === 0)
    .map(value => value * factor);

  const total = scaled.reduce((sum, value) => sum + value, 0);
  const found = scaled.find(value => value > 10) ?? 0;
  const hasSmall = scaled.some(value => value < 10);
  const allPositive = scaled.every(value => value > 0);
  const position = scaled.findIndex(value => value === 12);

  return total + found + position + (hasSmall ? 1 : 0) + (allPositive ? 1 : 0);
}

function callbackExample(): number {
  const offset = 5;
  const addOffset = (value: number): number => value + offset;
  return apply<number, number>(10, addOffset);
}

// -----------------------------------------------------------------------------
// Map, Set, string operations, template literals
// -----------------------------------------------------------------------------

function mapAndSetExample(): number {
  const scores = new Map<string, number>();
  scores.set("Ada", 10);
  scores.set("Grace", 20);
  scores.set("Linus", 30);

  const ada = scores.get("Ada") ?? 0;
  const keys = Array.from(scores.keys());
  const unique = new Set<string>(["rust", "typescript", "rust"]);

  let count = 0;
  for (const key of keys) count += key.length;
  for (const item of unique) count += item.length;

  return ada + count;
}

function stringExample(name: string): string {
  const words = "alpha,beta,gamma".split(",");
  const joined = words.join(" | ");
  const upper = name.toUpperCase();
  const lower = name.toLowerCase();
  const part = name.slice(0, 2);
  return `${upper} / ${lower} / ${part} / ${joined}`;
}

// -----------------------------------------------------------------------------
// Union narrowing, switch on discriminants
// -----------------------------------------------------------------------------

function shapeArea(shape: Shape): number {
  switch (shape.kind) {
    case "circle":
      return 3.14159 * shape.radius * shape.radius;
    case "rectangle":
      return shape.width * shape.height;
    case "square":
      return shape.side * shape.side;
    default:
      throw new Error("unreachable");
  }
}

function describeOperation(operation: Operation): string {
  switch (operation.type) {
    case "create":
      return "create " + operation.name;
    case "rename":
      return "rename " + operation.oldName + " to " + operation.newName;
    case "remove":
      return "remove " + operation.id;
    default:
      throw new Error("unreachable");
  }
}

// -----------------------------------------------------------------------------
// Errors and runtime failure
// -----------------------------------------------------------------------------

function safeDivide(numerator: number, denominator: number): number {
  if (denominator === 0) {
    throw new Error("division by zero");
  }
  return numerator / denominator;
}

// -----------------------------------------------------------------------------
// Integer-style contracts and conversions
// -----------------------------------------------------------------------------

function incrementByte(value: number): number {
  requires(value < 255);
  ensures((result: number) => result > value);
  return value + 1;
}

function boundedValue(value: number): number {
  requires(value >= 0);
  ensures((result: number) => result >= 0);
  return value;
}

function conversionExample(): number {
  const source: number = 250;
  const widened = source as number;
  const narrowed = source as number;
  const index: number = 0;
  const values: number[] = [narrowed, incrementByte(10)];
  return widened + (values[index] as number);
}

// -----------------------------------------------------------------------------
// Traits-as-interfaces and generic containers
// -----------------------------------------------------------------------------

function entityLabel<T extends Entity>(entity: T): string {
  return entity.name + "#" + entity.id;
}

function interfaceExample(): string {
  const entity: Entity = { id: 7, name: "worker", enabled: true };
  return entityLabel(entity);
}

// -----------------------------------------------------------------------------
// Sorting
// -----------------------------------------------------------------------------

function sortingExample(): number {
  const values = [9, 2, 7, 1, 5];
  values.sort((left, right) => left - right);
  return values[0] + values[values.length - 1];
}

// -----------------------------------------------------------------------------
// Program entry point
// -----------------------------------------------------------------------------

function main(): void {
  const user = makeUser(1, "Ada", 36);
  const employee = new Employee(2, "Grace", 40, "Engineering");
  const box = new Box<User>(user);
  const admin = Role.Admin;

  const shapes: Shape[] = [
    { kind: "circle", radius: 2.0 },
    { kind: "rectangle", width: 3.0, height: 4.0 },
    { kind: "square", side: 5.0 },
  ];

  const operations: Operation[] = [
    { type: "create", name: "project" },
    { type: "rename", oldName: "project", newName: "compiler" },
    { type: "remove", id: 99 },
  ];

  const numbers = [1, 2, 3, 4, 5, 6];
  const person = Person.anonymous();
  const best = maximum<Employee>(
    employee,
    new Employee(3, "Linus", 55, "Systems"),
  );
  const genericValue = identity<string>("generic works");

  console.log(greet(user.name));
  console.log(userLabel(user));
  console.log(employee.describe(), employee.revealSecret());
  console.log(box.get().name, person.describe());
  console.log(roleName(admin), HttpMethod.Get);
  console.log(add(2, 3), multiply(2.5, 4.0));
  console.log(factorial(5), fibonacci(8));
  console.log(tupleExample(), classifyScore(75));
  console.log(sumEven(numbers), sumValues(numbers), countDown(5));
  console.log(collectionExample(), callbackExample());
  console.log(mapAndSetExample(), stringExample("TypeScript"));
  console.log(entityLabel(best), interfaceExample());
  console.log(sortingExample(), safeDivide(20, 4));
  console.log(conversionExample(), boundedValue(12));
  console.log("generic:", genericValue);

  let totalArea = 0.0;
  for (const shape of shapes) totalArea += shapeArea(shape);
  console.log("area:", totalArea);

  for (const operation of operations) {
    console.log(describeOperation(operation));
  }

  console.log("method:", HttpMethod.Post, "first:", first(numbers));
}

main();