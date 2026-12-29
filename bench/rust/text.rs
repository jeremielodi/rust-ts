use std::fmt::Write;
use std::time::Instant;

fn sentence(count: usize) -> String {
    let words = ["alpha", "beta", "gamma", "delta", "epsilon"];
    let mut text = String::new();
    for i in 0..count {
        if i > 0 {
            text.push(' ');
        }
        text.push_str(words[i % 5]);
        write!(text, "{}", i % 97).unwrap();
    }
    text
}

fn initials(text: &str) -> String {
    let mut out = String::new();
    for word in text.split(' ') {
        if word.starts_with('a') || word.ends_with('7') {
            out.push_str(&word.to_uppercase());
        } else if word.contains("mm") {
            out.push_str(&word.replacen("mm", "m", 1));
        }
    }
    out
}

fn is_palindrome(chars: &[String]) -> bool {
    let (mut left, mut right) = (0, chars.len() - 1);
    while left < right {
        if chars[left] != chars[right] {
            return false;
        }
        left += 1;
        right -= 1;
    }
    true
}

fn palindromes(limit: i32) -> i32 {
    let mut count = 0;
    for i in 0..limit {
        // The same data as the TypeScript program: an array of one-character strings.
        let chars: Vec<String> = i.to_string().chars().map(String::from).collect();
        if is_palindrome(&chars) {
            count += 1;
        }
    }
    count
}

fn main() {
    for _ in 0..4 {
        let start = Instant::now();
        let mut total = 0;
        for _ in 0..20 {
            let text = sentence(100_000);
            // The length of a JavaScript string counts UTF-16 units, not bytes.
            total += initials(&text).encode_utf16().count();
            total += text.replace("beta", "b").encode_utf16().count();
        }
        total += palindromes(300_000) as usize;
        eprintln!("{}", start.elapsed().as_millis());
        println!("{total}");
    }
}
