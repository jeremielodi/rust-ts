// The method of a setter: `set total(v: int)` becomes `setTotal(v: int)`, set_total in Rust.
// The parser loads this file: it imports nothing from the code generator.

export const setterMethod = (property: string): string => "set" + property.charAt(0).toUpperCase() + property.slice(1);
