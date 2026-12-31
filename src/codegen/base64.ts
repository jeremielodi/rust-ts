// The encodings of a Buffer other than UTF-8 and hexadecimal: base64, base64url and latin1.
//
//   Buffer.from(text).toString("base64")   → crate::rust_ts_base64(&bytes)
//   Buffer.from(text, "base64")            → crate::rust_ts_from_base64(&text)
//
// They need no crate. The decoder is that of Node.js: it reads both alphabets, skips the other
// characters, and stops at "=".

export const ENCODINGS = ["base64", "base64url", "latin1", "binary"] as const;
export type Encoding = (typeof ENCODINGS)[number];

/** `Buffer.from(text, encoding)`; `text`: a primary expression. */
export const emitDecoded = (text: string, encoding: Encoding): string =>
  encoding === "latin1" || encoding === "binary"
    ? `${text}.encode_utf16().map(|unit| unit as u8).collect::<Vec<u8>>()`
    : `crate::rust_ts_from_base64(&${text})`;

/** `bytes.toString(encoding)`. */
export const emitEncoded = (bytes: string, encoding: Encoding): string =>
  encoding === "latin1" || encoding === "binary"
    ? `${bytes}.iter().map(|&byte| byte as char).collect::<String>()`
    : `crate::rust_ts_${encoding}(&${bytes})`;

const HELPERS: Record<string, string> = {
  rust_ts_base64: `/// bytes.toString("base64")
pub fn rust_ts_base64(bytes: &[u8]) -> String {
    let mut text = encode(bytes, b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
    while text.len() % 4 != 0 { text.push('='); }
    text
}`,
  rust_ts_base64url: `/// bytes.toString("base64url"): without "=" at the end.
pub fn rust_ts_base64url(bytes: &[u8]) -> String {
    encode(bytes, b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
}`,
  rust_ts_from_base64: `/// Buffer.from(text, "base64"): skips what is not base64, and stops at "=".
pub fn rust_ts_from_base64(text: &str) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(text.len() / 4 * 3 + 2);
    let (mut group, mut digits) = (0u32, 0);
    for c in text.bytes() {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        group = group << 6 | u32::from(digit);
        digits += 1;
        if digits == 4 {
            bytes.extend_from_slice(&[(group >> 16) as u8, (group >> 8) as u8, group as u8]);
            group = 0;
            digits = 0;
        }
    }
    match digits {
        2 => bytes.push((group >> 4) as u8),
        3 => bytes.extend_from_slice(&[(group >> 10) as u8, (group >> 2) as u8]),
        _ => {}
    }
    bytes
}`,
};

const ENCODE = `fn encode(bytes: &[u8], alphabet: &[u8; 64]) -> String {
    let mut text = String::with_capacity(bytes.len() / 3 * 4 + 4);
    let digit = |n: u32| alphabet[n as usize & 63] as char;
    for chunk in bytes.chunks(3) {
        let group = u32::from(chunk[0]) << 16 | u32::from(*chunk.get(1).unwrap_or(&0)) << 8 | u32::from(*chunk.get(2).unwrap_or(&0));
        text.push(digit(group >> 18));
        text.push(digit(group >> 12));
        if chunk.len() > 1 { text.push(digit(group >> 6)); }
        if chunk.len() > 2 { text.push(digit(group)); }
    }
    text
}`;

/** `rust_ts/base64.rs` */
export function base64Runtime(rust: string): string | undefined {
  const used = Object.keys(HELPERS).filter(name => new RegExp(`\\b${name}\\b`).test(rust));
  if (!used.length) return undefined;
  return [...used.map(name => HELPERS[name]!), ...(used.some(name => name !== "rust_ts_from_base64") ? [ENCODE] : [])].join("\n\n") + "\n";
}
