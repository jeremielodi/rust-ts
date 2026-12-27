// Text helpers.

export function label(name: string, value: int): string {
  return name + "=" + value;
}

export function shout(text: string): string {
  return text.toUpperCase() + "!";
}

export const SEPARATOR = " | ";
