use std::collections::HashMap;
use std::time::Instant;

fn words(count: usize) -> Vec<String> {
    let mut out = Vec::with_capacity(count);
    let mut state = 1;
    for _ in 0..count {
        state = (state * 1103 + 12345) % 1000003;
        out.push(format!("word{}", state % 5000));
    }
    out
}

fn count_words(list: &[String]) -> HashMap<String, i32> {
    let mut counts = HashMap::new();
    for word in list {
        if let Some(count) = counts.get_mut(word) {
            *count += 1;
        } else {
            counts.insert(word.clone(), 1);
        }
    }
    counts
}

fn groups(count: i32) -> i32 {
    let mut sums: HashMap<i32, i32> = HashMap::new();
    for i in 0..count {
        *sums.entry((i * 7) % 10007).or_insert(0) += i % 10;
    }
    (0..10007).map(|key| sums.get(&key).copied().unwrap_or(0)).max().unwrap_or(0)
}

fn main() {
    for _ in 0..4 {
        let start = Instant::now();
        let list = words(1_000_000);
        let mut most = 0;
        for _ in 0..5 {
            let counts = count_words(&list);
            most += counts.get("word42").copied().unwrap_or(0);
            most += counts.len() as i32;
        }
        let best = groups(5_000_000);
        eprintln!("{}", start.elapsed().as_millis());
        println!("{most} {best}");
    }
}
