// Broadcast subset of @socket.io/postgres-adapter, default namespace and options.
export const socketPgRuntime = String.raw`
use serde_json::{json, Value};
use sqlx::{PgPool, postgres::{PgListener, PgPoolOptions}};
use socketioxide::SocketIo;
use std::time::Duration;

const CHANNEL: &str = "socket.io#/";
static NODE: std::sync::OnceLock<(String, PgPool)> = std::sync::OnceLock::new();

pub async fn rust_ts_sio_start(io: SocketIo, pool: &PgPool) {
    // LISTEN owns its connection even when the application pool has max = 1.
    let dedicated = PgPoolOptions::new().max_connections(1)
        .connect_lazy_with((*pool.connect_options()).clone());
    let mut listener = PgListener::connect_with(&dedicated).await.expect("Socket.IO database connection");
    listener.listen(CHANNEL).await.expect("Socket.IO LISTEN");
    let (uid, pool) = NODE.get_or_init(|| (uuid::Uuid::new_v4().simple().to_string(), pool.clone()));
    tokio::spawn(async move {
        loop {
            match listener.recv().await {
                Ok(note) => receive(&io, pool, uid, note.payload()).await,
                Err(_) => tokio::time::sleep(Duration::from_secs(1)).await,
            }
        }
    });
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let _ = sqlx::query("DELETE FROM socket_io_attachments WHERE created_at < NOW() - interval '30 seconds'")
                .execute(pool).await;
        }
    });
}

pub async fn rust_ts_sio_publish(room: Option<&str>, except: Option<String>, event: &str, data: Option<&Value>) {
    let (uid, pool) = NODE.get().expect("Socket.IO adapter");
    let mut args = vec![json!(event)];
    if let Some(value) = data { args.push(value.clone()); }
    let msg = json!({"uid":uid,"nsp":"/","type":3,"data":{
        "packet":{"type":2,"data":args},
        "opts":{"rooms":room.as_slice(),"except":except.as_slice(),"flags":{}}
    }});
    if publish(pool, &msg).await.is_err() {
        eprintln!("Socket.IO PostgreSQL broadcast failed");
    }
}

async fn publish(pool: &PgPool, msg: &Value) -> Result<(), sqlx::Error> {
    let mut text = msg.to_string();
    if text.len() >= 8000 {
        let bytes = rmp_serde::to_vec_named(msg).expect("JSON packet");
        let id: i64 = sqlx::query_scalar("INSERT INTO socket_io_attachments(payload) VALUES ($1) RETURNING id")
            .bind(bytes).fetch_one(pool).await?;
        text = json!({"uid":msg["uid"],"type":3,"attachmentId":id.to_string()}).to_string();
    }
    sqlx::query("SELECT pg_notify($1, $2)").bind(CHANNEL).bind(text).execute(pool).await?;
    Ok(())
}

async fn receive(io: &SocketIo, pool: &PgPool, uid: &str, text: &str) {
    let Ok(mut msg) = serde_json::from_str::<Value>(text) else { return };
    if msg["type"] != 3 || msg["uid"] == uid { return }
    if let Some(raw) = msg.get("attachmentId") {
        let Some(id) = raw.as_i64().or_else(|| raw.as_str()?.parse().ok()) else { return };
        let Ok(bytes) = sqlx::query_scalar::<_, Vec<u8>>("SELECT payload FROM socket_io_attachments WHERE id = $1")
            .bind(id).fetch_one(pool).await else { return };
        let Ok(packet) = rmp_serde::from_slice::<Value>(&bytes) else { return };
        msg = packet;
    }
    if msg["type"] != 3 || msg["uid"].as_str().is_none() || msg["uid"] == uid || msg["nsp"] != "/" { return }
    let data = &msg["data"];
    if data.get("requestId").is_some() || data["packet"]["type"] != 2 { return }
    let Some(args) = data["packet"]["data"].as_array() else { return };
    let Some(event) = args.first().and_then(Value::as_str) else { return };
    let rooms = |key: &str| serde_json::from_value::<Vec<String>>(data["opts"][key].clone());
    let (Ok(target), Ok(excluded)) = (rooms("rooms"), rooms("except")) else { return };
    let op = io.to(target).except(excluded);
    match args.as_slice() {
        [_] => { let _ = op.emit(event, &()).await; }
        [_, value] => { let _ = op.emit(event, value).await; }
        _ => {}
    }
}
`;
