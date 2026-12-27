//! 仅允许当前主窗口、当前任务、当前扫描会话操作原片。路径只能通过系统文件夹选择器授权。
use crate::{
    task_id,
    transfer::{self, Control, Outcome, Scan},
};

use std::sync::{
    atomic::{AtomicBool, Ordering::Relaxed},
    Arc, Mutex,
};
use tauri::{State, Webview};
use uuid::Uuid;

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default)]
pub struct Jobs(Mutex<Option<Arc<Job>>>);
struct Job {
    task: Uuid,
    id: Uuid,
    active: AtomicBool,
    control: Control,
    scan: Mutex<Option<Arc<Scan>>>,
}

/// 无论文件选择取消、复制失败或成功，独占状态都会释放，允许重试。
struct Running(Arc<Job>);
impl Drop for Running {
    fn drop(&mut self) {
        self.0.active.store(false, Relaxed);
    }
}
impl Jobs {
    fn current(&self, task: Uuid, id: &str) -> Result<Arc<Job>> {
        let id = Uuid::parse_str(id).map_err(|_| "expired")?;
        self.0
            .lock()
            .map_err(|_| "busy")?
            .as_ref()
            .filter(|job| job.task == task && job.id == id)
            .cloned()
            .ok_or("expired")
    }
    fn begin(&self, task: Uuid, id: &str) -> Result<Running> {
        let id = Uuid::parse_str(id).map_err(|_| "selection")?;
        let mut slot = self.0.lock().map_err(|_| "busy")?;
        if slot.as_ref().is_some_and(|v| v.active.load(Relaxed)) {
            return Err("busy");
        }
        let job = Arc::new(Job {
            task,
            id,
            active: AtomicBool::new(true),
            control: Control::default(),
            scan: Mutex::default(),
        });
        *slot = Some(job.clone());
        Ok(Running(job))
    }
    fn resume(&self, task: Uuid, id: &str) -> Result<Running> {
        let job = self.current(task, id)?;
        if job.active.swap(true, Relaxed) {
            return Err("busy");
        }
        job.control.cancelled.store(false, Relaxed);
        job.control.count.store(0, Relaxed);
        Ok(Running(job))
    }
    pub fn cancel_all(&self) {
        if let Ok(slot) = self.0.lock() {
            if let Some(job) = slot.as_ref() {
                job.control.cancelled.store(true, Relaxed);
            }
        }
    }
}

/// 顶层地址以 WebView2 实际位置为准，不信任调用者声明的任务 UUID 或来源。
fn owner(browser: &Webview) -> Result<Uuid> {
    if browser.label() != "main" {
        return Err("forbidden");
    }
    task_id(&browser.url().map_err(|_| "forbidden")?).ok_or("forbidden")
}

fn directory(browser: &Webview, job: &Job, title: &str) -> Result<std::path::PathBuf> {
    let selected = rfd::FileDialog::new()
        .set_title(title)
        .set_parent(&browser.window())
        .pick_folder()
        .ok_or("cancelled")?;
    if job.control.cancelled.load(Relaxed) || owner(browser)? != job.task {
        return Err("cancelled");
    }
    Ok(selected)
}

/// 扫描和拷贝均在线程池执行，Web 主线程可随时轮询进度或请求中止。
#[tauri::command]
pub async fn scan_originals(
    window: Webview,
    jobs: State<'_, Jobs>,
    id: String,
    names: Vec<String>,
    english: bool,
) -> Result<tauri::ipc::Response> {
    if names.is_empty()
        || names.len() > 10000
        || names
            .iter()
            .any(|s| s.is_empty() || s.len() > 1024 || s.contains(['/', '\\', ':', '\0']))
    {
        return Err("selection");
    }
    let guard = jobs.begin(owner(&window)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let job = &guard.0;
        let root = directory(
            &window,
            job,
            if english {
                "Select the original photo folder"
            } else {
                "选择 JPG 和 RAW 原片所在文件夹"
            },
        )?;
        let scan = Arc::new(transfer::scan(&root, &names, &job.control)?);
        if owner(&window)? != job.task || job.control.cancelled.load(Relaxed) {
            return Err("cancelled");
        }
        let json = serde_json::to_string(scan.as_ref()).map_err(|_| "selection")?;
        *job.scan.lock().map_err(|_| "busy")? = Some(scan);
        Ok(tauri::ipc::Response::new(json))
    })
    .await
    .map_err(|_| "folder")?
}

/// 每次复制（含重试）重新让用户选择输出位置，从不接受网页传入的目标路径。
#[tauri::command]
pub async fn copy_originals(
    window: Webview,
    jobs: State<'_, Jobs>,
    id: String,
    ids: Vec<usize>,
    english: bool,
) -> Result<Outcome> {
    let guard = jobs.resume(owner(&window)?, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let job = &guard.0;
        let scan = job
            .scan
            .lock()
            .map_err(|_| "busy")?
            .clone()
            .ok_or("expired")?;
        let target = directory(
            &window,
            job,
            if english {
                "Select destination · existing files will be skipped"
            } else {
                "选择复制目标文件夹，遇到同名文件将跳过"
            },
        )?;
        transfer::transfer(&scan, &target, &ids, &job.control)
    })
    .await
    .map_err(|_| "folder")?
}

#[tauri::command]
pub fn copy_progress(window: Webview, jobs: State<'_, Jobs>, id: String) -> Result<usize> {
    Ok(jobs
        .current(owner(&window)?, &id)?
        .control
        .count
        .load(Relaxed))
}

/// 关闭弹窗时释放会话；仅停止传输则保留扫描结果，用户可重试未完成项。
#[tauri::command]
pub fn stop_copy(window: Webview, jobs: State<'_, Jobs>, id: String, release: bool) -> Result<()> {
    let job = jobs.current(owner(&window)?, &id)?;
    job.control.cancelled.store(true, Relaxed);
    if release {
        *job.scan.lock().map_err(|_| "busy")? = None;
    }
    Ok(())
}
