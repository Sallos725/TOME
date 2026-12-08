#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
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

fn pick_free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(4173)
}

fn user_home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir())
}

fn resolve_initial_workspace() -> PathBuf {
    let tome_dir = user_home_dir().join(".tome");
    let reg_path = tome_dir.join("workspaces.json");

    if let Ok(raw) = fs::read_to_string(&reg_path) {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(arr) = parsed.get("workspaces").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(p) = item.get("path").and_then(|v| v.as_str()) {
                        let candidate = PathBuf::from(p);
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
        let _ = fs::create_dir_all(default_ws.join("bot/lorebook"));
        let _ = fs::create_dir_all(default_ws.join("bot/first_messages"));
        let _ = fs::create_dir_all(default_ws.join("bot/scripts"));
        let _ = fs::create_dir_all(default_ws.join("world"));

        let _ = fs::write(
            default_ws.join("bot.yaml"),
            "schemaVersion: 1\nkind: card\nid: starter-bot\ncard:\n  name: TOME Starter Bot\n  version: \"1.0.0\"\n  description:\n    file: bot/Main_Description.md\n  greetings:\n    files: bot/first_messages/*.md\n  toggles:\n    file: bot/Toggles.md\n  style:\n    files:\n      - bot/Style.css\n    minify: none\nfolders:\n  - id: world\n    name: World & Characters\nsources:\n  - id: lore\n    files: bot/lorebook/*.md\n    format: frontmatter\n    folder: world\nscripts:\n  - files: bot/scripts/*.yaml\nbuild:\n  timestamp: fixed:1700000000\n",
        );
        let _ = fs::write(
            default_ws.join("bot/Main_Description.md"),
            "# TOME Starter Bot\n\n상단의 📂 프로젝트 버튼에서 기존 봇 폴더를 열거나 새 프로젝트를 만들 수 있습니다.\n",
        );
        let _ = fs::write(
            default_ws.join("bot/first_messages/01.md"),
            "안녕하세요, {{user}}. TOME Studio 데스크톱에 오신 것을 환영합니다.\n",
        );
        let _ = fs::write(default_ws.join("bot/Toggles.md"), "hud_enabled=상태창 표시\n");
        let _ = fs::write(
            default_ws.join("bot/Style.css"),
            ".tome-hud {\n  padding: 10px 12px;\n  border-radius: 8px;\n}\n",
        );
        let _ = fs::write(
            default_ws.join("bot/lorebook/01-welcome.md"),
            "---\nid: welcome\nname: 시작 가이드\nkeys: [시작, guide]\norder: 500\nalwaysActive: true\n---\nTOME Studio 기본 워크스페이스입니다.\n",
        );
        let _ = fs::write(
            default_ws.join("bot/scripts/01-regex.yaml"),
            "- comment: Status HUD\n  in: \"<status>([\\\\s\\\\S]*?)</status>\"\n  out: \"<div class='tome-hud'>$1</div>\"\n  type: editdisplay\n",
        );
        let _ = fs::write(
            default_ws.join("AGENTS.md"),
            "# AGENTS.md — TOME Starter Bot\n\n이 폴더는 TOME Studio 기본 워크스페이스입니다.\n",
        );
        let _ = fs::write(
            default_ws.join("world/00_World_Bible.md"),
            "# World Bible\n\n세계관 설정집을 여기에 정리하세요.\n",
        );
    }

    default_ws
}

fn find_sidecar_node() -> PathBuf {
    let bin_name = if cfg!(target_os = "windows") {
        "tome-node.exe"
    } else {
        "tome-node"
    };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join(bin_name);
            if bundled.is_file() {
                return bundled;
            }
        }
    }
    PathBuf::from(if cfg!(target_os = "windows") { "node.exe" } else { "node" })
}

fn locate_server_bundle(resource_dir: &Path) -> (PathBuf, PathBuf) {
    let candidates = [
        resource_dir.join("resources").join("server"),
        resource_dir.join("server"),
    ];
    for dir in candidates {
        let entry = dir.join("tome-studio.mjs");
        if entry.is_file() {
            return (entry, dir.join("web"));
        }
    }
    let fallback = resource_dir.join("resources").join("server");
    (fallback.join("tome-studio.mjs"), fallback.join("web"))
}

fn wait_for_server(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

fn main() {
    let app = tauri::Builder::default()
        .manage(SidecarState(Mutex::new(None)))
        .setup(|app| {
            let port = pick_free_port();
            let workspace_dir = resolve_initial_workspace();
            let resource_dir = app.path().resource_dir()?;
            let (server_script, web_dir) = locate_server_bundle(&resource_dir);
            let node_bin = find_sidecar_node();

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
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());

            #[cfg(target_os = "windows")]
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

            if let Ok(child) = cmd.spawn() {
                if let Ok(mut guard) = app.state::<SidecarState>().0.lock() {
                    *guard = Some(child);
                }
            }

            let app_handle = app.handle().clone();
            thread::spawn(move || {
                if wait_for_server(port, Duration::from_secs(20)) {
                    let url_str = format!("http://127.0.0.1:{port}");
                    if let (Some(win), Ok(url)) = (
                        app_handle.get_webview_window("main"),
                        tauri::Url::parse(&url_str),
                    ) {
                        let _ = win.navigate(url);
                    }
                }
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
