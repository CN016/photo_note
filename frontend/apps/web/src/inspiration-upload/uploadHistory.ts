import { reactive } from 'vue'

/** 单条上传历史结果；只保存文件名、大小、状态、时间与错误文案键，不保存图片或文件内容。 */
export type InspirationUploadHistoryStatus = 'done' | 'failed'

export interface InspirationUploadHistoryRecord {
  id: string
  fileName: string
  fileSize: number
  status: InspirationUploadHistoryStatus
  finishedAt: number
  errorKey: string
  /** 失败原图是否仍保存在本机 IndexedDB，true 时可直接重新上传。 */
  fileStored?: boolean
}

export const inspirationUploadHistoryState = reactive<{ records: InspirationUploadHistoryRecord[] }>({ records: [] })

/** 本地历史按账号与空间分区，最近记录最多保留 30 天。 */
export const INSPIRATION_UPLOAD_HISTORY_STORAGE_PREFIX = 'photo-nini.inspiration-upload-history.v1.'
export const INSPIRATION_UPLOAD_HISTORY_RETENTION_DAYS = 30
const MAX_HISTORY_RECORDS = 1000
const RETENTION_MS = INSPIRATION_UPLOAD_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000

let activeStorageKey = ''

/** 存储键同时包含用户业务标识和空间编号，换账号或空间后不会读取到旧范围记录。 */
function historyStorageKey(userId: string, orgid: number): string {
  return `${INSPIRATION_UPLOAD_HISTORY_STORAGE_PREFIX}${encodeURIComponent(userId)}:${orgid}`
}

/** 浏览器隐私模式或存储异常时保持内存记录可用，不能影响上传流程。 */
function getStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage }
  catch { return null }
}

/** 只接受字段完整且长度受限的记录，避免损坏或外部写入的数据污染历史列表。 */
function isHistoryRecord(value: unknown): value is InspirationUploadHistoryRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && record.id.length > 0 && record.id.length <= 160
    && typeof record.fileName === 'string' && record.fileName.length > 0 && record.fileName.length <= 512
    && typeof record.fileSize === 'number' && Number.isFinite(record.fileSize) && record.fileSize >= 0
    && (record.status === 'done' || record.status === 'failed')
    && typeof record.finishedAt === 'number' && Number.isFinite(record.finishedAt) && record.finishedAt > 0
    && typeof record.errorKey === 'string' && record.errorKey.length <= 200
    && (record.fileStored === undefined || typeof record.fileStored === 'boolean')
}

/** 按时间倒序保留近 30 天、最多 1000 条；时间口径使用本机毫秒时间戳。 */
function pruneRecords(records: InspirationUploadHistoryRecord[], now = Date.now()): InspirationUploadHistoryRecord[] {
  const cutoff = now - RETENTION_MS
  return records.filter(record => record.finishedAt >= cutoff).sort((a, b) => b.finishedAt - a.finishedAt).slice(0, MAX_HISTORY_RECORDS)
}

function pruneState(now = Date.now()): void {
  const records = pruneRecords(inspirationUploadHistoryState.records, now)
  inspirationUploadHistoryState.records.splice(0, inspirationUploadHistoryState.records.length, ...records)
}

/** 写入当前账号/空间的历史；配额不足或存储被禁用时静默降级为内存记录。 */
function persistHistory(): void {
  const storage = getStorage()
  if (!storage || !activeStorageKey) return
  try {
    storage.setItem(activeStorageKey, JSON.stringify({ schema: 1, records: inspirationUploadHistoryState.records.slice(0, MAX_HISTORY_RECORDS) }))
  } catch { /* 历史持久化失败不影响上传任务本身 */ }
}

/** 离开账号或空间时清空内存历史，但保留本地分区数据供同一账号下次进入恢复。 */
export function resetInspirationUploadHistory(): void {
  inspirationUploadHistoryState.records.splice(0, inspirationUploadHistoryState.records.length)
  activeStorageKey = ''
}

/** 切换账号或空间后加载对应近 30 天历史，并顺手清理过期与超量记录。 */
export function loadInspirationUploadHistory(userId: string, orgid: number): void {
  if (!userId) {
    resetInspirationUploadHistory()
    return
  }
  activeStorageKey = historyStorageKey(userId, orgid)
  const storage = getStorage()
  let loaded: InspirationUploadHistoryRecord[] = []
  if (storage) {
    try {
      const raw = storage.getItem(activeStorageKey)
      if (raw) {
        const parsed = JSON.parse(raw) as { records?: unknown }
        if (Array.isArray(parsed.records)) loaded = parsed.records.filter(isHistoryRecord)
      }
    } catch { loaded = [] }
  }
  const records = pruneRecords(loaded)
  inspirationUploadHistoryState.records.splice(0, inspirationUploadHistoryState.records.length, ...records)
  persistHistory()
}

/** 记录一次终态结果；同一图片重试时按历史标识更新原记录并移到最前。 */
export function upsertInspirationUploadHistory(record: InspirationUploadHistoryRecord): void {
  const index = inspirationUploadHistoryState.records.findIndex(candidate => candidate.id === record.id)
  if (index >= 0) inspirationUploadHistoryState.records.splice(index, 1)
  inspirationUploadHistoryState.records.unshift({
    ...record,
    fileName: record.fileName.slice(0, 512),
    errorKey: record.status === 'failed' ? record.errorKey.slice(0, 200) : '',
  })
  pruneState()
  persistHistory()
}

/** 读取当前账号/空间的历史分区键，失败原图存储与历史恢复使用同一范围。 */
export function currentInspirationUploadHistoryOwner(): string {
  return activeStorageKey
}

/** 更新失败记录的原图保存状态，供抽屉即时切换“重新上传/重新选择照片”。 */
export function markInspirationUploadHistoryFileStored(recordId: string, stored: boolean): void {
  const record = inspirationUploadHistoryState.records.find(candidate => candidate.id === recordId)
  if (!record || record.fileStored === stored) return
  record.fileStored = stored
  persistHistory()
}

/** 从失败历史中移除单条记录，供直接重试开始后避免产生同名重复失败行。 */
export function removeInspirationUploadHistoryRecord(recordId: string): void {
  const index = inspirationUploadHistoryState.records.findIndex(record => record.id === recordId)
  if (index < 0) return
  inspirationUploadHistoryState.records.splice(index, 1)
  persistHistory()
}

/** 同名图片重新上传成功后移除旧的失败记录，返回被移除的记录 ID 供释放失败原图。 */
export function resolveFailedInspirationUploadHistory(fileName: string): string[] {
  let changed = false
  const removed: string[] = []
  for (let index = inspirationUploadHistoryState.records.length - 1; index >= 0; index -= 1) {
    const record = inspirationUploadHistoryState.records[index]!
    if (record.status !== 'failed' || record.fileName !== fileName) continue
    inspirationUploadHistoryState.records.splice(index, 1)
    removed.push(record.id)
    changed = true
  }
  if (changed) persistHistory()
  return removed
}
