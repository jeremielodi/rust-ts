use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Arc;

#[derive(Serialize)]
struct Product {
    id: i32,
    name: String,
    price: f64,
    tags: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Order {
    product: i32,
    count: i32,
}

struct Shop {
    products: Vec<Product>,
    sold: AtomicI32,
}

async fn hello() -> Html<&'static str> {
    Html("Hello, world!")
}

async fn products(State(shop): State<Arc<Shop>>) -> Response {
    Json(&shop.products).into_response()
}

async fn product(State(shop): State<Arc<Shop>>, Path(id): Path<String>) -> Response {
    // As in the TypeScript program, the ids are compared as text.
    match shop.products.iter().find(|p| p.id.to_string() == id) {
        Some(product) => Json(product).into_response(),
        None => (StatusCode::NOT_FOUND, Json(json!({ "error": "Product not found" }))).into_response(),
    }
}

async fn order(State(shop): State<Arc<Shop>>, Json(order): Json<Order>) -> (StatusCode, Json<Order>) {
    shop.sold.fetch_add(order.count, Ordering::Relaxed);
    (StatusCode::CREATED, Json(order))
}

async fn note() -> Html<String> {
    Html(tokio::fs::read_to_string("bench/http/note.txt").await.expect("note"))
}

#[tokio::main]
async fn main() {
    let products = (0..100)
        .map(|i| Product { id: i, name: format!("Product {i}"), price: f64::from(i) * 1.25, tags: vec!["new".into(), "book".into()] })
        .collect();
    let app = Router::new()
        .route("/hello", get(hello))
        .route("/products", get(self::products))
        .route("/products/{id}", get(product))
        .route("/orders", post(order))
        .route("/note", get(note))
        .with_state(Arc::new(Shop { products, sold: AtomicI32::new(0) }));
    let port = std::env::var("PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(3999);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.expect("port");
    println!("ready");
    axum::serve(listener, app).await.expect("server");
}
