// Downloads a JSON document and decodes it into a typed interface:
// `await response.json()` checks the structure at run time (Serde), like JSON.parse.

interface Release {
  name: string;
  version: string;
  downloads: int;
  tags: string[];
}

export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("usage: release <url>");
    return;
  }
  const response = await fetch(args[0]);
  if (!response.ok) {
    console.error("error: HTTP", response.status);
    return;
  }
  const release: Release = await response.json();
  console.log(`${release.name} ${release.version}: ${release.downloads} downloads`);
  console.log("tags:", release.tags.join(", "));
}
