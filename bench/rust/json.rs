use serde::Deserialize;
use std::fmt::Write;
use std::time::Instant;

#[derive(Deserialize)]
struct Line {
    #[allow(dead_code)]
    product: String,
    price: f64,
    count: i32,
}

#[derive(Deserialize)]
struct Order {
    #[allow(dead_code)]
    id: i32,
    customer: String,
    paid: bool,
    lines: Vec<Line>,
}

fn source(count: usize) -> String {
    let mut text = String::from("[");
    for i in 0..count {
        if i > 0 {
            text.push(',');
        }
        write!(text, r#"{{"id":{i},"customer":"customer {}","paid":{},"lines":["#, i % 50, i % 3 == 0).unwrap();
        write!(text, r#"{{"product":"book","price":{}.5,"count":{}}},{{"product":"pen","price":1.25,"count":2}}]}}"#, i % 40, i % 4).unwrap();
    }
    text.push(']');
    text
}

fn total(order: &Order) -> f64 {
    order.lines.iter().map(|line| line.price * f64::from(line.count)).sum()
}

fn main() {
    let text = source(100_000);
    for _ in 0..4 {
        let start = Instant::now();
        let mut sum = 0.0;
        for _ in 0..4 {
            let orders: Vec<Order> = serde_json::from_str(&text).expect("valid orders");
            for order in &orders {
                if order.paid && order.customer != "customer 7" {
                    sum += total(order);
                }
            }
        }
        eprintln!("{}", start.elapsed().as_millis());
        println!("{}", sum.round());
    }
}
