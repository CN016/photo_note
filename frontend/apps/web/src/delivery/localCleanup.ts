import type { DeliveryPhoto } from '../api/delivery'

/** 常见相机 RAW 扩展名；只在同一目录、同一主名下随原片删除，不猜测跨目录文件。 */
export const RAW_EXTENSIONS = new Set(['3fr','arw','cr2','cr3','dng','erf','iiq','mef','mos','nef','orf','pef','raf','raw','rwl','sr2','srf','srw','x3f'])

/** 浏览器目录句柄的最小类型，避免为 File System Access API 引入额外依赖。 */
export interface LocalFileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
}
export interface LocalDirectoryHandle {
  kind: 'directory'
  name: string
  values(): AsyncIterableIterator<LocalFileHandle | LocalDirectoryHandle>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirectoryHandle>
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>
  queryPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission?(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
}

/** 扫描得到的本地文件；size 读取失败时按 0 处理，不影响按文件名匹配和删除。 */
export interface LocalFileEntry {
  name: string
  path: string
  size: number
  handle?: LocalFileHandle
}
export interface CleanupItem {
  photo: Pick<DeliveryPhoto, 'business_id' | 'filename' | 'group_name' | 'rating' | 'kind'>
  original?: LocalFileEntry
  raws: LocalFileEntry[]
  ambiguous: boolean
}
export interface CleanupPlan {
  items: CleanupItem[]
  matched: number
  ambiguous: number
  missing: number
  originalBytes: number
  rawBytes: number
}
export interface CleanupResult {
  originals: number
  raws: number
  failed: string[]
}
export interface CleanupOptions {
  deleteOriginals: boolean
  deleteRaw: boolean
}

const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase('en-US')
const stem = (value: string) => normalize(value.replace(/\.[^.]+$/, ''))
const extension = (value: string) => normalize(value.split('.').pop() || '')
const parent = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''

/** 只有桌面 Chromium 暴露目录读写删除能力；其他平台不显示本机删除入口。 */
export function supportsLocalCleanup() {
  return typeof window !== 'undefined' && typeof (window as typeof window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
}

/** 目录选择被取消时返回 null，其他错误交给界面显示；不缓存路径或句柄。 */
export async function pickLocalDirectory(): Promise<LocalDirectoryHandle | null> {
  const picker = (window as typeof window & { showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<LocalDirectoryHandle> }).showDirectoryPicker
  if (!picker) throw new Error('local_cleanup_unsupported')
  try {
    const handle = await picker({ mode: 'readwrite' })
    return handle
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return null
    throw error
  }
}

/** 逐层扫描目录，限制文件数和深度，避免误选根目录时无限遍历或长时间占用主线程。 */
export async function scanLocalDirectory(root: LocalDirectoryHandle, limit = 20000, maxDepth = 8) {
  const entries: LocalFileEntry[] = []
  let truncated = false
  async function walk(directory: LocalDirectoryHandle, prefix: string, depth: number) {
    if (depth > maxDepth) return
    for await (const handle of directory.values()) {
      if (entries.length >= limit) { truncated = true; return }
      const path = prefix ? `${prefix}/${handle.name}` : handle.name
      if (handle.kind === 'directory') {
        await walk(handle, path, depth + 1)
        continue
      }
      let size = 0
      try { size = (await handle.getFile()).size } catch { /* 读取属性失败时仍保留文件名用于匹配。 */ }
      entries.push({ name: handle.name, path, size, handle })
    }
  }
  await walk(root, '', 0)
  return { entries, truncated }
}

/** 规划一星照片的本地原片与同名 RAW；同名有歧义时不自动选择，交回界面提示。 */
export function planLocalCleanup(photos: CleanupItem['photo'][], entries: LocalFileEntry[], maxRating = 1): CleanupPlan {
  const byName = new Map<string, LocalFileEntry[]>()
  const byParent = new Map<string, LocalFileEntry[]>()
  for (const entry of entries) {
    const name = normalize(entry.name)
    const list = byName.get(name)
    if (list) list.push(entry); else byName.set(name, [entry])
    const dir = normalize(parent(entry.path))
    const siblings = byParent.get(dir)
    if (siblings) siblings.push(entry); else byParent.set(dir, [entry])
  }
  const claimed = new Set<string>()
  const items: CleanupItem[] = []
  for (const photo of photos) {
    if (photo.kind !== 'proof' || (Number(photo.rating) || 0) < 1 || (Number(photo.rating) || 0) > maxRating) continue
    const matches = byName.get(normalize(photo.filename)) || []
    const group = photo.group_name ? normalize(photo.group_name) : ''
    const preferred = group && matches.length > 1 ? matches.filter(entry => normalize(parent(entry.path)).endsWith(group)) : []
    const candidates = preferred.length ? preferred : matches
    const ambiguous = candidates.length > 1 || (candidates.length === 1 && claimed.has(candidates[0]!.path))
    if (ambiguous) {
      items.push({ photo, raws: [], ambiguous: true })
      continue
    }
    const original = candidates[0]
    if (!original) {
      items.push({ photo, raws: [], ambiguous: false })
      continue
    }
    claimed.add(original.path)
    const siblings = byParent.get(normalize(parent(original.path))) || []
    const raws = siblings.filter(entry => entry !== original && RAW_EXTENSIONS.has(extension(entry.name)) && stem(entry.name) === stem(original.name))
    items.push({ photo, original, raws, ambiguous: false })
  }
  let matched = 0, ambiguous = 0, missing = 0, originalBytes = 0, rawBytes = 0
  for (const item of items) {
    if (item.ambiguous) ambiguous++
    else if (!item.original) missing++
    else {
      matched++
      originalBytes += item.original.size
      rawBytes += item.raws.reduce((sum, entry) => sum + entry.size, 0)
    }
  }
  return { items, matched, ambiguous, missing, originalBytes, rawBytes }
}

/** 按路径删除文件；路径只来自本次扫描结果，不接受用户输入或服务器数据。 */
async function removeAtPath(root: LocalDirectoryHandle, path: string) {
  const parts = path.split('/')
  const name = parts.pop()
  if (!name) return
  let directory = root
  for (const part of parts) directory = await directory.getDirectoryHandle(part)
  await directory.removeEntry(name)
}

/** 删除计划内文件；已不存在的文件视为成功，其他失败逐项返回，不宣称全部完成。 */
export async function removeLocalFiles(root: LocalDirectoryHandle, plan: CleanupPlan, options: CleanupOptions): Promise<CleanupResult> {
  const targets = new Set<string>()
  if (options.deleteOriginals) {
    for (const item of plan.items) if (item.original) targets.add(item.original.path)
  }
  if (options.deleteRaw) {
    for (const item of plan.items) for (const entry of item.raws) targets.add(entry.path)
  }
  const result: CleanupResult = { originals: 0, raws: 0, failed: [] }
  for (const path of targets) {
    const isRaw = RAW_EXTENSIONS.has(extension(path))
    try {
      await removeAtPath(root, path)
      if (isRaw) result.raws++; else result.originals++
    } catch (error) {
      if (error instanceof Error && error.name === 'NotFoundError') {
        if (isRaw) result.raws++; else result.originals++
        continue
      }
      result.failed.push(path)
    }
  }
  return result
}
