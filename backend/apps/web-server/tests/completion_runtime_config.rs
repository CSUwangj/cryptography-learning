use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::thread;
use std::time::Duration;

use tempfile::tempdir;

fn backend_bin() -> &'static str {
    env!("CARGO_BIN_EXE_cryptography-learning-backend")
}

fn free_loopback_port() -> u16 {
    TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .expect("bind ephemeral")
        .local_addr()
        .expect("local address")
        .port()
}

fn write_site(working_directory: &Path) -> (PathBuf, PathBuf) {
    let static_root = working_directory.join("www");
    std::fs::create_dir(&static_root).expect("create static root");
    std::fs::write(
        static_root.join("index.html"),
        "<!doctype html><html><head><title>Completion</title></head><body><div id=\"root\"></div></body></html>",
    )
    .expect("write index");
    let config_path = working_directory.join("config.ron");
    std::fs::write(
        &config_path,
        "Configuration(schema_version: 1, practice: (lab_categories: []))",
    )
    .expect("write configuration");
    (static_root, config_path)
}

struct Server {
    child: Child,
    address: SocketAddr,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn spawn_backend(
    working_directory: &Path,
    static_root: &Path,
    config_path: &Path,
    address: SocketAddr,
    filter: Option<&str>,
) -> Server {
    let mut command = Command::new(backend_bin());
    command
        .arg("--static")
        .arg(static_root)
        .arg("--config")
        .arg(config_path)
        .arg("--access-point")
        .arg(address.to_string())
        .current_dir(working_directory);
    match filter {
        Some(value) => {
            command.env("COMPLETION_DEFAULT_USER_ID_FILTER", value);
        }
        None => {
            command.env_remove("COMPLETION_DEFAULT_USER_ID_FILTER");
        }
    }
    let mut child = command.spawn().expect("start backend binary");
    for _ in 0..200 {
        if TcpStream::connect(address).is_ok() {
            return Server { child, address };
        }
        if let Some(status) = child.try_wait().expect("check backend status") {
            panic!("backend exited before binding with status {status}");
        }
        thread::sleep(Duration::from_millis(10));
    }
    let _ = child.kill();
    let _ = child.wait();
    panic!("backend did not bind {address}");
}

fn http_get(address: SocketAddr, path: &str) -> String {
    let mut stream = TcpStream::connect(address).expect("connect to backend");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .expect("set read timeout");
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
    )
    .expect("send request");
    let mut response = String::new();
    stream.read_to_string(&mut response).expect("read response");
    response
}

fn response_body(response: &str) -> &str {
    let (headers, body) = response
        .split_once("\r\n\r\n")
        .expect("HTTP response separator");
    assert!(
        headers.starts_with("HTTP/1.1 200"),
        "unexpected HTTP response: {response}"
    );
    body
}

fn runtime_filter(html: &str) -> Option<String> {
    let marker = "window.__COMPLETION_RUNTIME_CONFIG__ = ";
    let start = html.find(marker)? + marker.len();
    let rest = &html[start..];
    let end = rest.find(";</script>")?;
    let config: serde_json::Value = serde_json::from_str(&rest[..end]).ok()?;
    config
        .get("defaultUserIdFilter")?
        .as_str()
        .map(str::to_owned)
}

#[test]
fn process_environment_filter_is_injected_into_served_spa_html() {
    let working_directory = tempdir().expect("tempdir");
    let (static_root, config_path) = write_site(working_directory.path());
    let address = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, free_loopback_port()));
    let server = spawn_backend(
        working_directory.path(),
        &static_root,
        &config_path,
        address,
        Some(r"^2026\d{4}$"),
    );

    for path in ["/", "/completion/spring-2026"] {
        let response = http_get(server.address, path);
        let body = response_body(&response);
        let value = runtime_filter(body).expect("served HTML should carry runtime config");
        assert_eq!(value, r"^2026\d{4}$");
        assert_eq!(
            value.chars().filter(|character| *character == '\\').count(),
            1
        );
        assert_eq!(body.matches("__COMPLETION_RUNTIME_CONFIG__").count(), 1);
    }
}

#[test]
fn missing_or_empty_environment_filter_injects_no_runtime_config() {
    for filter in [None, Some("")] {
        let working_directory = tempdir().expect("tempdir");
        let (static_root, config_path) = write_site(working_directory.path());
        let address = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, free_loopback_port()));
        let server = spawn_backend(
            working_directory.path(),
            &static_root,
            &config_path,
            address,
            filter,
        );

        let response = http_get(server.address, "/completion/spring-2026");
        let body = response_body(&response);
        assert!(body.contains("id=\"root\""));
        assert!(!body.contains("__COMPLETION_RUNTIME_CONFIG__"));
    }
}
