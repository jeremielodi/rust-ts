// The settings of an application, from its environment and a .env file (dotenv).
import dotenv from "dotenv";

interface Settings {
  name: string;
  host: string;
  port: string;
  mode: string;
  debug: boolean;
}

// Each variable is a string | undefined: || gives a default when it is absent or empty.
function readSettings(): Settings {
  return {
    name: process.env.APP_NAME || "app",
    host: process.env.HOST || "localhost",
    port: process.env.PORT || "3000",
    mode: process.env.NODE_ENV ?? "production",
    debug: process.env.DEBUG === "1",
  };
}

// A variable named at run time.
function describe(name: string): string {
  const value = process.env[name];
  if (value === undefined) return `${name} is not set`;
  return `${name} = ${encodeURIComponent(value)}`;
}

export function main(): void {
  // The variables of the file that the environment does not define yet.
  dotenv.config({ path: "examples/env/settings.env" });
  const settings = readSettings();
  console.log(`${settings.name} on ${settings.host}:${settings.port} (${settings.mode}), debug ${settings.debug}`);
  for (const name of ["GREETING", "SIGNATURE", "TEMPLATE", "EMPTY", "ADDRESS", "SECRET_PATH", "MISSING"]) {
    console.log(describe(name));
  }
  // The program can set a variable; functions read it afterwards.
  process.env.NODE_ENV = "test";
  console.log(readSettings().mode);
}
