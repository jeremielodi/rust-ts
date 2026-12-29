use std::time::Instant;

fn primes(limit: usize) -> i32 {
    let mut composite = vec![false; limit + 1];
    let mut count = 0;
    for i in 2..=limit {
        if composite[i] {
            continue;
        }
        count += 1;
        for j in (i * 2..=limit).step_by(i) {
            composite[j] = true;
        }
    }
    count
}

fn collatz(limit: i64) -> i32 {
    let mut longest = 0;
    for start in 1..limit {
        let mut n = start;
        let mut steps = 0;
        while n != 1 {
            n = if n % 2 == 0 { n / 2 } else { n * 3 + 1 };
            steps += 1;
        }
        longest = longest.max(steps);
    }
    longest
}

fn mix(rounds: i32) -> i32 {
    let mut state = 7;
    let mut sum = 0;
    for i in 0..rounds {
        state = (state * 1103 + 12345) % 65536;
        sum = if state > 30000 { (sum + state) % 1000003 } else { (sum ^ i) % 1000003 };
    }
    sum
}

fn main() {
    for _ in 0..4 {
        let start = Instant::now();
        let result = primes(3_000_000) + collatz(300_000) + mix(30_000_000);
        eprintln!("{}", start.elapsed().as_millis());
        println!("{result}");
    }
}
