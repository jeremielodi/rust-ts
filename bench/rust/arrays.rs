use std::time::Instant;

fn matrix(size: usize, seed: usize) -> Vec<Vec<f64>> {
    (0..size).map(|i| (0..size).map(|j| ((i * 31 + j * 17 + seed) % 100) as f64 / 10.0).collect()).collect()
}

fn multiply(a: &[Vec<f64>], b: &[Vec<f64>]) -> Vec<Vec<f64>> {
    a.iter()
        .map(|line| {
            let mut row = vec![0.0; b.len()];
            for (factor, other) in line.iter().zip(b) {
                for (cell, value) in row.iter_mut().zip(other) {
                    *cell += factor * value;
                }
            }
            row
        })
        .collect()
}

fn trace(m: &[Vec<f64>]) -> f64 {
    m.iter().enumerate().map(|(i, row)| row[i]).sum()
}

fn numbers(count: usize) -> Vec<i32> {
    let mut out = Vec::with_capacity(count);
    let mut state = 1;
    for _ in 0..count {
        state = (state * 1103 + 12345) % 1000003;
        out.push(state);
    }
    out
}

fn chained(xs: &[i32]) -> i32 {
    xs.iter().filter(|&x| x % 3 == 0).map(|x| x % 1000).fold(0, |sum, x| (sum + x) % 1000003)
}

fn find(sorted: &[i32], wanted: i32) -> i32 {
    let mut low = 0;
    let mut high = sorted.len();
    while low < high {
        let middle = (low + high) / 2;
        if sorted[middle] < wanted {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    low as i32
}

fn main() {
    for _ in 0..4 {
        let start = Instant::now();
        let product = multiply(&matrix(400, 1), &matrix(400, 2));
        let xs = numbers(2_000_000);
        let mut sum = 0;
        for _ in 0..30 {
            sum = (sum + chained(&xs)) % 1000003;
        }
        let mut sorted = xs.clone();
        sorted.sort();
        let mut found = 0;
        for i in 0..1_000_000 {
            found = (found + find(&sorted, i)) % 1000003;
        }
        eprintln!("{}", start.elapsed().as_millis());
        println!("{} {sum} {found}", trace(&product).round());
    }
}
