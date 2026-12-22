// Optional values written the TypeScript way: `T | undefined`.
// The same file runs on Node.js (npx tsx examples/optional.ts) and compiles to Rust,
// where `string | undefined` is an Option<String>.

interface Contact {
  name: string;
  email?: string;
}

// Returns undefined when no contact has this name.
function emailOf(contacts: Contact[], name: string): string | undefined {
  for (const c of contacts) {
    if (c.name === name) {
      return c.email;
    }
  }
  return undefined;
}

function describe(name: string, email: string | undefined): string {
  if (email !== undefined) {
    return `${name} <${email}>`;
  }
  return `${name} (no email)`;
}

function loudEmail(contacts: Contact[], name: string): string {
  const email = emailOf(contacts, name);
  // After this test, email holds the text itself.
  if (email === undefined) {
    return "unknown";
  }
  return email.toUpperCase();
}

function discount(total: int, code: string | undefined): int {
  if (code === undefined) {
    return total;
  }
  return code === "HALF" ? total / 2 : total;
}

const contacts: Contact[] = [
  { name: "Ada", email: "ada@example.com" },
  { name: "Grace", email: undefined },
];
const chosen: string | undefined = "Ada";
console.log(describe("Ada", emailOf(contacts, "Ada")));
console.log(describe("Grace", emailOf(contacts, "Grace")));
console.log(describe("Linus", emailOf(contacts, "Linus")));
console.log(loudEmail(contacts, "Ada"), loudEmail(contacts, "Grace"));
console.log(discount(80, "HALF"), discount(80, undefined), discount(80, "NONE"));
console.log(chosen ?? "nobody", emailOf(contacts, "Linus") === undefined, emailOf(contacts, "Ada") !== undefined);
