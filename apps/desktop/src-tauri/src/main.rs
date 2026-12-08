#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

struct SidecarState(Mutex<Option<Child>>);

/// Strip Windows extended-length verbatim path prefixes (`\\?\` / `\\?\UNC\`)
/// so Node.js ESM loader and `TOME_STUDIO_WEB_DIR` receive standard paths.
fn clean_path(path: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let raw = path.to_string_lossy();
        if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

fn pick_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(4173)
}

fn user_home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .map(clean_path)
        .unwrap_or_else(|| clean_path(std::env::temp_dir()))
}

fn tome_state_dir() -> PathBuf {
    let dir = user_home_dir().join(".tome");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn append_log(log_path: &Path, line: &str) {
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "{line}");
    }
}

fn resolve_initial_workspace() -> PathBuf {
    let tome_dir = tome_state_dir();
    let reg_path = tome_dir.join("workspaces.json");

    if let Ok(raw) = fs::read_to_string(&reg_path) {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(arr) = parsed.get("workspaces").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(p) = item.get("path").and_then(|v| v.as_str()) {
                        let candidate = clean_path(PathBuf::from(p));
                        if candidate.join("bot.yaml").is_file() {
                            return candidate;
                        }
                    }
                }
            }
        }
    }

    // Create a ready-to-use default workspace on first launch
    let default_ws = tome_dir.join("default-workspace");
    if !default_ws.join("bot.yaml").is_file() {
        let _ = fs::create_dir_all(default_ws.join("bot").join("lorebook"));
        let _ = fs::create_dir_all(default_ws.join("bot").join("first_messages"));
        let _ = fs::create_dir_all(default_ws.join("bot").join("scripts"));
        let _ = fs::create_dir_all(default_ws.join("world"));

        let _ = fs::write(
            default_ws.join("bot.yaml"),
            "schemaVersion: 1\nkind: card\nid: starter-bot\ncard:\n  name: TOME Starter Bot\n  version: \"1.0.0\"\n  description:\n    file: bot/Main_Description.md\n  greetings:\n    files: bot/first_messages/*.md\n  toggles:\n    file: bot/Toggles.md\n  style:\n    files:\n      - bot/Style.css\n    minify: none\nfolders:\n  - id: world\n    name: World & Characters\nsources:\n  - id: lore\n    files: bot/lorebook/*.md\n    format: frontmatter\n    folder: world\nscripts:\n  - files: bot/scripts/*.yaml\nbuild:\n  timestamp: fixed:1700000000\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("Main_Description.md"),
            "# TOME Starter Bot\n\n상단의 워크스페이스 스위처에서 기존 봇 폴더를 열거나 새 프로젝트를 만들 수 있습니다.\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("first_messages").join("01.md"),
            "안녕하세요, {{user}}. TOME Studio 데스크톱에 오신 것을 환영합니다.\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("Toggles.md"),
            "hud_enabled=상태창 표시\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("Style.css"),
            ".tome-hud {\n  padding: 10px 12px;\n  border-radius: 8px;\n}\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("lorebook").join("01-welcome.md"),
            "---\nid: welcome\nname: 시작 가이드\nkeys: [시작, guide]\norder: 500\nalwaysActive: true\n---\nTOME Studio 기본 워크스페이스입니다.\n",
        );
        let _ = fs::write(
            default_ws.join("bot").join("scripts").join("01-regex.yaml"),
            "- comment: Status HUD\n  in: \"<status>([\\\\s\\\\S]*?)</status>\"\n  out: \"<div class='tome-hud'>$1</div>\"\n  type: editdisplay\n",
        );
        let _ = fs::write(
            default_ws.join("AGENTS.md"),
            "# AGENTS.md — TOME Starter Bot\n\n이 폴더는 TOME Studio 기본 워크스페이스입니다.\n",
        );
        let _ = fs::write(
            default_ws.join("world").join("00_World_Bible.md"),
            "# World Bible\n\n세계관 설정집을 여기에 정리하세요.\n",
        );
    }

    default_ws
}

fn find_sidecar_node(resource_dir: &Path) -> PathBuf {
    let bin_name = if cfg!(target_os = "windows") {
        "tome-node.exe"
    } else {
        "tome-node"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        let exe_clean = clean_path(exe);
        if let Some(dir) = exe_clean.parent() {
            candidates.push(dir.join(bin_name));
            candidates.push(dir.join("binaries").join(bin_name));
        }
    }
    candidates.push(resource_dir.join(bin_name));
    candidates.push(resource_dir.join("binaries").join(bin_name));

    for cand in candidates {
        if cand.is_file() {
            return clean_path(cand);
        }
    }

    PathBuf::from(if cfg!(target_os = "windows") {
        "node.exe"
    } else {
        "node"
    })
}

fn locate_server_bundle(resource_dir: &Path) -> (PathBuf, PathBuf) {
    let mut dirs: Vec<PathBuf> = vec![
        resource_dir.join("resources").join("server"),
        resource_dir.join("server"),
    ];

    if let Ok(exe) = std::env::current_exe() {
        let exe_clean = clean_path(exe);
        if let Some(dir) = exe_clean.parent() {
            dirs.push(dir.join("resources").join("server"));
            dirs.push(dir.join("server"));
        }
    }

    for dir in dirs {
        let clean_dir = clean_path(dir);
        let entry = clean_dir.join("tome-studio.mjs");
        if entry.is_file() {
            return (entry, clean_dir.join("web"));
        }
    }

    let fallback = clean_path(resource_dir.join("resources").join("server"));
    (fallback.join("tome-studio.mjs"), fallback.join("web"))
}

fn show_splash_error(app_handle: &tauri::AppHandle, title: &str, detail: &str) {
    if let Some(win) = app_handle.get_webview_window("main") {
        let title_json = serde_json::to_string(title).unwrap_or_else(|_| "\"Startup Error\"".into());
        let detail_json = serde_json::to_string(detail).unwrap_or_else(|_| "\"\"".into());
        let js = format!(
            "if (window.__tomeShowError) {{ window.__tomeShowError({title_json}, {detail_json}); }}"
        );
        let _ = win.eval(&js);
    }
}

fn read_log_tail(log_path: &Path) -> String {
    match fs::read_to_string(log_path) {
        Ok(content) => {
            let lines: Vec<&str> = content.lines().collect();
            let start = lines.len().saturating_sub(24);
            lines[start..].join("\n")
        }
        Err(_) => String::new(),
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(SidecarState(Mutex::new(None)))
        .setup(|app| {
            // Explicitly set high-resolution runtime window & taskbar icon (WM_SETICON on Windows)
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png")) {
                    let _ = win.set_icon(icon);
                } else if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
            }

            let port = pick_free_port();
            let workspace_dir = clean_path(resolve_initial_workspace());
            let resource_dir = clean_path(app.path().resource_dir()?);
            let (server_script, web_dir) = locate_server_bundle(&resource_dir);
            let skills_dir = web_dir.parent().map(|p| p.join("skills")).unwrap_or_else(|| resource_dir.join("resources").join("server").join("skills"));
            let node_bin = find_sidecar_node(&resource_dir);
            let log_path = tome_state_dir().join("desktop.log");

            let _ = fs::write(
                &log_path,
                format!(
                    "=== TOME Studio Desktop Launch ===\nport: {port}\nnode_bin: {} (exists={})\nserver_script: {} (exists={})\nweb_dir: {} (exists={})\nworkspace_dir: {} (exists={})\nresource_dir: {}\n",
                    node_bin.display(),
                    node_bin.is_file(),
                    server_script.display(),
                    server_script.is_file(),
                    web_dir.display(),
                    web_dir.is_dir(),
                    workspace_dir.display(),
                    workspace_dir.is_dir(),
                    resource_dir.display(),
                ),
            );

            let stdout_stdio = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&log_path)
                .map(Stdio::from)
                .unwrap_or_else(|_| Stdio::null());
            let stderr_stdio = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&log_path)
                .map(Stdio::from)
                .unwrap_or_else(|_| Stdio::null());

            let mut cmd = Command::new(&node_bin);
            cmd.arg(&server_script)
                .arg("studio")
                .arg("--host")
                .arg("127.0.0.1")
                .arg("--port")
                .arg(port.to_string())
                .arg("--target")
                .arg(&workspace_dir)
                .env("TOME_STUDIO_WEB_DIR", &web_dir)
                .env("TOME_STUDIO_SKILLS_DIR", &skills_dir)
                .stdin(Stdio::null())
                .stdout(stdout_stdio)
                .stderr(stderr_stdio);

            #[cfg(target_os = "windows")]
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

            let spawn_err: Option<String> = match cmd.spawn() {
                Ok(child) => {
                    if let Ok(mut guard) = app.state::<SidecarState>().0.lock() {
                        *guard = Some(child);
                    }
                    None
                }
                Err(err) => {
                    let msg = format!("Failed to spawn sidecar ({}): {err}", node_bin.display());
                    append_log(&log_path, &msg);
                    Some(msg)
                }
            };

            let app_handle = app.handle().clone();
            let log_path_bg = log_path.clone();
            thread::spawn(move || {
                if let Some(err_msg) = spawn_err {
                    thread::sleep(Duration::from_millis(300));
                    show_splash_error(
                        &app_handle,
                        "로컬 서버 실행에 실패했습니다",
                        &format!("{err_msg}\n\n로그 파일: {}", log_path_bg.display()),
                    );
                    return;
                }

                let start = Instant::now();
                let timeout = Duration::from_secs(20);
                while start.elapsed() < timeout {
                    if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                        let url_str = format!("http://127.0.0.1:{port}");
                        if let (Some(win), Ok(url)) = (
                            app_handle.get_webview_window("main"),
                            tauri::Url::parse(&url_str),
                        ) {
                            let _ = win.navigate(url);
                        }
                        return;
                    }

                    // Detect early crash instead of waiting full timeout
                    if let Ok(mut guard) = app_handle.state::<SidecarState>().0.lock() {
                        if let Some(child) = guard.as_mut() {
                            if let Ok(Some(status)) = child.try_wait() {
                                let tail = read_log_tail(&log_path_bg);
                                show_splash_error(
                                    &app_handle,
                                    &format!("로컬 서버가 비정상 종료되었습니다 ({status})"),
                                    &format!("로그 파일: {}\n\n{tail}", log_path_bg.display()),
                                );
                                return;
                            }
                        }
                    }

                    thread::sleep(Duration::from_millis(100));
                }

                let tail = read_log_tail(&log_path_bg);
                show_splash_error(
                    &app_handle,
                    "로컬 서버 응답 시간이 초과되었습니다 (20초)",
                    &format!("로그 파일: {}\n\n{tail}", log_path_bg.display()),
                );
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building TOME Studio desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            if let Ok(mut guard) = app_handle.state::<SidecarState>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}
