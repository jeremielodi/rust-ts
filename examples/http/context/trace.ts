import { AsyncLocalStorage } from "node:async_hooks";

export interface Trace {
  id: string;
}

export const storage = new AsyncLocalStorage<Trace>();

export function requestId(): string {
  const current = storage.getStore();
  return current?.id ?? "outside";
}
