import type { GallerySearchState } from '../gallerySearch'

/** 浏览详情时附带保存的父页面上下文；拍摄策划用它恢复正在替换的参考图行。 */
export interface InspirationPickerContext {
  replacingIndex?: number | null
}

/** 选择器的可恢复状态：筛选、页码、本次已添加计数与内容滚动位置。 */
export interface InspirationPickerRestore {
  search: GallerySearchState
  page: number
  addedIds: string[]
  scrollTop: number
  context?: InspirationPickerContext
  /** 每次离开选择器生成的消费令牌；防止路由框架重新写回旧历史状态时重复恢复。 */
  token?: string
}

/** 写入当前历史条目的键；只有该条目的上一页（策划/拍摄策划）在返回时读取并消费。 */
export const INSPIRATION_PICKER_RESTORE_KEY = 'inspirationPickerRestore'
const CONSUMED_TOKENS_KEY = 'photo-nini.inspiration-picker-consumed'
const memoryConsumedTokens = new Set<string>()

type HistoryLike = Pick<History, 'state' | 'replaceState'>

function browserHistory(): HistoryLike | undefined {
  return typeof window === 'undefined' ? undefined : window.history
}

function sessionStore(): Storage | undefined {
  return typeof sessionStorage === 'undefined' ? undefined : sessionStorage
}

/** 已消费令牌在内存与 sessionStorage 中各记一份：当前页面会话立即生效，刷新后仍不会重复弹出选择器。 */
function consumedTokens(): Set<string> {
  const tokens = new Set(memoryConsumedTokens)
  try {
    const raw = sessionStore()?.getItem(CONSUMED_TOKENS_KEY)
    if (raw) for (const token of JSON.parse(raw) as unknown[]) if (typeof token === 'string') tokens.add(token)
  } catch { /* 存储不可用时退回内存集合 */ }
  return tokens
}
function markTokenConsumed(token: string): void {
  memoryConsumedTokens.add(token)
  try {
    const store = sessionStore()
    if (!store) return
    store.setItem(CONSUMED_TOKENS_KEY, JSON.stringify([...consumedTokens(), token].slice(-200)))
  } catch { /* 存储不可用时由内存集合保证当前页面会话不重复恢复 */ }
}

/** 只接受由选择器写出的完整快照，避免旧版本或外部写入的异常状态影响恢复。 */
function isRestore(value: unknown): value is InspirationPickerRestore {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<InspirationPickerRestore>
  const search = candidate.search as Partial<GallerySearchState> | undefined
  return Boolean(search && typeof search === 'object'
    && typeof search.query === 'string'
    && Array.isArray(search.tagIds)
    && typeof candidate.page === 'number' && Number.isFinite(candidate.page) && candidate.page >= 1
    && Array.isArray(candidate.addedIds) && candidate.addedIds.every(id => typeof id === 'string')
    && typeof candidate.scrollTop === 'number' && Number.isFinite(candidate.scrollTop)
    && (candidate.token === undefined || typeof candidate.token === 'string'))
}

/**
 * 在离开选择器前把状态写到当前历史条目。
 * 目标页面在返回/前进回到这个条目时读取它，从而恢复“上一页”的选择器界面，
 * 而不是只回到没有选择器的策划。没有历史状态（如直接被打开）时不写。
 */
export function saveInspirationPickerRestore(restore: InspirationPickerRestore, history: HistoryLike | undefined = browserHistory()): void {
  const state = history?.state
  if (!state || typeof state !== 'object') return
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  history?.replaceState({ ...(state as Record<string, unknown>), [INSPIRATION_PICKER_RESTORE_KEY]: { ...restore, token } }, '')
}

/**
 * 读取并消费当前历史条目上的选择器快照；返回 null 表示不是从选择器进入的详情返回。
 * 读取后立即从历史状态移除，避免普通刷新或再次往返时重复弹出选择器。
 */
export function takeInspirationPickerRestore(history: HistoryLike | undefined = browserHistory()): InspirationPickerRestore | null {
  const state = history?.state
  if (!state || typeof state !== 'object') return null
  const raw = (state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]
  if (!isRestore(raw)) return null
  const clean = { ...(state as Record<string, unknown>) }
  delete clean[INSPIRATION_PICKER_RESTORE_KEY]
  history?.replaceState(clean, '')
  // 同一个令牌只允许恢复一次；路由框架若把旧历史状态重新写回，也只会被当作已消费。
  if (raw.token) {
    if (consumedTokens().has(raw.token)) return null
    markTokenConsumed(raw.token)
  }
  const { token: _consumedToken, ...restore } = raw
  return { ...restore, search: { ...restore.search, tagIds: [...restore.search.tagIds] }, addedIds: [...restore.addedIds] }
}

/**
 * 返回导航时浏览器/路由的历史状态可能在页面挂载后的下一个任务才完整；
 * 因此在挂载后延迟读取并短暂重试，找到快照后回调一次并停止。普通进入页面时不会触发回调。
 */
export function restoreInspirationPickerAfterMount(onRestore: (restore: InspirationPickerRestore) => void, attempts = 6, delay = 30): void {
  let remaining = attempts
  const attempt = (): void => {
    const restore = takeInspirationPickerRestore()
    if (restore) { onRestore(restore); return }
    if (remaining > 0) {
      remaining -= 1
      window.setTimeout(attempt, delay)
    }
  }
  window.setTimeout(attempt, 0)
}
