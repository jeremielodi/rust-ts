// URL and URLSearchParams, as in JavaScript and in the browsers.
// Run it:          rust-ts run examples/urls.ts
// Compare it with: node --import tsx --import ./prelude/node.mjs examples/urls.ts

/** The address of a page of results: the filters are encoded by URLSearchParams. */
function pageOf(base: string, filters: Record<string, string>, page: int): string {
  let url = new URL("/search", base);
  for (const [name, value] of Object.entries(filters)) url.searchParams.append(name, value);
  url.searchParams.set("page", String(page));
  return url.href;
}

/** The host of a link, or the reason why it is not a link. */
function hostOf(text: string): string {
  try {
    return new URL(text).hostname;
  } catch (e) {
    return (e as Error).message;
  }
}

function addTag(params: URLSearchParams, tag: string): void {
  params.append("tag", tag);
}

function run(): void {
  console.log(pageOf("https://shop.test", { q: "café & thé", sort: "price" }, 2));
  console.log(hostOf("https://user@Example.com:8080/a"), "-", hostOf("example"));

  // The parts of a URL, and their changes.
  let url = new URL("http://api.test:80/v1/../users?active=true#list");
  console.log(url.protocol, url.host, url.pathname, url.search, url.hash);
  url.protocol = "https";
  url.pathname += "/7";
  url.hash = "";
  addTag(url.searchParams, "new customer");
  console.log(`${url}`);

  // Parameters alone.
  let params = new URLSearchParams("?b=2&a=1&b=3&empty");
  console.log(params.get("a") ?? "none", params.get("z") ?? "none", params.getAll("b").join("+"), params.size);
  params.delete("empty");
  params.sort();
  for (const [name, value] of params) console.log(name, "=", value);
  params.forEach((value, name) => console.log(`${name}: ${value}`));
  console.log(params.toString(), params.has("b", "3"), params.has("empty"));

  const form = new URLSearchParams({ user: "ana", note: "50% off" });
  console.log(form.toString(), new URLSearchParams([["x", "1"], ["x", "2"]]).toString());
  console.log(URL.canParse("/users"), URL.canParse("/users", "https://api.test"));
}

run();
