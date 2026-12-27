// A module that names a helper of text.ts, and re-exports it.
import { label } from "./text";

export function line(parts: string[]): string {
  return parts.join(" ");
}

export { label };
