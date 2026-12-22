// A response can be borrowed or copied by generated Rust. All copies share one
// body, while status and URL remain readable after text() consumes it.
export const fetchRuntime = `
#[derive(Clone, Debug)]
#[allow(dead_code)]
pub struct RustTsFetchResponse {
    pub status: i32,
    pub ok: bool,
    pub url: String,
    pub body: std::sync::Arc<std::sync::Mutex<Option<reqwest::Response>>>,
}

#[allow(dead_code)]
impl RustTsFetchResponse {
    pub async fn get(url: &str) -> Self {
        Self::try_get(url).await.unwrap_or_else(|error| error.uncaught())
    }

    /// A request that fails is a TypeError, as in Node.js.
    pub async fn try_get(url: &str) -> Result<Self, super::error::RustTsError> {
        let response = reqwest::get(url).await.map_err(|_| {
            super::error::RustTsError::exit("TypeError", "fetch failed".to_string(), "error: fetch failed".to_string())
        })?;
        Ok(Self {
            status: i32::from(response.status().as_u16()),
            ok: response.status().is_success(),
            url: response.url().to_string(),
            body: std::sync::Arc::new(std::sync::Mutex::new(Some(response))),
        })
    }

    pub async fn text(&self) -> String {
        let response = self.body.lock().unwrap().take().unwrap_or_else(|| {
            eprintln!("error: response body already consumed");
            std::process::exit(1)
        });
        let bytes = response.bytes().await.unwrap_or_else(|_| {
            eprintln!("error: cannot read response body");
            std::process::exit(1)
        });
        let text = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes);
        String::from_utf8_lossy(text).into_owned()
    }
}
`;
