// Derive macros of any crate: the version is in the import, the attributes are JSDoc tags.
import { Builder } from "rust:derive_builder@0.20";
import { Serialize } from "rust:serde";

/** @derive(Builder, Serialize) @builder(setter(into)) */
export interface Job {
  title: string;
  /** @builder(default = "3") @serde(rename = "maxRetries") */
  retries: int;
}

const job: Job = { title: "build", retries: 3 };
console.log(job.title, job.retries);
