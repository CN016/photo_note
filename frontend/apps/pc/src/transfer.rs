//! 原片扫描和复制仅处理用户选择目录内的照片。任何来自网页的字符串都不参与路径拼接。
use serde::Serialize;
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind, Read, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed},
};
use unicode_normalization::UnicodeNormalization;

type Result<T> = std::result::Result<T, &'static str>;

/// 只传候选相对路径、格式和体积，绝对路径与读写句柄留在宿主内存。
#[derive(Debug, Serialize)]
pub struct Candidate {
    pub name: String,
    pub raw: bool,
    pub bytes: u64,
    #[serde(skip)]
    path: PathBuf,
    #[serde(skip)]
    modified: u64,
}

#[derive(Debug, Serialize)]
pub struct Scan {
    #[serde(skip)]
    root: PathBuf,
    pub files: Vec<Candidate>,
    pub unreadable: usize,
}

#[derive(Default, Serialize, Debug)]
pub struct Outcome {
    pub copied: Vec<usize>,
    pub skipped: Vec<usize>,
    pub failed: Vec<usize>,
    pub cancelled: bool,
}

/// 每次选择目录拥有独立的取消标志与计数，避免用户重试时旧请求污染进度。
#[derive(Default)]
pub struct Control {
    pub cancelled: AtomicBool,
    pub count: AtomicUsize,
}

/// Windows 重解析点可能是符号链接、联接或云盘占位。拒绝穿透，确保相对目录始终位于授权树内。
const REPARSE: u32 = 0x400;
const OPEN_REPARSE: u32 = 0x00200000;
const BACKUP_SEMANTICS: u32 = 0x02000000;

fn safe_folder(path: &Path) -> Result<PathBuf> {
    let metadata = fs::symlink_metadata(path).map_err(|_| "folder")?;
    if !metadata.is_dir() || metadata.file_attributes() & REPARSE != 0 {
        return Err("folder");
    }
    fs::canonicalize(path).map_err(|_| "folder")
}

/// JPG 和 RAW 分别选择候选，同名的其他格式不复制，尤其不打开脚本、快捷方式等非照片文件。
fn is_raw(path: &Path) -> Option<bool> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => Some(false),
        "arw" | "cr2" | "cr3" | "crw" | "dng" | "nef" | "nrw" | "orf" | "pef" | "raf" | "raw"
        | "rw2" | "rwl" | "sr2" | "srf" | "srw" | "3fr" | "fff" | "iiq" | "mos" | "mrw" | "x3f" => {
            Some(true)
        }
        _ => None,
    }
}
fn stem(path: &Path) -> Option<String> {
    Some(
        path.file_stem()?
            .to_str()?
            .nfc()
            .collect::<String>()
            .to_lowercase(),
    )
}

/// 扫描一次目录，只保留与选片主名一致的候选，不上传图片或无关文件清单。
pub fn scan(root: &Path, names: &[String], control: &Control) -> Result<Scan> {
    let root = safe_folder(root)?;
    let wanted: HashSet<_> = names
        .iter()
        .filter_map(|name| stem(Path::new(name)))
        .collect();
    if wanted.is_empty() {
        return Err("selection");
    }
    let mut dirs = vec![root.clone()];
    let mut files = Vec::new();
    let mut unreadable = 0;
    while let Some(dir) = dirs.pop() {
        if control.cancelled.load(Relaxed) {
            return Err("cancelled");
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            if dir == root {
                return Err("folder");
            }
            unreadable += 1;
            continue;
        };
        for entry in entries {
            if control.cancelled.load(Relaxed) {
                return Err("cancelled");
            }
            let Ok(entry) = entry else {
                unreadable += 1;
                continue;
            };
            let Ok(meta) = entry.metadata() else {
                unreadable += 1;
                continue;
            };
            if meta.file_attributes() & REPARSE != 0 {
                unreadable += 1;
                continue;
            }
            let path = entry.path();
            if meta.is_dir() {
                dirs.push(path);
                continue;
            }
            control.count.fetch_add(1, Relaxed);
            let Some(raw) = is_raw(&path) else { continue };
            if !meta.is_file() || !stem(&path).is_some_and(|s| wanted.contains(&s)) {
                continue;
            }
            let relative = path.strip_prefix(&root).map_err(|_| "folder")?;
            let Some(name) = relative.to_str() else {
                unreadable += 1;
                continue;
            };
            if files.len() >= 100_000 {
                return Err("tooMany");
            }
            files.push(Candidate {
                name: name.replace('\\', "/"),
                path: relative.into(),
                raw,
                bytes: meta.len(),
                modified: meta.last_write_time(),
            });
        }
    }
    files.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    Ok(Scan {
        root,
        files,
        unreadable,
    })
}

/// 对每一级目录以不共享删除的句柄锁定，直到最终文件已落盘，阻止复制过程中父目录被替换为联接。
fn lock_tree(root: &Path, relative: &Path, create: bool) -> io::Result<Vec<File>> {
    let mut path = root.to_owned();
    let mut locks = Vec::new();
    let lock = |p: &Path| -> io::Result<File> {
        let f = OpenOptions::new()
            .access_mode(0x80)
            .share_mode(3)
            .custom_flags(BACKUP_SEMANTICS | OPEN_REPARSE)
            .open(p)?;
        let metadata = f.metadata()?;
        if !metadata.is_dir()
            || metadata.file_attributes() & REPARSE != 0
            || !fs::canonicalize(p)?.starts_with(root)
        {
            return Err(ErrorKind::PermissionDenied.into());
        }
        Ok(f)
    };
    locks.push(lock(&path)?);
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return Err(ErrorKind::InvalidInput.into());
        };
        path.push(name);
        if create {
            if let Err(error) = fs::create_dir(&path) {
                if error.kind() != ErrorKind::AlreadyExists {
                    return Err(error);
                }
            }
        }
        locks.push(lock(&path)?);
    }
    Ok(locks)
}

/// 分块读写并在同目录原子落盘。发生取消、介质拔出或空间不足时只清理由本次创建的临时文件。
fn copy_one(
    source: &Path,
    target: &Path,
    file: &Candidate,
    control: &Control,
    buffer: &mut [u8],
) -> io::Result<()> {
    if file
        .path
        .components()
        .any(|v| !matches!(v, Component::Normal(_)))
    {
        return Err(ErrorKind::InvalidInput.into());
    }
    let relative = file.path.parent().ok_or(ErrorKind::InvalidInput)?;
    let _source = lock_tree(source, relative, false)?;
    let mut input = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .custom_flags(OPEN_REPARSE)
        .open(source.join(&file.path))?;
    let meta = input.metadata()?;
    if !meta.is_file()
        || meta.file_attributes() & REPARSE != 0
        || meta.len() != file.bytes
        || meta.last_write_time() != file.modified
    {
        return Err(ErrorKind::InvalidData.into());
    }
    let _target = lock_tree(target, relative, true)?;
    let output = target.join(&file.path);
    if output.try_exists()? {
        return Err(ErrorKind::AlreadyExists.into());
    }
    let mut temp = tempfile::NamedTempFile::new_in(target.join(relative))?;
    loop {
        if control.cancelled.load(Relaxed) {
            return Err(ErrorKind::Interrupted.into());
        }
        let n = input.read(buffer)?;
        if n == 0 {
            break;
        }
        temp.write_all(&buffer[..n])?;
    }
    temp.as_file().sync_all()?;
    if control.cancelled.load(Relaxed) {
        return Err(ErrorKind::Interrupted.into());
    }
    temp.persist_noclobber(output).map_err(|e| e.error)?;
    Ok(())
}

/// 网页只能选择此次扫描的有限下标。去重并预验全部下标后才开始写，重试遇到重名一律跳过。
pub fn transfer(scan: &Scan, target: &Path, ids: &[usize], control: &Control) -> Result<Outcome> {
    let target = safe_folder(target)?;
    if target.starts_with(&scan.root) || scan.root.starts_with(&target) {
        return Err("overlap");
    }
    if ids.is_empty() || ids.len() > scan.files.len() || ids.iter().any(|i| *i >= scan.files.len())
    {
        return Err("selection");
    }
    let mut outcome = Outcome::default();
    let mut seen = HashSet::new();
    let mut buffer = vec![0; 1024 * 1024];
    for &i in ids {
        if !seen.insert(i) {
            continue;
        }
        if control.cancelled.load(Relaxed) {
            outcome.cancelled = true;
            break;
        }
        match copy_one(&scan.root, &target, &scan.files[i], control, &mut buffer) {
            Ok(()) => outcome.copied.push(i),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => outcome.skipped.push(i),
            Err(_) if control.cancelled.load(Relaxed) => {
                outcome.cancelled = true;
                break;
            }
            Err(_) => outcome.failed.push(i),
        }
        control.count.fetch_add(1, Relaxed);
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    #[test]
    fn pairs_nested_jpeg_raw_and_never_overwrites() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("input");
        let target = temp.path().join("output");
        fs::create_dir_all(root.join("场景")).unwrap();
        fs::create_dir_all(target.join("场景")).unwrap();
        for file in ["IMG.ARW", "img.jpeg", "other.dng", "IMG.exe"] {
            fs::write(root.join("场景").join(file), file).unwrap();
        }
        fs::write(target.join("场景/IMG.ARW"), "existing").unwrap();
        let state = Control::default();
        let preview = scan(&root, &["IMG.jpg".into()], &state).unwrap();
        assert_eq!(preview.files.len(), 2);
        assert_eq!(preview.files.iter().filter(|v| v.raw).count(), 1);
        let result = transfer(&preview, &target, &[0, 1], &state).unwrap();
        assert_eq!(result.copied.len(), 1);
        assert_eq!(result.skipped.len(), 1);
        assert_eq!(
            fs::read_to_string(target.join("场景/IMG.ARW")).unwrap(),
            "existing"
        );
        assert_eq!(
            fs::read_to_string(target.join("场景/img.jpeg")).unwrap(),
            "img.jpeg"
        );
        assert_eq!(
            fs::read_to_string(root.join("场景/IMG.ARW")).unwrap(),
            "IMG.ARW"
        );
    }
    #[test]
    fn refuses_unsafe_paths_stale_metadata_and_cancels() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("input");
        let target = temp.path().join("output");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(root.join("1.CR3"), [11; 64]).unwrap();
        let state = Control::default();
        let mut preview = scan(&root, &["1.JPG".into()], &state).unwrap();
        assert_eq!(
            transfer(&preview, &root, &[0], &state).unwrap_err(),
            "overlap"
        );
        assert_eq!(
            transfer(&preview, &target, &[0, 99], &state).unwrap_err(),
            "selection"
        );
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
        state.cancelled.store(true, Relaxed);
        assert!(transfer(&preview, &target, &[0], &state).unwrap().cancelled);
        assert_eq!(
            scan(&root, &["1.JPG".into()], &state).unwrap_err(),
            "cancelled"
        );
        state.cancelled.store(false, Relaxed);
        fs::write(root.join("1.CR3"), [22; 8]).unwrap();
        assert_eq!(
            transfer(&preview, &target, &[0], &state).unwrap().failed,
            vec![0]
        );
        preview.files[0].path = PathBuf::from("../input/1.CR3");
        assert_eq!(
            transfer(&preview, &target, &[0], &state).unwrap().failed,
            vec![0]
        );
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
    }
    #[test]
    fn local_copy_supports_over_web_zip_limit() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("input");
        let target = temp.path().join("output");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&target).unwrap();
        let length = 257 * 1024 * 1024;
        File::create(root.join("BIG.nef"))
            .unwrap()
            .set_len(length)
            .unwrap();
        let state = Control::default();
        let preview = scan(&root, &["BIG.JPG".into()], &state).unwrap();
        assert_eq!(
            transfer(&preview, &target, &[0], &state).unwrap().copied,
            vec![0]
        );
        assert_eq!(fs::metadata(target.join("BIG.nef")).unwrap().len(), length);
    }
}
