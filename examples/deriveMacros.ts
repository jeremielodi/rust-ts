import { Serialize, Deserialize } from "rust:serde";
import { Error as ErrorDerive } from "rust:thiserror";
import { Parser } from "rust:clap";

/** @derive(Serialize, Deserialize) @serde(rename_all = "camelCase") */
export interface RecordData {
  item_count: int;
}

/** @derive(ErrorDerive) @error("invalid item {code}") */
export interface InvalidItem {
  code: int;
}

/** @derive(Parser) @command(name = "inventory") */
export interface CommandLine {
  count: int;
}
