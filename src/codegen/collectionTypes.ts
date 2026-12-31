// The two collections of JavaScript. This file imports no other module of the compiler:
// the modules that types.ts needs can read it while they load.
import type { Ty } from "./types.js";

export const isCollection = (t: Ty): boolean => t.name === "HashMap" || t.name === "HashSet";
