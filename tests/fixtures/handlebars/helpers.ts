import Handlebars from "handlebars";

export function shout(s: string): string { return s.toUpperCase() + "!"; }

/** Registers what the templates use. */
export function register(): void {
  // Two decimals.
  Handlebars.registerHelper("money", (value: double) => `${value.toFixed(2)} EUR`);
  Handlebars.registerHelper("shout", shout);
  Handlebars.registerHelper("sum", (xs: int[]) => xs.reduce((a, b) => a + b, 0));
}

export const footer = Handlebars.compile("<footer>{{year}}</footer>");
