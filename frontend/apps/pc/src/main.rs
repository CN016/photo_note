#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Windows 壳只承载线上业务、系统导航和用户授权的原片复制，所有项目权限由业务站校验。
mod originals;
mod transfer;
use originals::{copy_originals, copy_progress, scan_originals, stop_copy, Jobs};
use std::{fs, path::Path};
use tauri::{
    webview::NewWindowResponse, Manager, PhysicalPosition, PhysicalSize, Rect, Url, Webview,
    WebviewBuilder, WebviewUrl, Window, WindowBuilder, WindowEvent,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler};
use windows_core::{Interface, BOOL};

const HOME: &str = "https://photo.016imcn.love/delivery";
const RETRY: &str = "https://tauri.localhost/index.html";

/// 对外只允许可交给系统浏览器的普通 HTTPS 地址，不处理自定义协议或包含凭据的链接。
fn https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
}
fn trusted(url: &Url) -> bool {
    https(url) && url.host_str() == Some("photo.016imcn.love") && url.port().is_none()
}
/// 任务页再次检查主窗口真实 URL。公开链接、登录页、其他路由均无本地复制权限。
fn task_id(url: &Url) -> Option<uuid::Uuid> {
    if !trusted(url) {
        return None;
    }
    let id = url.path().strip_prefix("/delivery/tasks/")?;
    (id.len() == 36)
        .then(|| uuid::Uuid::parse_str(id).ok())
        .flatten()
}
fn external(url: &Url) {
    if https(url) && url.host_str() != Some("tauri.localhost") {
        let _ = open::that_detached(url.as_str());
    }
}

/// WebView2 导航失败不触发 Vue，监听主框架完成事件，在断网和服务暂不可用时提供离线入口。
fn install_retry(window: &Webview) -> tauri::Result<()> {
    let main = window.clone();
    window.with_webview(move |platform| unsafe {
        // WebView2 COM 对象仅在所属 UI 线程访问，取消导航（如外链跳转）不替换原页面。
        let Ok(core) = platform.controller().CoreWebView2() else {
            return;
        };
        let mut token = 0;
        let handler = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            let Some(event) = args else { return Ok(()) };
            let mut ok = BOOL::default();
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
            let mut code = 0;
            event.IsSuccess(&mut ok)?;
            event.WebErrorStatus(&mut status)?;
            if let Ok(http) = event.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                http.HttpStatusCode(&mut code)?;
            }
            if (!ok.as_bool() || code >= 500)
                && status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
                && main.url().is_ok_and(|u| u.as_str() != RETRY)
            {
                let _ = main.navigate(RETRY.parse().unwrap());
            }
            Ok(())
        }));
        let _ = core.add_NavigationCompleted(&handler, &mut token);
    })
}

/// 仅保存逻辑尺寸，不记录页面、登录态或用户文件名。不同屏幕使用居中布局，保留重新调整空间。
fn restored_size(file: &Path) -> (f64, f64) {
    let saved = fs::read_to_string(file).unwrap_or_default();
    let mut values = saved
        .split_whitespace()
        .filter_map(|v| v.parse::<u32>().ok());
    match (values.next(), values.next()) {
        (Some(w @ 900..=8192), Some(h @ 620..=8192)) => (w as f64, h as f64),
        _ => (1320., 860.),
    }
}

const BAR: &str = "https://tauri.localhost/titlebar.html";
/// 本地标题栏和在线工作区分别独占子视图。标题栏只能导航到固定地址或操作所属窗口。
#[tauri::command]
fn window_action(webview: Webview, action: String) -> Result<bool, &'static str> {
    if webview.label() != "titlebar" || !webview.url().is_ok_and(|u| u.as_str() == BAR) {
        return Err("forbidden");
    }
    let window = webview.window();
    let content = window.get_webview("main").ok_or("starting")?;
    let maximized = window.is_maximized().unwrap_or(false);
    match action.as_str() {
        "back" => content.eval("history.back()"),
        "reload" if content.url().is_ok_and(|u| u.as_str() != RETRY) => content.reload(),
        "reload" | "delivery" => content.navigate(HOME.parse().unwrap()),
        "drag" => window.start_dragging(),
        "minimize" => window.minimize(),
        "maximize" if maximized => window.unmaximize(),
        "maximize" => window.maximize(),
        "close" => window.close(),
        "state" => return Ok(maximized),
        _ => return Err("forbidden"),
    }
    .map_err(|_| "unavailable")?;
    Ok(window.is_maximized().unwrap_or(false))
}

/// 按当前屏幕缩放取整一次，两视图共用同一分界，切换 DPI 时不产生缝隙。
fn layout(window: &Window, title: &Webview, content: &Webview) {
    if let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
        let bar = (48. * scale).round() as u32;
        if size.height <= bar || size.width == 0 {
            return;
        }
        let bounds = |y: u32, h: u32| Rect {
            position: PhysicalPosition::new(0, y as i32).into(),
            size: PhysicalSize::new(size.width, h).into(),
        };
        let _ = title.set_bounds(bounds(0, bar));
        let _ = content.set_bounds(bounds(bar, size.height - bar));
    }
}

/// 不允许远程页面传入脚本、CSS 或标题。跨视图只复制两个枚举偏好。
#[tauri::command]
fn set_appearance(webview: Webview, dark: bool, english: bool) -> Result<(), &'static str> {
    if webview.label() != "main" || !webview.url().is_ok_and(|url| trusted(&url)) {
        return Err("forbidden");
    }
    let title = webview.get_webview("titlebar").ok_or("starting")?;
    title
        .eval(format!("window.setAppearance?.({dark},{english})"))
        .map_err(|_| "unavailable")
}
fn main() {
    tauri::Builder::default()
        .manage(Jobs::default())
        .invoke_handler(tauri::generate_handler![
            set_appearance,
            window_action,
            scan_originals,
            copy_originals,
            copy_progress,
            stop_copy
        ])
        .setup(|app| {
            let data = app.path().app_local_data_dir()?;
            fs::create_dir_all(&data)?;
            let size_file = data.join("window-size");
            let (w, h) = restored_size(&size_file);
            let shell = WindowBuilder::new(app, "desktop")
                .title("LightNote")
                .inner_size(w, h)
                .min_inner_size(900., 620.)
                .center()
                .prevent_overflow()
                .decorations(false)
                .shadow(true)
                .resizable(true)
                .visible(false)
                .build()?;
            let title = shell.add_child(
                WebviewBuilder::new("titlebar", WebviewUrl::App("titlebar.html".into()))
                    .use_https_scheme(true)
                    .on_navigation(|url| url.as_str() == BAR)
                    .on_new_window(|_, _| NewWindowResponse::Deny),
                tauri::LogicalPosition::new(0., 0.),
                tauri::LogicalSize::new(w, 48.),
            )?;
            // 关闭原生拖放拦截后，HTML5 文件与目录仍由现有业务表单接收。
            let builder = WebviewBuilder::new("main", WebviewUrl::External(HOME.parse()?))
                .use_https_scheme(true)
                .disable_drag_drop_handler()
                .initialization_script(include_str!("shortcuts.js"))
                .on_navigation(|url| {
                    if trusted(url) || url.as_str() == RETRY {
                        return true;
                    }
                    external(url);
                    false
                })
                .on_new_window(|url, _| {
                    external(&url);
                    NewWindowResponse::Deny
                });
            let main = shell.add_child(
                builder,
                tauri::LogicalPosition::new(0., 48.),
                tauri::LogicalSize::new(w, h - 48.),
            )?;
            install_retry(&main)?;
            layout(&shell, &title, &main);
            let state = shell.clone();
            shell.on_window_event(move |event| {
                if matches!(
                    event,
                    WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
                ) {
                    layout(&state, &title, &main);
                }
                if let WindowEvent::CloseRequested { .. } = event {
                    if !state.is_minimized().unwrap_or(true)
                        && !state.is_maximized().unwrap_or(true)
                    {
                        if let (Ok(size), Ok(scale)) = (state.inner_size(), state.scale_factor()) {
                            let logical = size.to_logical::<u32>(scale);
                            let _ = fs::write(
                                &size_file,
                                format!("{} {}", logical.width, logical.height),
                            );
                        }
                    }
                    state.state::<Jobs>().cancel_all();
                }
            });
            shell.show()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("LightNote 无法启动");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_owner_task_on_exact_origin() {
        let task = "/delivery/tasks/15fe60d4-707e-4abc-8c70-5b4c27cd3af1";
        assert!(task_id(&format!("https://photo.016imcn.love{task}").parse().unwrap()).is_some());
        for host in [
            "https://photo.016imcn.love.example.org",
            "https://user@photo.016imcn.love",
            "https://photo.016imcn.love:8443",
            "http://photo.016imcn.love",
        ] {
            assert!(task_id(&format!("{host}{task}").parse().unwrap()).is_none());
        }
        for route in [
            "/delivery",
            "/d/test",
            "/delivery/tasks/../login",
            "/delivery/tasks/test",
        ] {
            assert!(task_id(
                &format!("https://photo.016imcn.love{route}")
                    .parse()
                    .unwrap()
            )
            .is_none());
        }
    }
}
