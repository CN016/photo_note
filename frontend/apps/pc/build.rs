// 构建时生成应用级命令权限，远程页面默认无权调用任何原生命令。
fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "set_appearance",
        "window_action",
        "scan_originals",
        "copy_originals",
        "copy_progress",
        "stop_copy",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).unwrap();
}
