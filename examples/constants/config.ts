// The settings of the program: a module constant that the models read.
export interface Settings {
  name: string;
  pageSize: int;
}

console.log("config: loaded");

/** Created when the module is evaluated, before the modules that import it. */
export const settings: Settings = { name: "library", pageSize: 2 };
