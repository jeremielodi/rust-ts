// Buffer: base64, base64url and latin1 texts, and Buffer.concat.

// The header of a basic authentication.
function basic(user: string, password: string): string {
  return "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
}

// The user of such a header.
function userOf(header: string): string {
  const [user] = Buffer.from(header.slice("Basic ".length), "base64").toString().split(":");
  return user;
}

const header = basic("ann", "sécret");
console.log(header, userOf(header));

// base64url has no "+", "/" or "=": it goes in a URL.
const bytes = Buffer.from([251, 255, 254, 1]);
console.log(bytes.toString("base64"), bytes.toString("base64url"));

// Both alphabets are read, and line breaks are skipped.
console.log(Buffer.from("-__+\nAQ==", "base64").toString("hex"));

// One byte for each character.
console.log(Buffer.from("é", "latin1").toString("hex"), Buffer.from("e9", "hex").toString("latin1"));

const parts = [Buffer.from("id;name\n"), Buffer.from("1;Ann\n")];
console.log(Buffer.concat(parts).toString("base64"));
