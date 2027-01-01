import { currentInspirationUploadHistoryOwner } from './uploadHistory'

/**
 * 上传失败时保存原文件，供历史记录直接重新上传。
 *
 * 数据库独立于历史 localStorage，按当前账号/空间分区键和上传记录 ID 保存；
 * 原文件不会进入历史列表，也不会在成功或主动删除后继续保留。
 */
interface FailedUploadRecord {
  id: string
  owner: string
  recordId: string
  file: Blob
  name: string
  type: string
  lastModified: number
  savedAt: number
}

const DATABASE_NAME = 'photo-nini-inspiration-failed-uploads'
const DATABASE_VERSION = 1
const STORE_NAME = 'failed-files'
const SAVED_AT_INDEX = 'savedAt'
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const MAX_FAILED_FILE_BYTES = 64 * 1024 * 1024

let databasePromise: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> | null {
  if (typeof indexedDB === 'undefined') return null
  if (!databasePromise) {
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' })
          store.createIndex(SAVED_AT_INDEX, 'savedAt')
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('failed_upload_store_blocked'))
    }).catch(error => {
      databasePromise = undefined
      throw error
    })
  }
  return databasePromise
}

/** 记录键同时包含历史分区和记录 ID，避免切换账号后同一随机 ID 命中旧文件。 */
function recordKey(owner: string, recordId: string): string {
  return `${owner}\u0001${recordId}`
}

function completeTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error('failed_upload_store_aborted'))
  })
}

function pruneExpired(database: IDBDatabase, now: number): void {
  if (typeof IDBKeyRange === 'undefined') return
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    const request = transaction.objectStore(STORE_NAME).index(SAVED_AT_INDEX).openCursor(IDBKeyRange.upperBound(now - RETENTION_MS))
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      cursor.delete()
      cursor.continue()
    }
  } catch { /* 过期清理失败不影响本次失败文件保存 */ }
}

/** 保存失败原图；超限、无 IndexedDB 或非登录分区时返回 false，界面退回重新选择。 */
export async function persistFailedUploadFile(recordId: string, file: File): Promise<boolean> {
  const owner = currentInspirationUploadHistoryOwner()
  if (!recordId || !owner || file.size > MAX_FAILED_FILE_BYTES) return false
  try {
    const database = openDatabase()
    if (!database) return false
    const db = await database
    const now = Date.now()
    const record: FailedUploadRecord = {
      id: recordKey(owner, recordId), owner, recordId,
      file, name: file.name, type: file.type, lastModified: file.lastModified, savedAt: now,
    }
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(record)
    await completeTransaction(transaction)
    pruneExpired(db, now)
    return true
  } catch {
    return false
  }
}

/** 读取当前账号/空间下某条失败记录的原图；记录不存在或数据库不可用时返回 null。 */
export async function loadFailedUploadFile(recordId: string): Promise<File | null> {
  const owner = currentInspirationUploadHistoryOwner()
  if (!recordId || !owner) return null
  try {
    const database = openDatabase()
    if (!database) return null
    const db = await database
    const record = await new Promise<FailedUploadRecord | undefined>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(recordKey(owner, recordId))
      request.onsuccess = () => resolve(request.result as FailedUploadRecord | undefined)
      request.onerror = () => reject(request.error)
    })
    if (!record || record.owner !== owner) return null
    if (record.file instanceof File) return record.file
    return new File([record.file], record.name || 'image', { type: record.type || '', lastModified: record.lastModified || Date.now() })
  } catch {
    return null
  }
}

/** 成功上传、开始重试或主动移除失败记录时释放原图，避免长期占用存储配额。 */
export async function deleteFailedUploadFiles(recordIds: string[]): Promise<void> {
  const owner = currentInspirationUploadHistoryOwner()
  if (!owner || !recordIds.length) return
  try {
    const database = openDatabase()
    if (!database) return
    const db = await database
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    for (const recordId of recordIds) store.delete(recordKey(owner, recordId))
    await completeTransaction(transaction)
  } catch { /* 清理失败不阻塞上传结果与历史更新 */ }
}
