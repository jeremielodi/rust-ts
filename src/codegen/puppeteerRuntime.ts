// rust_ts/browser.rs: the part of puppeteer that makes PDF files and pictures, on the Chrome or
// the Edge of the computer.
//
// The program starts the browser and talks to it with the protocol of its developer tools, over two
// pipes: no port is open, and the browser stops when the program does, even when it is killed. A
// thread reads the answers and the events; the calls wait for them without blocking the other tasks.

/** The options of each call: a name that is not here is an error, never a silence. */
export const BROWSER_OPTIONS = {
  "puppeteer.launch": ["headless", "args", "executablePath", "channel", "timeout", "defaultViewport", "userDataDir", "ignoreDefaultArgs", "acceptInsecureCerts", "protocolTimeout", "pipe"],
  "page.setContent": ["waitUntil", "timeout"],
  "page.goto": ["waitUntil", "timeout", "referer"],
  "page.pdf": ["path", "format", "width", "height", "landscape", "printBackground", "margin", "displayHeaderFooter", "headerTemplate", "footerTemplate", "scale", "pageRanges",
    "preferCSSPageSize", "omitBackground", "tagged", "outline", "waitForFonts", "timeout"],
  "page.screenshot": ["path", "type", "quality", "fullPage", "clip", "omitBackground", "captureBeyondViewport", "optimizeForSpeed", "fromSurface"],
  "page.setViewport": ["width", "height", "deviceScaleFactor", "isMobile", "hasTouch", "isLandscape"],
} as const;

const optionList = Object.entries(BROWSER_OPTIONS).map(([call, names]) => `        "${call}" => &[${names.map(n => `"${n}"`).join(", ")}],`).join("\n");

export const browserText = String.raw`
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use base64::Engine;
use serde_json::{json, Value};
use tokio::sync::{oneshot, watch};

use super::error::RustTsError;

type Answer = Result<Value, RustTsError>;

fn failure(name: &str, message: String) -> RustTsError {
    let report = format!("error: {message}");
    RustTsError::exit(name, message, report)
}

fn error(message: String) -> RustTsError {
    failure("Error", message)
}

fn open<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

// ---------- the options ----------

/// The options of a call. An option that rust-ts does not know is an error.
struct Options<'a> {
    values: &'a Value,
}

fn known(call: &str) -> &'static [&'static str] {
    match call {
${optionList}
        _ => &[],
    }
}

impl<'a> Options<'a> {
    fn of(call: &'static str, values: &'a Value) -> Result<Self, RustTsError> {
        for name in values.as_object().into_iter().flat_map(|fields| fields.keys()) {
            if !known(call).contains(&name.as_str()) {
                return Err(error(format!("the option {name} of {call} is not supported by rust-ts")));
            }
        }
        Ok(Self { values })
    }

    /// None: the option is absent, or undefined.
    fn get(&self, name: &str) -> Option<&'a Value> {
        self.values.get(name).filter(|value| !value.is_null())
    }

    fn flag(&self, name: &str, missing: bool) -> bool {
        self.get(name).and_then(Value::as_bool).unwrap_or(missing)
    }

    fn text(&self, name: &str) -> Option<&'a str> {
        self.get(name).and_then(Value::as_str)
    }

    fn number(&self, name: &str) -> Option<f64> {
        self.get(name).and_then(Value::as_f64)
    }

    fn texts(&self, name: &str) -> Vec<String> {
        match self.get(name) {
            Some(Value::Array(items)) => items.iter().filter_map(Value::as_str).map(str::to_string).collect(),
            Some(Value::String(one)) => vec![one.clone()],
            _ => Vec::new(),
        }
    }

    /// The events of a page that end the wait.
    fn wait_until(&self) -> Result<Vec<&'static str>, RustTsError> {
        if self.get("waitUntil").is_none() {
            return Ok(vec!["load"]);
        }
        self.texts("waitUntil").iter().map(|name| match name.as_str() {
            "load" => Ok("load"),
            "domcontentloaded" => Ok("DOMContentLoaded"),
            "networkidle0" => Ok("networkIdle"),
            "networkidle2" => Ok("networkAlmostIdle"),
            _ => Err(error(format!("Unknown value for options.waitUntil: {name}"))),
        }).collect()
    }
}

/// The future, or the error of the time limit. 0: no limit.
async fn within<T>(ms: f64, work: impl std::future::Future<Output = Result<T, RustTsError>>, late: impl FnOnce() -> RustTsError) -> Result<T, RustTsError> {
    if ms <= 0.0 {
        return work.await;
    }
    match tokio::time::timeout(Duration::from_secs_f64(ms / 1000.0), work).await {
        Ok(done) => done,
        Err(_) => Err(late()),
    }
}

fn late(ms: f64) -> RustTsError {
    failure("TimeoutError", format!("Timed out after waiting {ms}ms"))
}

// ---------- the pipes ----------

/// A call that waits for its answer.
struct Waiting {
    method: String,
    session: Option<String>,
    answer: oneshot::Sender<Answer>,
}

#[derive(Default)]
struct Calls {
    last: u64,
    waiting: HashMap<u64, Waiting>,
    pages: HashMap<String, Arc<Tab>>,
    closed: bool,
}

/// The connection with the browser.
struct Wire {
    writer: Mutex<Option<File>>,
    calls: Mutex<Calls>,
    /// The protocolTimeout option, in milliseconds.
    limit: f64,
}

impl Wire {
    async fn send(&self, method: &str, params: Value, session: Option<&str>) -> Answer {
        let (answer, answered) = oneshot::channel();
        let id = {
            let mut calls = open(&self.calls);
            if calls.closed {
                return Err(failure("ConnectionClosedError", "Connection closed.".to_string()));
            }
            calls.last += 1;
            let id = calls.last;
            calls.waiting.insert(id, Waiting { method: method.to_string(), session: session.map(str::to_string), answer });
            id
        };
        let mut message = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = session {
            message["sessionId"] = json!(session);
        }
        let mut line = message.to_string().into_bytes();
        line.push(0);
        // A browser that is gone: the thread that reads gives the error.
        if let Some(writer) = open(&self.writer).as_mut() {
            let _ = writer.write_all(&line);
        }
        let given = within(self.limit, async { answered.await.unwrap_or_else(|_| Err(target_closed(method))) }, || {
            failure("ProtocolError", format!("{method} timed out. Increase the 'protocolTimeout' setting in launch/connect calls for a higher timeout if needed."))
        }).await;
        if given.is_err() {
            open(&self.calls).waiting.remove(&id);
        }
        given
    }

    /// Reads the answers and the events until the browser closes its pipe.
    fn listen(&self, reader: File) {
        let mut reader = BufReader::with_capacity(1 << 16, reader);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(0, &mut line) {
                Ok(n) if n > 0 => {}
                _ => break,
            }
            if line.last() == Some(&0) {
                line.pop();
            }
            if let Ok(message) = serde_json::from_slice::<Value>(&line) {
                self.receive(message);
            }
        }
        let (waiting, pages) = {
            let mut calls = open(&self.calls);
            calls.closed = true;
            (std::mem::take(&mut calls.waiting), std::mem::take(&mut calls.pages))
        };
        for call in waiting.into_values() {
            let refused = target_closed(&call.method);
            let _ = call.answer.send(Err(refused));
        }
        for page in pages.into_values() {
            page.end(Ended::Closed);
        }
    }

    fn receive(&self, mut message: Value) {
        if let Some(id) = message["id"].as_u64() {
            let Some(call) = open(&self.calls).waiting.remove(&id) else { return };
            let answer = match message.get("error") {
                Some(refused) => {
                    let mut text = refused["message"].as_str().unwrap_or("").to_string();
                    if let Some(data) = refused["data"].as_str() {
                        text = format!("{text} {data}");
                    }
                    Err(failure("ProtocolError", format!("Protocol error ({}): {text}", call.method)))
                }
                None => Ok(message["result"].take()),
            };
            let _ = call.answer.send(answer);
            return;
        }
        let method = message["method"].as_str().unwrap_or("").to_string();
        let params = &message["params"];
        if method == "Target.detachedFromTarget" {
            self.leave(params["sessionId"].as_str().unwrap_or(""), Ended::Closed);
        } else if let Some(session) = message["sessionId"].as_str() {
            if method == "Inspector.targetCrashed" {
                return self.leave(session, Ended::Crashed);
            }
            let page = open(&self.calls).pages.get(session).cloned();
            if let Some(page) = page {
                page.event(&method, params);
            }
        }
    }

    /// A page is closed, or its process stopped: its calls fail.
    fn leave(&self, session: &str, ended: Ended) {
        let (page, calls) = {
            let mut calls = open(&self.calls);
            let ids: Vec<u64> = calls.waiting.iter().filter(|(_, call)| call.session.as_deref() == Some(session)).map(|(id, _)| *id).collect();
            let gone: Vec<Waiting> = ids.iter().filter_map(|id| calls.waiting.remove(id)).collect();
            (calls.pages.remove(session), gone)
        };
        for call in calls {
            let refused = if ended == Ended::Crashed { crashed() } else { target_closed(&call.method) };
            let _ = call.answer.send(Err(refused));
        }
        if let Some(page) = page {
            page.end(ended);
        }
    }
}

fn target_closed(method: &str) -> RustTsError {
    failure("TargetCloseError", format!("Protocol error ({method}): Target closed"))
}

fn crashed() -> RustTsError {
    error("Page crashed!".to_string())
}

// ---------- a page, as its events tell it ----------

#[derive(Clone, Copy, PartialEq)]
enum Ended {
    No,
    Closed,
    Crashed,
}

#[derive(Default)]
struct Frame {
    /// The document that the frame holds.
    loader: String,
    events: HashSet<String>,
    started: bool,
}

struct Frames {
    main: String,
    url: String,
    all: HashMap<String, Frame>,
    ended: Ended,
}

struct Tab {
    frames: Mutex<Frames>,
    changed: watch::Sender<()>,
}

impl Tab {
    fn event(&self, method: &str, params: &Value) {
        let text = |name: &str| params[name].as_str().unwrap_or("").to_string();
        {
            let mut frames = open(&self.frames);
            match method {
                "Page.lifecycleEvent" => {
                    let frame = frames.all.entry(text("frameId")).or_default();
                    if params["name"] == "init" {
                        frame.loader = text("loaderId");
                        frame.events.clear();
                    }
                    frame.events.insert(text("name"));
                }
                "Page.frameAttached" => {
                    frames.all.entry(text("frameId")).or_default();
                }
                "Page.frameDetached" => {
                    frames.all.remove(&text("frameId"));
                }
                "Page.frameStartedLoading" => frames.all.entry(text("frameId")).or_default().started = true,
                "Page.frameStoppedLoading" => {
                    let frame = frames.all.entry(text("frameId")).or_default();
                    frame.events.insert("DOMContentLoaded".to_string());
                    frame.events.insert("load".to_string());
                }
                "Page.frameNavigated" if params["frame"]["parentId"].is_null() => {
                    let of = |name: &str| params["frame"][name].as_str().unwrap_or("").to_string();
                    let main = of("id");
                    frames.url = of("url") + &of("urlFragment");
                    frames.all.retain(|id, _| *id == main);
                    frames.main = main;
                }
                "Page.navigatedWithinDocument" if frames.main == text("frameId") => frames.url = text("url"),
                _ => return,
            }
        }
        self.changed.send_replace(());
    }

    fn end(&self, ended: Ended) {
        open(&self.frames).ended = ended;
        self.changed.send_replace(());
    }

    /// Waits until the document has the events. left: the document that a navigation leaves.
    async fn loaded(&self, events: &[&str], left: Option<&str>) -> Result<(), RustTsError> {
        let mut changed = self.changed.subscribe();
        loop {
            changed.mark_unchanged();
            {
                let frames = open(&self.frames);
                match frames.ended {
                    Ended::Closed => return Err(error("Navigating frame was detached".to_string())),
                    Ended::Crashed => return Err(crashed()),
                    Ended::No => {}
                }
                let has = |frame: &Frame| events.iter().all(|name| frame.events.contains(*name));
                let ready = frames.all.get(&frames.main).is_some_and(|main| has(main) && left != Some(main.loader.as_str()))
                    && frames.all.iter().all(|(id, frame)| *id == frames.main || !frame.started || has(frame));
                if ready {
                    return Ok(());
                }
            }
            if changed.changed().await.is_err() {
                return Err(error("Navigating frame was detached".to_string()));
            }
        }
    }
}

// ---------- the browser ----------

struct Process {
    wire: Arc<Wire>,
    child: Mutex<Option<Child>>,
    /// The folder of the profile, when the program made it.
    profile: Option<PathBuf>,
    viewport: Value,
}

/// A browser: a handle, as in puppeteer. The last one stops the process.
#[derive(Clone)]
pub struct RustTsBrowser {
    process: Arc<Process>,
}

impl std::fmt::Debug for RustTsBrowser {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Browser")
    }
}

const DISABLED: &str = "Translate,AcceptCHFrame,MediaRouter,OptimizationHints,WebUIReloadButton,WebUIOmniboxPopup,WebUIOmniboxAimPopup,ProcessPerSiteUpToMainFrameThreshold,IsolateSandboxedIframes";
/// The arguments of puppeteer.
const ARGUMENTS: [&str; 26] = [
    "--allow-pre-commit-input",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-breakpad",
    "--disable-client-side-phishing-detection",
    "--disable-component-extensions-with-background-pages",
    "--disable-crash-reporter",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-hang-monitor",
    "--disable-infobars",
    "--disable-ipc-flooding-protection",
    "--disable-popup-blocking",
    "--disable-prompt-on-repost",
    "--disable-renderer-backgrounding",
    "--disable-search-engine-choice-screen",
    "--disable-sync",
    "--enable-automation",
    "--export-tagged-pdf",
    "--force-color-profile=srgb",
    "--generate-pdf-document-outline",
    "--metrics-recording-only",
    "--no-first-run",
    "--password-store=basic",
    "--use-mock-keychain",
];

/// The values of a flag that holds a list, taken out of the arguments of the program.
fn features(flag: &str, base: &str, args: &mut Vec<String>) -> String {
    let mut all = vec![base.to_string()];
    args.retain(|arg| match arg.strip_prefix(flag) {
        Some(rest) if rest.is_empty() || rest.starts_with('=') => {
            all.extend(rest.strip_prefix('=').filter(|names| !names.is_empty()).map(str::to_string));
            false
        }
        _ => true,
    });
    format!("{flag}={}", all.join(","))
}

fn arguments(options: &Options) -> Vec<String> {
    let mut given = options.texts("args");
    let ignored = options.get("ignoreDefaultArgs");
    let mut args: Vec<String> = Vec::new();
    if ignored != Some(&Value::Bool(true)) {
        args.extend(ARGUMENTS.iter().map(|arg| arg.to_string()));
        args.push(features("--disable-features", DISABLED, &mut given));
        args.push(features("--enable-features", "PdfOopif", &mut given));
        if std::env::var("PUPPETEER_DANGEROUS_NO_SANDBOX").is_ok_and(|value| value == "true") {
            args.push("--no-sandbox".to_string());
        }
        if options.get("headless") != Some(&Value::Bool(false)) {
            let mode = if options.text("headless") == Some("shell") { "--headless" } else { "--headless=new" };
            args.extend([mode, "--hide-scrollbars", "--mute-audio"].map(str::to_string));
        }
        args.push("--disable-extensions".to_string());
        if given.iter().all(|arg| arg.starts_with('-')) {
            args.push("about:blank".to_string());
        }
        let refused = if ignored.is_some_and(Value::is_array) { options.texts("ignoreDefaultArgs") } else { Vec::new() };
        args.retain(|arg| !refused.contains(arg));
    }
    args.extend(given);
    args
}

/// The places of the browsers, in the order of the search.
fn places(channel: Option<&str>) -> Result<Vec<PathBuf>, RustTsError> {
    let suffix = match channel {
        None | Some("chrome") => "",
        Some("chrome-beta") => " Beta",
        Some("chrome-dev") => " Dev",
        Some("chrome-canary") => if cfg!(windows) { " SxS" } else { " Canary" },
        Some(other) => return Err(error(format!("Unknown channel: {other}. The channels: chrome, chrome-beta, chrome-dev, chrome-canary"))),
    };
    let mut found = Vec::new();
    if cfg!(windows) {
        let roots = || ["PROGRAMFILES", "ProgramW6432", "ProgramFiles(x86)", "LOCALAPPDATA"].into_iter().filter_map(std::env::var_os).map(PathBuf::from);
        found.extend(roots().map(|root| root.join(format!(r"Google\Chrome{suffix}\Application\chrome.exe"))));
        if channel.is_none() {
            found.extend(roots().map(|root| root.join(r"Microsoft\Edge\Application\msedge.exe")));
            found.extend(roots().map(|root| root.join(r"Chromium\Application\chrome.exe")));
        }
    } else if cfg!(target_os = "macos") {
        let mut names = vec![format!("Google Chrome{suffix}")];
        if channel.is_none() {
            names.extend(["Microsoft Edge", "Chromium"].map(str::to_string));
        }
        found.extend(names.iter().map(|name| PathBuf::from(format!("/Applications/{name}.app/Contents/MacOS/{name}"))));
    } else {
        let names: &[&str] = match suffix {
            " Beta" => &["google-chrome-beta"],
            " Dev" => &["google-chrome-unstable"],
            " Canary" => &["google-chrome-canary"],
            _ if channel.is_some() => &["google-chrome-stable", "google-chrome"],
            _ => &["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge-stable", "microsoft-edge", "chrome-headless-shell"],
        };
        let mut folders: Vec<PathBuf> = std::env::var_os("PATH").map(|path| std::env::split_paths(&path).collect()).unwrap_or_default();
        folders.extend(["/opt/google/chrome", "/usr/bin", "/usr/local/bin", "/snap/bin"].map(PathBuf::from));
        found.extend(names.iter().flat_map(|name| folders.iter().map(move |folder| folder.join(name))));
    }
    Ok(found)
}

/// The browser of the program: executablePath, the environment, then those that are installed.
fn executable(options: &Options) -> Result<PathBuf, RustTsError> {
    if let Some(path) = options.text("executablePath") {
        return if Path::new(path).exists() { Ok(path.into()) } else { Err(error(format!("Browser was not found at the configured executablePath ({path})"))) };
    }
    let channel = options.text("channel");
    if let (None, Some(path)) = (channel, std::env::var("PUPPETEER_EXECUTABLE_PATH").ok().filter(|path| !path.is_empty())) {
        return if Path::new(&path).exists() { Ok(path.into()) } else { Err(error(format!("Tried to find the browser at the configured path ({path}), but no executable was found."))) };
    }
    places(channel)?.into_iter().find(|path| path.is_file()).ok_or_else(|| {
        error(match channel {
            Some(channel) => format!("Could not find Google Chrome executable for channel '{channel}'."),
            None => "Could not find Chrome or Edge. Install one of them, or give its path: executablePath, or the PUPPETEER_EXECUTABLE_PATH variable.".to_string(),
        })
    })
}

/// A new folder for the profile of the browser.
fn new_profile() -> std::io::Result<PathBuf> {
    static MADE: AtomicU64 = AtomicU64::new(0);
    loop {
        let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.subsec_nanos());
        let folder = std::env::temp_dir().join(format!("rust_ts_chrome_profile-{}-{}-{time}", std::process::id(), MADE.fetch_add(1, Ordering::Relaxed)));
        match std::fs::create_dir(&folder) {
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            made => return made.map(|()| folder),
        }
    }
}

/// The browser, with the pipe that it reads and the pipe that it writes.
#[cfg(windows)]
fn start(mut command: Command) -> std::io::Result<(Child, File, File)> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
    #[repr(C)]
    struct Security {
        length: u32,
        descriptor: *mut std::ffi::c_void,
        inherit: i32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreatePipe(reader: *mut RawHandle, writer: *mut RawHandle, security: *const Security, size: u32) -> i32;
        fn SetHandleInformation(handle: RawHandle, mask: u32, flags: u32) -> i32;
    }
    /// A pipe whose two ends are given to the processes that start.
    fn pipe() -> std::io::Result<(OwnedHandle, OwnedHandle)> {
        let security = Security { length: std::mem::size_of::<Security>() as u32, descriptor: std::ptr::null_mut(), inherit: 1 };
        let (mut reader, mut writer): (RawHandle, RawHandle) = (std::ptr::null_mut(), std::ptr::null_mut());
        // SAFETY: the pointers are those of local variables, and the handles are owned at once.
        unsafe {
            if CreatePipe(&mut reader, &mut writer, &security, 1 << 16) == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok((OwnedHandle::from_raw_handle(reader), OwnedHandle::from_raw_handle(writer)))
        }
    }
    fn keep(handle: &OwnedHandle) -> std::io::Result<()> {
        // SAFETY: the handle is open.
        if unsafe { SetHandleInformation(handle.as_raw_handle(), 1, 0) } == 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
    }
    // One browser at a time: another one would inherit these pipes and keep them open.
    static STARTING: Mutex<()> = Mutex::new(());
    let _starting = open(&STARTING);
    let ((its_reader, writer), (reader, its_writer)) = (pipe()?, pipe()?);
    keep(&writer)?;
    keep(&reader)?;
    command.arg(format!("--remote-debugging-io-pipes={},{}", its_reader.as_raw_handle() as usize, its_writer.as_raw_handle() as usize));
    let child = command.spawn()?;
    Ok((child, File::from(writer), File::from(reader)))
}

/// The browser, with the pipe that it reads and the pipe that it writes: its files 3 and 4.
#[cfg(unix)]
fn start(mut command: Command) -> std::io::Result<(Child, File, File)> {
    use std::os::fd::{AsRawFd, OwnedFd};
    use std::os::unix::net::UnixStream;
    use std::os::unix::process::CommandExt;
    extern "C" {
        fn dup2(from: i32, to: i32) -> i32;
        fn fcntl(file: i32, command: i32, ...) -> i32;
    }
    const F_DUPFD: i32 = 0;
    let ((its_reader, writer), (reader, its_writer)) = (UnixStream::pair()?, UnixStream::pair()?);
    let (from, to) = (its_reader.as_raw_fd(), its_writer.as_raw_fd());
    // SAFETY: only dup2 and fcntl are called between the fork and the exec, on files that are open.
    unsafe {
        command.pre_exec(move || {
            // Copies above 4 first: one of the two files may be 3 or 4 itself.
            let (from, to) = (fcntl(from, F_DUPFD, 5), fcntl(to, F_DUPFD, 5));
            if from < 0 || to < 0 || dup2(from, 3) < 0 || dup2(to, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let child = command.spawn()?;
    Ok((child, File::from(OwnedFd::from(writer)), File::from(OwnedFd::from(reader))))
}

/// puppeteer.launch(options)
pub async fn rust_ts_launch(options: &Value) -> Result<RustTsBrowser, RustTsError> {
    let options = Options::of("puppeteer.launch", options)?;
    let path = executable(&options)?;
    let mut command = Command::new(&path);
    command.args(arguments(&options)).arg("--remote-debugging-pipe");
    let profile = match options.text("userDataDir") {
        Some(folder) => {
            // The browser does not run in the folder of the program.
            command.arg(format!("--user-data-dir={}", std::path::absolute(folder).unwrap_or_else(|_| folder.into()).display()));
            None
        }
        None => {
            let folder = new_profile().map_err(|e| error(format!("cannot make the profile of the browser: {e}")))?;
            command.arg(format!("--user-data-dir={}", folder.display()));
            Some(folder)
        }
    };
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    let refused = |reason: String| error(format!("Failed to launch the browser process: {reason}"));
    let (mut child, writer, reader) = match start(command) {
        Ok(started) => started,
        Err(e) => {
            if let Some(folder) = &profile {
                let _ = std::fs::remove_dir_all(folder);
            }
            return Err(refused(format!(" {e}")));
        }
    };
    // What the browser says, for the error of a launch that fails.
    let said = Arc::new(Mutex::new(Vec::new()));
    if let Some(mut stderr) = child.stderr.take() {
        let said = Arc::clone(&said);
        std::thread::spawn(move || {
            let mut part = [0; 4096];
            while let Ok(n @ 1..) = stderr.read(&mut part) {
                let mut said = open(&said);
                if said.len() < 1 << 16 {
                    said.extend_from_slice(&part[..n]);
                }
            }
        });
    }
    let wire = Arc::new(Wire { writer: Mutex::new(Some(writer)), calls: Mutex::default(), limit: options.number("protocolTimeout").unwrap_or(180_000.0) });
    let listener = Arc::clone(&wire);
    std::thread::spawn(move || listener.listen(reader));
    let viewport = match options.values.get("defaultViewport") {
        None => json!({ "width": 800, "height": 600 }),
        Some(viewport) => viewport.clone(),
    };
    let process = Process { wire, child: Mutex::new(Some(child)), profile, viewport };
    let ms = options.number("timeout").unwrap_or(30_000.0);
    let ready = within(ms, process.wire.send("Browser.getVersion", json!({}), None), || {
        failure("TimeoutError", format!("Timed out after {ms} ms while waiting for the browser to start!"))
    }).await;
    if let Err(problem) = ready {
        if problem.name == "TimeoutError" {
            return Err(problem);
        }
        let code = process.exit_code().await;
        let said = String::from_utf8_lossy(&open(&said)).trim().to_string();
        return Err(refused(format!(" Code: {code}\n\nstderr:\n{said}\n\nTROUBLESHOOTING: https://pptr.dev/troubleshooting\n")));
    }
    if options.flag("acceptInsecureCerts", false) {
        process.wire.send("Security.setIgnoreCertificateErrors", json!({ "ignore": true }), None).await?;
    }
    Ok(RustTsBrowser { process: Arc::new(process) })
}

impl Process {
    /// The exit status of a browser that stops by itself.
    async fn exit_code(&self) -> String {
        for _ in 0..100 {
            if let Some(Ok(Some(status))) = open(&self.child).as_mut().map(Child::try_wait) {
                return status.code().map_or("null".to_string(), |code| code.to_string());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        "null".to_string()
    }

    /// Has the process ended? It is killed when it must.
    fn ended(&self, now: bool) -> bool {
        let mut child = open(&self.child);
        let Some(running) = child.as_mut() else { return true };
        if now {
            let _ = running.kill();
            let _ = running.wait();
        } else if matches!(running.try_wait(), Ok(None)) {
            return false;
        }
        *child = None;
        true
    }

    /// Windows keeps the files of a process for a moment after its end.
    fn cleaned(&self) -> bool {
        match &self.profile {
            Some(folder) => std::fs::remove_dir_all(folder).is_ok() || !folder.exists(),
            None => true,
        }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        let pause = || std::thread::sleep(Duration::from_millis(20));
        if open(&self.child).is_some() {
            // The browser stops when its pipe is closed.
            open(&self.wire.writer).take();
            for _ in 0..100 {
                if self.ended(false) {
                    break;
                }
                pause();
            }
            self.ended(true);
        }
        for _ in 0..50 {
            if self.cleaned() {
                break;
            }
            pause();
        }
    }
}

#[allow(dead_code)]
impl RustTsBrowser {
    /// browser.newPage()
    pub async fn new_page(&self) -> Result<RustTsPage, RustTsError> {
        let wire = &self.process.wire;
        let target = wire.send("Target.createTarget", json!({ "url": "about:blank" }), None).await?["targetId"].as_str().unwrap_or("").to_string();
        let session = wire.send("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None).await?["sessionId"].as_str().unwrap_or("").to_string();
        let frames = Frames { main: target.clone(), url: "about:blank".to_string(), all: HashMap::new(), ended: Ended::No };
        let tab = Arc::new(Tab { frames: Mutex::new(frames), changed: watch::channel(()).0 });
        open(&wire.calls).pages.insert(session.clone(), Arc::clone(&tab));
        let limits = Mutex::new(Limits { all: None, navigation: None });
        let page = RustTsPage { browser: self.clone(), held: Arc::new(Held { target, session, tab, limits }) };
        page.send("Page.enable", json!({})).await?;
        page.send("Page.setLifecycleEventsEnabled", json!({ "enabled": true })).await?;
        if self.process.viewport.is_object() {
            page.set_viewport(&self.process.viewport).await?;
        }
        Ok(page)
    }

    /// browser.version()
    pub async fn version(&self) -> Result<String, RustTsError> {
        let version = self.process.wire.send("Browser.getVersion", json!({}), None).await?;
        Ok(version["product"].as_str().unwrap_or("").to_string())
    }

    /// browser.connected
    pub fn connected(&self) -> bool {
        !open(&self.process.wire.calls).closed
    }

    /// browser.close()
    pub async fn close(&self) -> Result<(), RustTsError> {
        let process = &self.process;
        if self.connected() {
            let _ = within(5_000.0, process.wire.send("Browser.close", json!({}), None), || late(5_000.0)).await;
        }
        for _ in 0..500 {
            if process.ended(false) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        process.ended(true);
        for _ in 0..50 {
            if process.cleaned() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        Ok(())
    }
}

// ---------- a page ----------

/// The time limits that the page gives to its calls, in milliseconds.
struct Limits {
    all: Option<f64>,
    navigation: Option<f64>,
}

struct Held {
    target: String,
    session: String,
    tab: Arc<Tab>,
    limits: Mutex<Limits>,
}

/// A page of a browser: a handle, as in puppeteer.
#[derive(Clone)]
pub struct RustTsPage {
    browser: RustTsBrowser,
    held: Arc<Held>,
}

impl std::fmt::Debug for RustTsPage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Page")
    }
}

/// The size of a paper, in inches.
fn paper(format: &str) -> Result<(f64, f64), RustTsError> {
    Ok(match format.to_lowercase().as_str() {
        "letter" => (8.5, 11.0),
        "legal" => (8.5, 14.0),
        "tabloid" => (11.0, 17.0),
        "ledger" => (17.0, 11.0),
        "a0" => (33.1102, 46.811),
        "a1" => (23.3858, 33.1102),
        "a2" => (16.5354, 23.3858),
        "a3" => (11.6929, 16.5354),
        "a4" => (8.2677, 11.6929),
        "a5" => (5.8268, 8.2677),
        "a6" => (4.1339, 5.8268),
        _ => return Err(error(format!("Unknown paper format: {format}"))),
    })
}

/// "2cm", "10mm", "1in", "96px" or a number of pixels, in inches.
fn inches(length: Option<&Value>) -> Result<Option<f64>, RustTsError> {
    let pixels = match length {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(text)) => {
            let units = [("px", 1.0), ("in", 96.0), ("cm", 96.0 / 2.54), ("mm", 96.0 / 25.4), ("pt", 96.0 / 72.0), ("pc", 16.0)];
            let lower = text.to_lowercase();
            let (number, unit) = units.iter().find_map(|(name, size)| Some((lower.strip_suffix(name)?, *size))).unwrap_or((lower.as_str(), 1.0));
            let number = number.trim();
            let value = if number.is_empty() { Ok(0.0) } else { number.parse::<f64>() };
            value.map_err(|_| error(format!("Failed to parse parameter value: {text}")))? * unit
        }
        Some(other) => return Err(error(format!("page.pdf() Cannot handle parameter type: {}", if other.is_boolean() { "boolean" } else { "object" }))),
    };
    Ok(Some(pixels / 96.0))
}

const CONTENT: &str = r#"(() => {
    let content = "";
    for (const node of document.childNodes)
        content += node === document.documentElement ? node.outerHTML : new XMLSerializer().serializeToString(node);
    return content;
})()"#;

#[allow(dead_code)]
impl RustTsPage {
    async fn send(&self, method: &str, params: Value) -> Answer {
        if open(&self.held.tab.frames).ended != Ended::No && self.browser.connected() {
            return Err(failure("TargetCloseError", format!("Protocol error ({method}): Session closed. Most likely the page has been closed.")));
        }
        self.browser.process.wire.send(method, params, Some(&self.held.session)).await
    }

    /// The value of a JavaScript expression, in the page.
    async fn value(&self, expression: &str) -> Answer {
        if self.is_closed() {
            return Err(error("Execution context was destroyed".to_string()));
        }
        let mut given = self.send("Runtime.evaluate", json!({ "expression": expression, "returnByValue": true, "awaitPromise": true, "userGesture": true })).await?;
        let thrown = &given["exceptionDetails"];
        if !thrown.is_null() {
            let text = thrown["exception"]["description"].as_str().or(thrown["text"].as_str()).unwrap_or("").lines().next().unwrap_or("").to_string();
            return Err(error(text.strip_prefix("Error: ").unwrap_or(&text).to_string()));
        }
        Ok(given["result"]["value"].take())
    }

    fn navigation_limit(&self, options: &Options) -> f64 {
        let limits = open(&self.held.limits);
        options.number("timeout").or(limits.navigation).or(limits.all).unwrap_or(30_000.0)
    }

    fn limit(&self, options: &Options) -> f64 {
        options.number("timeout").or(open(&self.held.limits).all).unwrap_or(30_000.0)
    }

    /// page.setContent(html, options)
    pub async fn set_content(&self, html: &str, options: &Value) -> Result<(), RustTsError> {
        let options = Options::of("page.setContent", options)?;
        let (events, ms) = (options.wait_until()?, self.navigation_limit(&options));
        // The document is opened again: its events start again with "init".
        self.value(&format!("(html => {{ document.open(); document.write(html); document.close(); }})({})", json!(html))).await?;
        within(ms, self.held.tab.loaded(&events, None), || navigation_late(ms)).await
    }

    /// page.goto(url, options)
    pub async fn goto(&self, url: &str, options: &Value) -> Result<(), RustTsError> {
        let options = Options::of("page.goto", options)?;
        let (events, ms) = (options.wait_until()?, self.navigation_limit(&options));
        let left = {
            let frames = open(&self.held.tab.frames);
            frames.all.get(&frames.main).map(|main| main.loader.clone()).unwrap_or_default()
        };
        let mut params = json!({ "url": url });
        if let Some(referer) = options.text("referer") {
            params["referrer"] = json!(referer);
        }
        within(ms, async {
            let given = self.send("Page.navigate", params).await?;
            match given["errorText"].as_str() {
                Some(text) if !text.is_empty() && text != "net::ERR_HTTP_RESPONSE_CODE_FAILURE" => return Err(error(format!("{text} at {url}"))),
                _ => {}
            }
            // No loader: another place of the same document.
            let left = given["loaderId"].as_str().filter(|loader| !loader.is_empty()).map(|_| left.as_str());
            self.held.tab.loaded(&events, left).await
        }, || navigation_late(ms)).await
    }

    /// The background of the page: transparent, or the one of the browser.
    async fn transparent(&self, on: bool) -> Result<(), RustTsError> {
        let params = if on { json!({ "color": { "r": 0, "g": 0, "b": 0, "a": 0 } }) } else { json!({}) };
        self.send("Emulation.setDefaultBackgroundColorOverride", params).await.map(|_| ())
    }

    /// page.pdf(options)
    pub async fn pdf(&self, options: &Value) -> Result<Vec<u8>, RustTsError> {
        let options = Options::of("page.pdf", options)?;
        let ms = self.limit(&options);
        let (mut width, mut height) = paper(options.text("format").unwrap_or("letter"))?;
        if options.text("format").is_none() {
            width = inches(options.get("width"))?.unwrap_or(width);
            height = inches(options.get("height"))?.unwrap_or(height);
        }
        let margin = |side: &str| -> Result<f64, RustTsError> { Ok(inches(options.get("margin").and_then(|margin| margin.get(side)))?.unwrap_or(0.0)) };
        let (top, bottom, left, right) = (margin("top")?, margin("bottom")?, margin("left")?, margin("right")?);
        let outline = options.flag("outline", false);
        let params = json!({
            "transferMode": "ReturnAsStream",
            "landscape": options.flag("landscape", false),
            "displayHeaderFooter": options.flag("displayHeaderFooter", false),
            "headerTemplate": options.text("headerTemplate").unwrap_or(""),
            "footerTemplate": options.text("footerTemplate").unwrap_or(""),
            "printBackground": options.flag("printBackground", false),
            "scale": options.number("scale").unwrap_or(1.0),
            "paperWidth": width,
            "paperHeight": height,
            "marginTop": top,
            "marginBottom": bottom,
            "marginLeft": left,
            "marginRight": right,
            "pageRanges": options.text("pageRanges").unwrap_or(""),
            "preferCSSPageSize": options.flag("preferCSSPageSize", false),
            "generateTaggedPDF": outline || options.flag("tagged", true),
            "generateDocumentOutline": outline,
        });
        let clear = options.flag("omitBackground", false);
        if clear {
            self.transparent(true).await?;
        }
        let printed = async {
            if options.flag("waitForFonts", true) {
                within(ms, self.value("document.fonts.ready.then(() => undefined)"), || late(ms)).await?;
            }
            within(ms, self.send("Page.printToPDF", params), || late(ms)).await
        }.await;
        if clear {
            let _ = self.transparent(false).await;
        }
        let file = self.stream(printed?["stream"].as_str().unwrap_or("")).await?;
        self.save(&options, &file)?;
        Ok(file)
    }

    /// The bytes of a file that the browser keeps, part by part.
    async fn stream(&self, handle: &str) -> Result<Vec<u8>, RustTsError> {
        let mut file = Vec::new();
        loop {
            let part = self.send("IO.read", json!({ "handle": handle, "size": 1 << 20 })).await?;
            let data = part["data"].as_str().unwrap_or("");
            if part["base64Encoded"] == true {
                file.extend(decoded(data)?);
            } else {
                file.extend_from_slice(data.as_bytes());
            }
            if part["eof"] == true {
                break;
            }
        }
        self.send("IO.close", json!({ "handle": handle })).await?;
        Ok(file)
    }

    /// The path option.
    fn save(&self, options: &Options, file: &[u8]) -> Result<(), RustTsError> {
        options.text("path").map_or(Ok(()), |path| super::fs::rust_ts_fs_write(path, file))
    }

    /// page.screenshot(options)
    pub async fn screenshot(&self, options: &Value) -> Result<Vec<u8>, RustTsError> {
        let options = Options::of("page.screenshot", options)?;
        let extension = options.text("path").map(|path| path.rsplit('.').next().unwrap_or("").to_lowercase());
        let kind = match (options.text("type"), extension.as_deref()) {
            (Some(kind), _) => kind,
            (None, Some("jpeg" | "jpg")) => "jpeg",
            (None, Some("webp")) => "webp",
            _ => "png",
        };
        let quality = options.number("quality");
        if let Some(quality) = quality {
            if !(0.0..=100.0).contains(&quality) {
                return Err(error(format!("Expected 'quality' ({quality}) to be between 0 and 100, inclusive.")));
            }
            if kind != "jpeg" && kind != "webp" {
                return Err(error(format!("{kind} screenshots do not support 'quality'.")));
            }
        }
        let full = options.flag("fullPage", false);
        let clip = match options.get("clip") {
            None => None,
            Some(clip) => {
                let side = |name: &str| clip[name].as_f64().unwrap_or(0.0);
                let (x, y, width, height) = (side("x"), side("y"), side("width"), side("height"));
                for (name, size) in [("width", width), ("height", height)] {
                    if size <= 0.0 {
                        return Err(error(format!("'{name}' in 'clip' must be positive.")));
                    }
                }
                if full {
                    return Err(error("'clip' and 'fullPage' are mutually exclusive".to_string()));
                }
                let (left, top) = (x.round(), y.round());
                Some(json!({ "x": left, "y": top, "width": (width + x - left).round(), "height": (height + y - top).round(), "scale": clip["scale"].as_f64().unwrap_or(1.0) }))
            }
        };
        let mut params = json!({
            "format": kind,
            "optimizeForSpeed": options.flag("optimizeForSpeed", false),
            "fromSurface": options.flag("fromSurface", true),
            "captureBeyondViewport": (full || clip.is_some()) && options.flag("captureBeyondViewport", true),
        });
        if let Some(quality) = quality {
            params["quality"] = json!(quality.round() as i64);
        }
        if let Some(clip) = clip {
            params["clip"] = clip;
        }
        let clear = options.flag("omitBackground", false) && kind != "jpeg";
        if clear {
            self.transparent(true).await?;
        }
        let taken = self.send("Page.captureScreenshot", params).await;
        if clear {
            let _ = self.transparent(false).await;
        }
        let file = decoded(taken?["data"].as_str().unwrap_or(""))?;
        self.save(&options, &file)?;
        Ok(file)
    }

    /// page.setViewport(viewport)
    pub async fn set_viewport(&self, viewport: &Value) -> Result<(), RustTsError> {
        let viewport = Options::of("page.setViewport", viewport)?;
        let size = |name: &str| viewport.number(name).unwrap_or(0.0) as i64;
        let landscape = viewport.flag("isLandscape", false);
        self.send("Emulation.setDeviceMetricsOverride", json!({
            "mobile": viewport.flag("isMobile", false),
            "width": size("width"),
            "height": size("height"),
            "deviceScaleFactor": viewport.number("deviceScaleFactor").unwrap_or(1.0),
            "screenOrientation": if landscape { json!({ "angle": 90, "type": "landscapePrimary" }) } else { json!({ "angle": 0, "type": "portraitPrimary" }) },
        })).await?;
        self.send("Emulation.setTouchEmulationEnabled", json!({ "enabled": viewport.flag("hasTouch", false) })).await.map(|_| ())
    }

    /// page.emulateMediaType(type): None gives back the one of the browser.
    pub async fn emulate_media_type(&self, media: Option<&str>) -> Result<(), RustTsError> {
        match media {
            None | Some("screen" | "print") => self.send("Emulation.setEmulatedMedia", json!({ "media": media.unwrap_or("") })).await.map(|_| ()),
            Some(other) => Err(error(format!("Unsupported media type: {other}"))),
        }
    }

    /// page.setDefaultTimeout(ms)
    pub fn set_default_timeout(&self, ms: f64) {
        open(&self.held.limits).all = Some(ms);
    }

    /// page.setDefaultNavigationTimeout(ms)
    pub fn set_default_navigation_timeout(&self, ms: f64) {
        open(&self.held.limits).navigation = Some(ms);
    }

    /// page.title()
    pub async fn title(&self) -> Result<String, RustTsError> {
        Ok(self.value("document.title").await?.as_str().unwrap_or("").to_string())
    }

    /// page.content()
    pub async fn content(&self) -> Result<String, RustTsError> {
        Ok(self.value(CONTENT).await?.as_str().unwrap_or("").to_string())
    }

    /// page.url()
    pub fn url(&self) -> String {
        open(&self.held.tab.frames).url.clone()
    }

    /// page.isClosed()
    pub fn is_closed(&self) -> bool {
        open(&self.held.tab.frames).ended != Ended::No
    }

    /// page.close()
    pub async fn close(&self) -> Result<(), RustTsError> {
        if !self.browser.connected() {
            return Err(error("Connection closed. Most likely the page has been closed.".to_string()));
        }
        self.browser.process.wire.send("Target.closeTarget", json!({ "targetId": self.held.target }), None).await?;
        let mut changed = self.held.tab.changed.subscribe();
        while !self.is_closed() {
            if changed.changed().await.is_err() {
                break;
            }
        }
        Ok(())
    }
}

fn navigation_late(ms: f64) -> RustTsError {
    failure("TimeoutError", format!("Navigation timeout of {ms} ms exceeded"))
}

fn decoded(data: &str) -> Result<Vec<u8>, RustTsError> {
    base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| error("the browser gave a file that cannot be read".to_string()))
}
`;
