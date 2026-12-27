// The Rust version of stats.ts, written by hand. rust-ts copies it into the program and
// checks that each exported function of stats.ts has a `pub fn` here with the same types.
use crate::models::Order;

/// A 32-bit FNV-1a hash of bytes, as a signed int.
pub fn checksum(data: &[u8]) -> i32 {
    let mut hash: u32 = 0x811c_9dc5;
    for &b in data {
        hash = (hash ^ u32::from(b)).wrapping_mul(0x0100_0193);
    }
    hash as i32
}

/// Lowers every total by a rate, in place.
pub fn apply_discount(orders: &mut Vec<Order>, rate: f64) {
    for order in orders.iter_mut() {
        order.total *= 1.0 - rate;
    }
}

/// The order with the largest total, if any (the first of equal totals).
pub fn largest(orders: &[Order]) -> Option<Order> {
    let mut best: Option<&Order> = None;
    for order in orders {
        if best.map_or(true, |b| order.total > b.total) {
            best = Some(order);
        }
    }
    best.cloned()
}

/// The median of values, which it sorts.
pub fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 1 {
        values[middle]
    } else {
        (values[middle - 1] + values[middle]) / 2.0
    }
}

/// A customer name as a label.
pub fn label(customer: &str) -> String {
    let mut chars = customer.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}
