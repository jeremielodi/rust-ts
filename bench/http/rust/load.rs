// Sends requests over a fixed number of connections, one at a time on each, for a given time.
//
//   load <port> <connections> <milliseconds> <method> <path> <status> [body]
//
// Prints the requests per second, then the median and the 99th percentile of the response times
// in microseconds. An unexpected status stops the program.
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Barrier};
use std::time::{Duration, Instant};

const WARMUP: Duration = Duration::from_millis(200);

/// Reads one response with a Content-Length, and returns its status.
fn read_response(stream: &mut TcpStream, buffer: &mut Vec<u8>, chunk: &mut [u8]) -> u16 {
    buffer.clear();
    let mut total = None;
    loop {
        let n = stream.read(chunk).expect("response");
        assert!(n > 0, "the server closed the connection");
        buffer.extend_from_slice(&chunk[..n]);
        if total.is_none() {
            if let Some(end) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = std::str::from_utf8(&buffer[..end]).expect("headers").to_ascii_lowercase();
                let length = head.split("\r\n").find_map(|line| line.strip_prefix("content-length:")).expect("content-length");
                total = Some(end + 4 + length.trim().parse::<usize>().expect("length"));
            }
        }
        if total.is_some_and(|total| buffer.len() >= total) {
            return std::str::from_utf8(&buffer[9..12]).expect("status").parse().expect("status");
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let port: u16 = args[0].parse().expect("port");
    let connections: usize = args[1].parse().expect("connections");
    let duration = Duration::from_millis(args[2].parse().expect("milliseconds"));
    let status: u16 = args[5].parse().expect("status");
    let body = args.get(6).map_or("", String::as_str);
    let mut request = format!("{} {} HTTP/1.1\r\nHost: localhost\r\n", args[3], args[4]);
    if !body.is_empty() {
        request += &format!("Content-Type: application/json\r\nContent-Length: {}\r\n", body.len());
    }
    request += &format!("\r\n{body}");
    let request = Arc::new(request);
    let barrier = Arc::new(Barrier::new(connections));
    let workers: Vec<_> = (0..connections)
        .map(|_| {
            let (request, barrier) = (request.clone(), barrier.clone());
            std::thread::spawn(move || {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connection");
                stream.set_nodelay(true).expect("nodelay");
                let (mut buffer, mut chunk) = (Vec::new(), vec![0; 65_536]);
                let mut times = Vec::new();
                barrier.wait();
                let begin = Instant::now();
                loop {
                    let start = Instant::now();
                    if start - begin >= WARMUP + duration {
                        return times;
                    }
                    stream.write_all(request.as_bytes()).expect("request");
                    let found = read_response(&mut stream, &mut buffer, &mut chunk);
                    assert_eq!(found, status, "unexpected status");
                    if start - begin >= WARMUP {
                        times.push(start.elapsed().as_micros() as u32);
                    }
                }
            })
        })
        .collect();
    let mut times: Vec<u32> = workers.into_iter().flat_map(|worker| worker.join().expect("worker")).collect();
    times.sort_unstable();
    let rate = times.len() as f64 / duration.as_secs_f64();
    println!("{rate:.0} {} {}", times[times.len() / 2], times[times.len() * 99 / 100]);
}
