import { ApiError, type ApiEnvelope, type ApiErrorEnvelope, type AuthResponse, type ConsoleConfigRecord, type ConsoleFeedbackRecord, type ConsoleInspirationRecord, type ConsoleUserRecord, type InspirationImageMetadata, type InspirationRecord, type InspirationStatistics, type LedgerFields, type LedgerImportItem, type LedgerImportResult, type LedgerRecord, type NoticeConfig, type NoticeConfigList, type NoticeDelivery, type NotificationPage, type PageResult, type PlanFields, type PlanRecord, type ProjectRecord, type ProjectSaveInput, type ProjectSummary, type PublicShootPlanQuestionnaire, type ScheduleBooking, type ScheduleBookingReceipt, type ScheduleFields, type ScheduleOccurrence, type SchedulePublicSlot, type ScheduleShare, type ShootPlanMatchInput, type ShootPlanQuestionnaire, type ShootPlanRecord, type ShootPlanReference, type ShootPlanSaveInput, type ShootPlanShare, type TagRecord, type TokenPair, type UserProfile } from './types'
import { API_REQUEST_ORIGIN } from './config'
import { deliveryCodeHeaders } from './deliveryAccess'
import type { DeliveryTask, DeliveryDetail, DeliverySettings, DeliveryCommand, DeliverySelection, DeliveryPreloadInput } from './delivery'
import { nativeShell, supportsNotificationMonitor } from '../../../../packages/platform-adapters'
import type { InspirationProjectSummary, Environment, Organization, OrganizationMember, PortfolioRecord, PortfolioPhoto, PortfolioInput } from './types'
import type { InspirationLibraryFilters, InspirationGoalStatus, InspirationFacet } from './types'
import type { ProjectStatus, ProjectStatusCounts, ProjectShotStatus, ProjectShotStatusCounts, ProjectShotState, ProjectReview, ProjectScheduleLink } from './types'
import { isTransientRequestError } from './types'
import { withImageNetwork } from './imageNetwork'

/** V1 业务路由统一加版本前缀；环境变量只提供服务主机。 */
const API_BASE = `${API_REQUEST_ORIGIN}/api/v1`
const REFRESH_KEY = 'photo-nini.refresh-token'
const LOCK_KEY = 'photo-nini.refresh-lock'
const SESSION_KEY = 'photo-nini.session'
export const SPACE_SWITCH_KEY = 'photo-nini.space-switch'
const refreshChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('photo-nini-auth') : null
let accessToken: string | null = null
let refreshFlight: Promise<string | null> | null = null
let authLossHandler: (() => void) | null = null
let requestsPaused = false
let pendingRequests = 0

/** 同一浏览器会话的组织与代次跟随凭证一起原子保存，迟到请求不能跨代次重试。 */
export type SessionInfo = Pick<TokenPair, 'orgid' | 'session_id' | 'session_version'>
export function getSessionInfo(): SessionInfo | null {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as SessionInfo | null } catch { return null }
}
function sessionStamp(): string { const info = getSessionInfo(); return info ? `${info.session_id}:${info.orgid}:${info.session_version}` : '' }
export function pauseSpaceRequests(paused: boolean): void { requestsPaused = paused }
export async function drainSpaceRequests(deadline = Date.now() + 30000): Promise<void> {
  while (pendingRequests > 0) {
    if (Date.now() >= deadline) throw new ApiError('space_switch_timeout', 'space_switch_timeout', 409)
    await new Promise(resolve => window.setTimeout(resolve, 25))
  }
}
function assertSession(expected: string, auth: boolean): void {
  if (auth && expected && expected !== sessionStamp()) throw new ApiError('space_changed', 'space_changed', 409)
}

/** Access Token 只驻留在当前页面内存；Refresh Token 才写入本地持久存储。 */
export function setAccessToken(token: string | null): void { accessToken = token }
export function getRefreshToken(): string | null {
  try { return (JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as { refresh_token?: string } | null)?.refresh_token || localStorage.getItem(REFRESH_KEY) } catch { return null }
}
export function setAuthLossHandler(handler: (() => void) | null): void { authLossHandler = handler }

refreshChannel?.addEventListener('message', (event: MessageEvent<{ type?: string; accessToken?: string; stamp?: string }>) => {
  if (event.data?.type === 'rotated' && event.data.stamp === sessionStamp() && typeof event.data.accessToken === 'string') {
    accessToken = event.data.accessToken
    window.dispatchEvent(new Event('photo-nini-session-updated'))
  }
  if (event.data?.type === 'logged-out') { accessToken = null; localStorage.removeItem(REFRESH_KEY) }
})

window.addEventListener('storage', event => {
  if ((event.key === REFRESH_KEY || event.key === SESSION_KEY) && event.newValue === null) {
    accessToken = null
    authLossHandler?.()
  }
  if (event.key === SESSION_KEY && event.newValue) window.dispatchEvent(new Event('photo-nini-session-updated'))
})

/** 将后端错误码转换为可由页面翻译资源处理的 ApiError。 */
async function parseFailure(response: Response): Promise<ApiError> {
  let body: ApiErrorEnvelope | undefined
  try { body = await response.json() as ApiErrorEnvelope } catch { /* 非 JSON 错误仍以 HTTP 状态表达。 */ }
  return new ApiError(body?.error?.code ?? `http_${response.status}`, body?.error?.message ?? response.statusText, response.status, body?.error?.details)
}

/** 瞬时失败重试间隔；仅用于可安全重放的 GET/HEAD 与公开 GET，有副作用的请求不能自动重放。 */
const TRANSIENT_RETRY_DELAYS = [350, 900, 1800]
function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError'
}
/** 等待下一次重试；不占用在途请求计数，空间切换可在等待期间完成并阻止旧请求重试。 */
async function waitRetryDelay(attempt: number): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, TRANSIENT_RETRY_DELAYS[attempt]))
}
async function waitBeforeRetry(attempt: number, expected: string, auth: boolean): Promise<void> {
  await waitRetryDelay(attempt)
  assertSession(expected, auth)
}

/** 网络错误保留 Refresh Token，只有服务端明确返回未授权才会清除会话。 */
async function exchangeRefreshToken(refreshToken: string): Promise<Response> {
  try {
    // 恢复历史HTTP路径：通知能力、桥接状态和通知刷新均不参与Web登录恢复。
    return await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refreshToken }),
    })
  } catch { throw new ApiError('network', 'network', 0) }
}

/** 通过 Web Locks 串行刷新；不支持该 API 的浏览器使用短租约并在失败时等待另一标签页轮换完成。 */
export async function withRefreshLock<T>(action: () => Promise<T>): Promise<T> {
  if ('locks' in navigator && navigator.locks) {
    // 被关闭页面留下的锁或其他标签页长请求不能无限阻塞首屏；只限制排队，不中断已开始的令牌轮换。
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    try { return await navigator.locks.request('photo-nini-auth-mutation', { mode: 'exclusive', signal: controller.signal }, () => { clearTimeout(timer); return action() }) }
    finally { clearTimeout(timer) }
  }
  const owner = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    const current = localStorage.getItem(LOCK_KEY)
    if (!current || Number(current.split(':')[1]) < Date.now()) {
      localStorage.setItem(LOCK_KEY, `${owner}:${Date.now() + 5000}`)
      if (localStorage.getItem(LOCK_KEY)?.startsWith(`${owner}:`)) {
        try { return await action() } finally { if (localStorage.getItem(LOCK_KEY)?.startsWith(`${owner}:`)) localStorage.removeItem(LOCK_KEY) }
      }
    }
    await new Promise(resolve => window.setTimeout(resolve, 100))
  }
  throw new Error('refresh_lock_timeout')
}

/** Refresh Token 单次消费；失败的并发标签页等待已获胜页面持久化的新 token。 */
async function rotateRefreshToken(): Promise<string | null> {
  if (refreshFlight) return refreshFlight
  refreshFlight = withRefreshLock(async () => {
    let token = getRefreshToken()
    if (!token) return null
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await exchangeRefreshToken(token)
      if (response.ok) {
        const envelope = await response.json() as ApiEnvelope<{ tokens: TokenPair }>
        acceptTokenPair(envelope.data.tokens)
        return accessToken
      }
      if (response.status !== 401) throw await parseFailure(response)
      let replacement = getRefreshToken()
      if (replacement === token && !navigator.locks) replacement = await waitForRefreshReplacement(token)
      if (!replacement || replacement === token) break
      token = replacement
    }
    clearTokens()
    authLossHandler?.()
    return null
  }).finally(() => { refreshFlight = null })
  return refreshFlight
}

/** 不支持 Web Locks 的旧浏览器等待竞争标签页将新 Refresh Token 写入本机。 */
async function waitForRefreshReplacement(previousToken: string): Promise<string | null> {
  const deadline = Date.now() + 1600
  while (Date.now() < deadline) {
    await new Promise(resolve => window.setTimeout(resolve, 100))
    const current = getRefreshToken()
    if (current && current !== previousToken) return current
  }
  return getRefreshToken()
}

/**
 * 统一处理 JSON 封套、Bearer 鉴权、过期 Access Token 的单次刷新重试，
 * 以及 GET/HEAD 在网络中断、限流和服务端瞬时故障后的有界自动重试。
 * 空间切换、鉴权失败、资源不存在与参数错误不会自动重放。
 */
async function request<T>(path: string, init: RequestInit = {}, auth = true, retry = true, apiBase = API_BASE, expected = sessionStamp()): Promise<T> {
  const method = (init.method || 'GET').toUpperCase()
  const canRetry = method === 'GET' || method === 'HEAD'
  for (let attempt = 0; ; attempt += 1) {
    assertSession(expected, auth)
    if (auth && requestsPaused) throw new ApiError('space_switch_pending', 'space_switch_pending', 409)
    const headers = new Headers(init.headers)
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    if (auth && accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    let response: Response
    pendingRequests += 1
    try { response = await fetch(`${apiBase}${path}`, { ...init, headers }) }
    catch (error) {
      if (canRetry && !isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, auth)
        continue
      }
      throw new ApiError('network', 'network', 0)
    }
    finally { pendingRequests -= 1 }
    assertSession(expected, auth)
    if (response.status === 401 && auth && retry) {
      const nextToken = await rotateRefreshToken()
      assertSession(expected, auth)
      if (nextToken) return request<T>(path, init, auth, false, apiBase, expected)
      throw new ApiError('unauthorized', 'unauthorized', 401)
    }
    if (!response.ok) {
      const failure = await parseFailure(response)
      if (auth && failure.code === 'environment_unavailable') { clearTokens(); authLossHandler?.() }
      if (canRetry && isTransientRequestError(failure) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, auth)
        continue
      }
      throw failure
    }
    if (response.status === 204) return undefined as T
    try {
      const envelope = await response.json() as ApiEnvelope<T>
      assertSession(expected, auth)
      return envelope.data
    } catch (error) {
      if (error instanceof ApiError || error instanceof SyntaxError) throw error
      if (canRetry && !isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, auth)
        continue
      }
      throw new ApiError('network', 'network', 0)
    }
  }
}

/** 带实际字节进度的文件上传，沿用会话代次、空间切换与令牌单次刷新规则。 */
async function uploadWithProgress(file: Blob, filename: string, progress: (loaded: number, total: number) => void, retry = true, expected = sessionStamp()): Promise<{ storekey: string }> {
  assertSession(expected, true)
  if (requestsPaused) throw new ApiError('space_switch_pending', 'space_switch_pending', 409)
  const body = new FormData()
  body.append('file', file, filename)
  pendingRequests += 1
  let result: { status: number; text: string }
  try {
    result = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${API_BASE}/files`)
      if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`)
      xhr.upload.onprogress = event => { if (event.lengthComputable) progress(event.loaded, event.total) }
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText })
      xhr.onerror = xhr.onabort = () => reject(new ApiError('network', 'network', 0))
      xhr.send(body)
    })
  } finally { pendingRequests -= 1 }
  assertSession(expected, true)
  if (result.status === 401 && retry) {
    const token = await rotateRefreshToken()
    assertSession(expected, true)
    if (token) return uploadWithProgress(file, filename, progress, false, expected)
    throw new ApiError('unauthorized', 'unauthorized', 401)
  }
  let envelope: ApiEnvelope<{ storekey: string }> & ApiErrorEnvelope
  try { envelope = JSON.parse(result.text) } catch { throw new ApiError('invalid_response', 'invalid_response', result.status) }
  if (result.status < 200 || result.status >= 300) {
    const code = envelope.error?.code ?? `http_${result.status}`
    if (code === 'environment_unavailable') { clearTokens(); authLossHandler?.() }
    throw new ApiError(code, envelope.error?.message ?? code, result.status, envelope.error?.details)
  }
  assertSession(expected, true)
  if (!envelope.data?.storekey) throw new ApiError('invalid_response', 'invalid_response', result.status)
  return envelope.data
}

/**
 * 二进制文件流保持 Blob 类型、沿用统一的令牌恢复流程，并允许头像读取指定 HTTP 缓存策略。
 * 网络中断、连接被本机代理重置或响应体读取失败时整段 GET 自动重试；空间切换后不再重放旧请求。
 */
async function requestBlob(path: string, retry = true, cache: RequestCache = 'default', expected = sessionStamp()): Promise<Blob> {
  for (let attempt = 0; ; attempt += 1) {
    assertSession(expected, true)
    if (requestsPaused) throw new ApiError('space_switch_pending', 'space_switch_pending', 409)
    const headers = new Headers()
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    let response: Response
    pendingRequests += 1
    try { response = await fetch(`${API_BASE}${path}`, { headers, cache }) }
    catch (error) {
      if (!isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, true)
        continue
      }
      throw new ApiError('network', 'network', 0)
    }
    finally { pendingRequests -= 1 }
    assertSession(expected, true)
    if (response.status === 401 && retry) {
      if (await rotateRefreshToken()) { assertSession(expected, true); return requestBlob(path, false, cache, expected) }
      throw new ApiError('unauthorized', 'unauthorized', 401)
    }
    if (!response.ok) {
      const failure = await parseFailure(response)
      if (failure.code === 'environment_unavailable') { clearTokens(); authLossHandler?.() }
      if (isTransientRequestError(failure) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, true)
        continue
      }
      throw failure
    }
    try {
      const blob = await response.blob()
      assertSession(expected, true)
      return blob
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (!isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) {
        await waitBeforeRetry(attempt, expected, true)
        continue
      }
      throw new ApiError('network', 'network', 0)
    }
  }
}

/** 客户文件仍经过分享授权接口，错误返回沿用统一 API 错误，不把失败响应保存成照片；瞬时失败自动重试。 */
async function deliveryPublicBlob(path: string, code: string): Promise<Blob> {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response
    try {
      response = await fetch(`${API_BASE}${path}`, { headers: deliveryCodeHeaders(code), cache: 'no-store' })
    } catch (error) {
      if (!isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) { await waitRetryDelay(attempt); continue }
      throw new ApiError('network', 'network', 0)
    }
    if (!response.ok) {
      const failure = await parseFailure(response)
      if (isTransientRequestError(failure) && attempt < TRANSIENT_RETRY_DELAYS.length) { await waitRetryDelay(attempt); continue }
      throw failure
    }
    try {
      return await response.blob()
    } catch (error) {
      if (!isAbortError(error) && attempt < TRANSIENT_RETRY_DELAYS.length) { await waitRetryDelay(attempt); continue }
      throw new ApiError('network', 'network', 0)
    }
  }
}

/** 通知令牌签发是可失败的独立操作，403/401/超时都不得触发Web清凭据或刷新。 */
async function notificationSessionRequest(): Promise<{tokens:TokenPair}> {
  if (requestsPaused) throw new ApiError('space_switch_pending', 'space_switch_pending', 409)
  const expected = sessionStamp()
  // 不计入业务请求排空：通知超时不延迟空间切换；只校验迟到响应的原会话代次。
  const response = await fetch(`${API_BASE}/auth/notification-session`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken || ''}` }, signal: AbortSignal.timeout(10_000) })
  assertSession(expected, true)
  if (!response.ok) throw await parseFailure(response)
  const result = await response.json() as ApiEnvelope<{tokens:TokenPair}>
  assertSession(expected, true)
  return result.data
}

export const api = {
  /** 仅申请独立通知会话；失败不触发Web刷新或清除Web凭据，交给异步通知初始化重试。 */
  notificationSession() { return notificationSessionRequest() },
  /** 独立交付模块复用会话代次校验；客户访问码只放请求头，不写 URL 或持久化存储。 */
  /** 关联项目在服务端按会话和项目过滤，避免在最近 500 个交付中漏查。 */
  deliveryList: (projectID?: string) => request<{ items: DeliveryTask[] }>(projectID ? `/deliveries?project_id=${encodeURIComponent(projectID)}` : '/deliveries'),
  deliveryCreate: (input: DeliverySettings & { project_id?: string }) => request<DeliveryTask>('/deliveries', { method: 'POST', body: JSON.stringify(input) }),
  deliveryGet: (id: string) => request<DeliveryDetail>(`/deliveries/${encodeURIComponent(id)}`),
  deliveryAction: (id: string, input: DeliveryCommand) => request<{token: string}>(`/deliveries/${encodeURIComponent(id)}/actions`, {method:'POST',body:JSON.stringify(input)}),
  deliveryRate: (id: string, photo_ids: string[], rating: number) => request<{updated:number}>(`/deliveries/${encodeURIComponent(id)}/ratings`, {method:'POST',body:JSON.stringify({photo_ids,rating})}),
  deliveryPurge: (id: string, photo_ids: string[], max_rating = 1) => request<{deleted:number}>(`/deliveries/${encodeURIComponent(id)}/purges`, {method:'POST',body:JSON.stringify({photo_ids,max_rating})}),
  deliverySaveOwnerPreload: (id: string, input: DeliveryPreloadInput) => request<{version:number}>(`/deliveries/${encodeURIComponent(id)}/preloads`, {method:'PUT',body:JSON.stringify(input)}),
  deliveryUpload: (id: string, body: FormData, signal?: AbortSignal) => request<{business_id:string}>(`/deliveries/${encodeURIComponent(id)}/photos`,{method:'POST',body,signal}),
  deliveryFile: (id: string, photo: string, original = false, thumbnail = false) => withImageNetwork(() => requestBlob(`/deliveries/${encodeURIComponent(id)}/photos/${encodeURIComponent(photo)}/file?original=${original ? 1 : 0}&thumbnail=${thumbnail ? 1 : 0}`, true, 'no-store')),
  deliveryCreateExport: (id: string, kind: string, token = '', code = '', photo_ids: string[] = []) => request<import('./delivery').DeliveryExport>(token ? `/delivery-shares/${encodeURIComponent(token)}/exports` : `/deliveries/${encodeURIComponent(id)}/exports`,{method:'POST',headers:token?deliveryCodeHeaders(code):{},body:JSON.stringify({kind,photo_ids})},!token),
  deliveryExportStatus: (id: string, job: string, token = '', code = '') => request<import('./delivery').DeliveryExport>(token ? `/delivery-shares/${encodeURIComponent(token)}/exports/${job}` : `/deliveries/${encodeURIComponent(id)}/exports/${job}`,{headers:token?deliveryCodeHeaders(code):{}},!token),
  deliveryExportFile: (id: string, job: string, token = '', code = '') => token ? deliveryPublicBlob(`/delivery-shares/${encodeURIComponent(token)}/exports/${job}/file`,code) : requestBlob(`/deliveries/${encodeURIComponent(id)}/exports/${job}/file`,true,'no-store'),
  deliveryPublicGet: (token: string, code: string) => request<DeliveryDetail>(`/delivery-shares/${encodeURIComponent(token)}`, {headers:deliveryCodeHeaders(code)}, false),
  deliverySelect: (token: string, code: string, input: DeliverySelection) => request(`/delivery-shares/${encodeURIComponent(token)}/selection`, {method:'PUT',headers:deliveryCodeHeaders(code),body:JSON.stringify(input)}, false),
  deliverySavePublicPreload: (token: string, code: string, input: DeliveryPreloadInput) => request<{version:number}>(`/delivery-shares/${encodeURIComponent(token)}/preload`, {method:'PUT',headers:deliveryCodeHeaders(code),body:JSON.stringify(input)}, false),
  /** 两种验收动作来自客户分享会话，不附带摄影师的账号凭据。 */
  deliveryRequestRevisions: (token: string, code: string, batch: number, items: { photo_id: string; note: string }[]) =>
    request(`/delivery-shares/${encodeURIComponent(token)}/revisions`, {
      method: 'POST', headers: deliveryCodeHeaders(code), body: JSON.stringify({ batch, items }),
    }, false),
  deliveryReceive: (token: string, code: string, batch: number) =>
    request(`/delivery-shares/${encodeURIComponent(token)}/receive`, {
      method: 'POST', headers: deliveryCodeHeaders(code), body: JSON.stringify({ batch }),
    }, false),
  deliveryPublicFile: (token: string, code: string, photo: string, original = false, thumbnail = false) => withImageNetwork(() => deliveryPublicBlob(`/delivery-shares/${encodeURIComponent(token)}/photos/${encodeURIComponent(photo)}/file?original=${original?1:0}&thumbnail=${thumbnail?1:0}`, code)),
  /** 作品集接口与灵感图库独立；归属由会话确定。 */
  portfolios() { return request<{items: PortfolioRecord[]}>('/portfolios') },
  portfolio(id: string) { return request<PortfolioRecord>(`/portfolios/${encodeURIComponent(id)}`) },
  createPortfolio(input: PortfolioInput) { return request<PortfolioRecord>('/portfolios', {method:'POST',body:JSON.stringify({title:input.title,description:input.description,tag_ids:input.tag_ids})}) },
  savePortfolio(id: string, input: PortfolioInput) { return request<PortfolioRecord>(`/portfolios/${encodeURIComponent(id)}`, {method:'PATCH',body:JSON.stringify(input)}) },
  deletePortfolio(id: string) { return request(`/portfolios/${encodeURIComponent(id)}`, {method:'DELETE'}) },
  portfolioProjects(id: string) { return request<{items:string[]}>(`/portfolios/${encodeURIComponent(id)}/projects`) },
  portfolioPhotos(id: string) { return request<{items:PortfolioPhoto[]}>(`/portfolios/${encodeURIComponent(id)}/photos`) },
  uploadPortfolioPhoto(id: string, file: File) { const body = new FormData(); body.append('file',file); return request<PortfolioPhoto>(`/portfolios/${encodeURIComponent(id)}/photos`,{method:'POST',body}) },
  copyPortfolioPhoto(id: string, inspirationID: string) { return request<PortfolioPhoto>(`/portfolios/${encodeURIComponent(id)}/photos/copy`,{method:'POST',body:JSON.stringify({inspiration_id:inspirationID})}) },
  updatePortfolioPhoto(id: string, photo: PortfolioPhoto) { return request<PortfolioPhoto>(`/portfolios/${encodeURIComponent(id)}/photos/${encodeURIComponent(photo.business_id)}`,{method:'PATCH',body:JSON.stringify({title:photo.title,tag_ids:photo.tag_ids,sort_order:photo.sort_order})}) },
  deletePortfolioPhoto(id: string, photo: string) { return request(`/portfolios/${encodeURIComponent(id)}/photos/${encodeURIComponent(photo)}`,{method:'DELETE'}) },
  createPortfolioShare(id: string) { return request<{token:string}>(`/portfolios/${encodeURIComponent(id)}/share`,{method:'POST'}) },
  revokePortfolioShare(id: string) { return request(`/portfolios/${encodeURIComponent(id)}/share`,{method:'DELETE'}) },
  publicPortfolio(token: string) { return request<{portfolio:PortfolioRecord;photos:PortfolioPhoto[];tags:{business_id:string;content:string}[]}>(`/public-portfolios/${encodeURIComponent(token)}`,{},false) },
  portfolioPhotoURL(key: string) { return `${API_BASE}/public-portfolio-images/${encodeURIComponent(key)}` },
  /** 空间切换由跨标签页协调器调用，单次比较会话代次，禁止旧页面更换当前租户。 */
  environments() { return request<{ items: Environment[] }>('/environments') },
  switchEnvironment(orgid: number, expectedVersion: number, switchID: string) {
    return request<{ tokens: TokenPair }>('/auth/switch-environment', { method: 'POST', body: JSON.stringify({ refresh_token: getRefreshToken(), orgid, expected_session_version: expectedVersion, switch_id: switchID }) }, false)
  },
  organizations(page = 1, q = '') { return request<PageResult<Organization>>(`/atelier-7f3c9a2e/organizations?page=${page}&page_size=20&q=${encodeURIComponent(q)}`) },
  createOrganization(name: string, initialAdminID: string) { return request<Organization>('/atelier-7f3c9a2e/organizations', { method: 'POST', body: JSON.stringify({ name, initial_admin_user_id: initialAdminID }) }) },
  updateOrganization(orgid: number, patch: { name?: string; status?: 'active' | 'disabled' }) { return request<Organization>(`/atelier-7f3c9a2e/organizations/${orgid}`, { method: 'PATCH', body: JSON.stringify(patch) }) },
  currentOrganization() { return request<Organization>('/organization') },
  renameCurrentOrganization(name: string) { return request<Organization>('/organization', { method: 'PATCH', body: JSON.stringify({ name }) }) },
  organizationMembers(orgid?: number, page = 1) { return request<PageResult<OrganizationMember>>(`${orgid === undefined ? '/organization' : `/atelier-7f3c9a2e/organizations/${orgid}`}/members?page=${page}&page_size=20`) },
  addOrganizationMember(userID: string, role: 'admin' | 'member', orgid?: number) { return request<OrganizationMember>(`${orgid === undefined ? '/organization' : `/atelier-7f3c9a2e/organizations/${orgid}`}/members`, { method: 'POST', body: JSON.stringify({ user_id: userID, role }) }) },
  setOrganizationMemberRole(userID: string, role: 'admin' | 'member', orgid?: number) { return request<void>(`${orgid === undefined ? '/organization' : `/atelier-7f3c9a2e/organizations/${orgid}`}/members/${encodeURIComponent(userID)}`, { method: 'PATCH', body: JSON.stringify({ role }) }) },
  removeOrganizationMember(userID: string, orgid?: number) { return request<void>(`${orgid === undefined ? '/organization' : `/atelier-7f3c9a2e/organizations/${orgid}`}/members/${encodeURIComponent(userID)}`, { method: 'DELETE' }) },
  /** 登录后端当前手机号密码认证入口。 */
  login(phone: string, password: string) { return request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify({ phone, password }) }, false) },
  /** 注册必须上传头像；multipart 请求由服务端验证文件内容后创建账号。 */
  register(phone: string, password: string, nickname: string, avatar: Blob, filename: string) {
    const body = new FormData()
    body.append('phone', phone)
    body.append('password', password)
    body.append('nickname', nickname)
    body.append('avatar', avatar, filename)
    return request<AuthResponse>('/auth/register', { method: 'POST', body }, false, true, `${API_REQUEST_ORIGIN}/api/v2`)
  },
  /** 当前 refresh token 轮换结果仅含新 token pair。 */
  refresh() { return rotateRefreshToken() },
  /** 撤销当前服务端会话。 */
  logout() { return request<void>('/auth/logout', { method: 'POST' }) },
  /** 读取当前登录用户资料。 */
  currentUser(signal?: AbortSignal) { return request<UserProfile>('/users/me', { signal }) },
  /** 原子保存当前用户单张统计卡片的图表模式。 */
  updateStatisticsChartMode(dimension: string, mode: string) { return request<UserProfile>('/users/me/statistics-chart-mode', { method: 'PATCH', body: JSON.stringify({ dimension, mode }) }) },
  currentAvatar() { return requestBlob('/users/me/avatar', true, 'reload') },
  uploadAvatar(file: Blob, filename: string) { const body = new FormData(); body.append('file', file, filename); return request<{ storekey: string }>('/users/me/avatar', { method: 'POST', body }) },
  /** 每次打开计划表单时绕过缓存，读取管理员当前公开的 emoji 配置。 */
  publicConfigs(keys: string[]) {
    const params = new URLSearchParams({ keys: keys.join(',') })
    return request<{ items: Array<{ key: string; value: string }> }>(`/configs/public?${params.toString()}`, { cache: 'no-store' }, false)
  },
  /** 只提交资料中发生变化的字段。 */
  updateProfile(patch: { nickname?: string; avatar_key?: string }) { return request<UserProfile>('/users/me', { method: 'PATCH', body: JSON.stringify(patch) }) },
  /** 更新 Argon2id 凭据；服务端保留当前会话并撤销同一用户其他设备。 */
  changePassword(currentPassword: string, newPassword: string) {
    return request<void>('/users/me/password', { method: 'POST', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) })
  },
  /** 游客反馈无需登录；已有 bearer token 时由服务端关联提交用户。 */
  feedback(content: string, images: Blob[], filenames: string[]) {
    const body = new FormData()
    body.append('content', content)
    images.forEach((image, index) => body.append('images', image, filenames[index] || `feedback-${index + 1}.jpg`))
    return request<void>('/feedback', { method: 'POST', body }, Boolean(accessToken))
  },
  /** 使用服务端分页契约加载灵感图，并把文件名、标签和排序条件交给数据库组合筛选。 */
  inspirations(page: number, pageSize = 20, options: InspirationLibraryFilters & { q?: string; tagIds?: string[]; tagMatch?: 'any' | 'all'; sort?: 'created_desc' | 'created_asc' | 'updated_desc' | 'color_match' } = {}) {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (options.q?.trim()) params.set('q', options.q.trim())
    options.tagIds?.forEach(id => params.append('tag_ids', id))
    if (options.tagMatch) params.set('tag_match', options.tagMatch)
    if (options.sort) params.set('sort', options.sort)
    for (const key of ['date_from','date_to','project','people','people_mode','people_min','people_max','empty_shot','color','status','tag_source'] as const) { if (options[key] !== undefined && options[key] !== '') params.set(key, String(options[key])) }
    return request<PageResult<InspirationRecord>>(`/inspirations?${params.toString()}`)
  },
  /** 查询当前账号的拍摄参数分布；后台仅返回分类计数，不传输图片记录明细。 */
  inspirationStatistics() { return request<InspirationStatistics>('/inspirations/statistics') },
  /** 目标、活动、分类均由后端按当前空间与创建者查询；确认提醒采用原子领取。 */
  inspirationGoal() { return request<InspirationGoalStatus>('/inspirations/daily-goal') },
  saveInspirationGoal(goal: InspirationGoalStatus['goal']) { return request<InspirationGoalStatus>('/inspirations/daily-goal', { method:'PUT',body:JSON.stringify(goal) }) },
  inspirationActivity(year: number) { return request<InspirationGoalStatus>(`/inspirations/activity?year=${year}`) },
  inspirationBrowseSummary(from: string,to: string) { return request<Record<string,InspirationFacet[]>>(`/inspirations/browse-summary?${new URLSearchParams({date_from:from,date_to:to})}`) },
  acknowledgeInspirationReminder(day: string) { return request<{acknowledged:boolean}>('/inspirations/daily-goal/reminder/ack',{method:'POST',body:JSON.stringify({day})}) },
  retryInspirationProcessing(id: string) { return request<{queued:boolean}>(`/inspirations/${encodeURIComponent(id)}/processing/retry`,{method:'POST'}) },
  /** 在当前空间中创建可供作品集和灵感库共用的标签。 */
  createTag(content: string) { return request<TagRecord>('/tags', {method:'POST', body:JSON.stringify({content})}) },
  /** 按当前用户和可选名称搜索分页标签；page_size 最大为服务端允许的 100 条。 */
  tags(page = 1, pageSize = 20, query = '') {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (query.trim()) params.set('q', query.trim())
    return request<PageResult<TagRecord>>(`/tags?${params.toString()}`)
  },
  /** 读取单张灵感图文档。 */
  inspiration(id: string) { return request<InspirationRecord>(`/inspirations/${encodeURIComponent(id)}`) },
  /** 删除当前空间和创建者名下的灵感图；服务端会同步从当前用户的有效策划正文中移除引用。 */
  deleteInspiration(id: string) { return request<void>(`/inspirations/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 上传原始图片字节；文件名和类型由浏览器 FormData 提交。 */
  async upload(file: Blob, filename: string): Promise<{ storekey: string }> {
    const body = new FormData()
    body.append('file', file, filename)
    return request<{ storekey: string }>('/files', { method: 'POST', body })
  },
  uploadWithProgress,
  /** 带鉴权下载文件字节，不将 storekey 拼成公开 URL；可选 cache 用于显式绕过旧头像缓存。 */
  thumbnail(storekey: string): Promise<Blob> { return withImageNetwork(() => requestBlob(`/files/${encodeURIComponent(storekey)}/thumbnail`)) },
  async download(storekey: string, options: { cache?: RequestCache } = {}): Promise<Blob> {
    return withImageNetwork(() => requestBlob(`/files/${encodeURIComponent(storekey)}`, true, options.cache))
  },
  /** 获取管理用户列表；角色在后端逐请求校验。 */
  consoleUsers(page: number, pageSize = 20, q = '') {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (q.trim()) params.set('q', q.trim())
    return request<PageResult<ConsoleUserRecord>>(`/atelier-7f3c9a2e/users?${params.toString()}`)
  },
  /** 设置一个目标账号是否具有工作台权限。 */
  consoleSetUserRole(id: string, isAdmin: boolean) {
    return request<{ business_id: string; is_admin: boolean }>(`/atelier-7f3c9a2e/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ is_admin: isAdmin }) })
  },
  /** 获取配置元数据；秘密值只返回是否已配置。 */
  consoleConfigs() { return request<{ items: ConsoleConfigRecord[] }>('/atelier-7f3c9a2e/configs') },
  /** 新增一项私有或公开配置；秘密项不能公开。 */
  consoleCreateConfig(input: { key: string; value: string; description: string; is_public: boolean; is_secret: boolean }) {
    return request<ConsoleConfigRecord>('/atelier-7f3c9a2e/configs', { method: 'POST', body: JSON.stringify(input) })
  },
  /** 编辑描述、公开状态或配置值；秘密值为空时沿用旧值。 */
  consoleUpdateConfig(key: string, patch: { value?: string; clear_value?: boolean; description?: string; is_public?: boolean }) {
    return request<ConsoleConfigRecord>(`/atelier-7f3c9a2e/configs/${encodeURIComponent(key)}`, { method: 'PATCH', body: JSON.stringify(patch) })
  },
  /** 查询全站灵感图片摘要，结果不包含任何私有编辑文档。 */
  consoleInspirations(page: number, pageSize = 20, q = '', sort: 'created_desc' | 'created_asc' | 'updated_desc' = 'created_desc', orgid?: number, organizationOnly = false) {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize), sort })
    if (q.trim()) params.set('q', q.trim())
    if (orgid !== undefined) params.set('orgid', String(orgid))
    return request<PageResult<ConsoleInspirationRecord>>(`${organizationOnly ? '/organization' : '/atelier-7f3c9a2e'}/inspirations?${params.toString()}`)
  },
  managementInspiration(id: string, orgid?: number) { return request<InspirationRecord>(managementPath(id, orgid)) },
  managementSaveInspiration(id: string, patch: Record<string, unknown>, orgid?: number) { return request<InspirationRecord>(managementPath(id, orgid), { method: 'PATCH', body: JSON.stringify(patch) }) },
  managementDeleteInspiration(id: string, orgid?: number) { return request<void>(managementPath(id, orgid), { method: 'DELETE' }) },
  managementImage(id: string, key: string, orgid?: number) { const path = managementPath(id, orgid, '/file'); return withImageNetwork(() => requestBlob(`${path}${path.includes('?') ? '&' : '?'}storekey=${encodeURIComponent(key)}`)) },
  /** 按处理状态分页读取反馈。 */
  consoleFeedbacks(page: number, pageSize = 20, status: '' | 'new' | 'processed' = '') {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (status) params.set('status', status)
    return request<PageResult<ConsoleFeedbackRecord>>(`/atelier-7f3c9a2e/feedbacks?${params.toString()}`)
  },
  /** 标记反馈状态为新反馈或已处理。 */
  consoleUpdateFeedbackStatus(id: string, status: 'new' | 'processed') {
    return request<{ business_id: string; status: 'new' | 'processed' }>(`/atelier-7f3c9a2e/feedbacks/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) })
  },
  /** 以管理员 multipart 接口提交回复正文、保留的现有图片和新图片文件。 */
  consoleReplyFeedback(id: string, replyContent: string, keptImageKeys: string[], images: File[]) {
    const body = new FormData()
    body.append('reply_content', replyContent)
    body.append('kept_image_keys', JSON.stringify(keptImageKeys))
    images.forEach((image) => body.append('images', image, image.name))
    return request<{ business_id: string; reply_content: string; reply_image_keys: string[] }>(`/atelier-7f3c9a2e/feedbacks/${encodeURIComponent(id)}/reply`, { method: 'PATCH', body })
  },
  /** 按日历日期范围读取正式账目，并恢复当前用户未完成的账本草稿。 */
  ledgerRecords(from: string, to: string) { return request<{ items: LedgerRecord[] }>(`/ledger/records?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`) },
  /** 打开新增记录时立即在服务端建立可恢复草稿。 */
  createLedgerDraft(fields: LedgerFields) { return request<LedgerRecord>('/ledger/records', { method: 'POST', body: JSON.stringify(fields) }) },
  /** 保存整笔草稿快照并用修订号阻止迟到请求覆盖新输入。 */
  saveLedgerDraft(id: string, revision: number, fields: LedgerFields) {
    return request<LedgerRecord>(`/ledger/records/${encodeURIComponent(id)}/draft`, { method: 'PATCH', body: JSON.stringify({ revision, ...fields }) })
  },
  /** 将有效草稿应用为正式账目。 */
  completeLedgerRecord(id: string, revision: number) {
    return request<LedgerRecord>(`/ledger/records/${encodeURIComponent(id)}/complete`, { method: 'POST', body: JSON.stringify({ revision }) })
  },
  /** 删除当前用户指定的账目或尚未完成的草稿。 */
  deleteLedgerRecord(id: string) { return request<void>(`/ledger/records/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 原子合并已预览的有效导入条目。 */
  importLedgerRecords(records: LedgerImportItem[]) {
    return request<LedgerImportResult>('/ledger/import', { method: 'POST', body: JSON.stringify({ records }) })
  },
  /** 按页读取站内通知和相关 webhook 状态。 */
  notifications(page = 1, pageSize = 20, unreadOnly = false) {
    return request<NotificationPage>(`/notifications?page=${page}&page_size=${pageSize}&unread_only=${unreadOnly}`)
  },
  /** 读取消息中心导航角标。 */
  unreadNotificationCount() { return request<{ unread_count: number }>('/notifications/unread-count') },
  /** 把一条站内通知标为已读。 */
  markNotificationRead(id: string) { return request<{ read: boolean }>(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }) },
  /** 一次性标记所有站内通知已读。 */
  markAllNotificationsRead() { return request<{ updated: number }>('/notifications/read-all', { method: 'POST' }) },
  /** 查询 webhook 配置；服务端返回地址遮罩和当前数量上限。 */
  noticeConfigs() { return request<NoticeConfigList>('/notice-configs') },
  /** 新建用户自有 webhook；凭据只提交给服务端，不持久化到客户端存储。 */
  createNoticeConfig(input: { provider: NoticeConfig['provider']; name: string; webhook_url: string; signing_secret: string }) {
    return request<NoticeConfig>('/notice-configs', { method: 'POST', body: JSON.stringify(input) })
  },
  /** 修改配置时空 webhook_url 和 signing_secret 保留服务端已保存值。 */
  updateNoticeConfig(id: string, patch: { provider?: NoticeConfig['provider']; name?: string; webhook_url?: string; signing_secret?: string; clear_signing_secret?: boolean; enabled?: boolean }) {
    return request<NoticeConfig>(`/notice-configs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) })
  },
  /** 软删除当前用户的 webhook 配置。 */
  deleteNoticeConfig(id: string) { return request<void>(`/notice-configs/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 测试消息先入队，响应不等待机器人平台。 */
  testNoticeConfig(id: string) { return request<NoticeDelivery>(`/notice-configs/${encodeURIComponent(id)}/test`, { method: 'POST' }) },
  /** 轮询异步测试或通知投递结果。 */
  noticeDelivery(id: string) { return request<NoticeDelivery>(`/notice-deliveries/${encodeURIComponent(id)}`) },
  /** 将最终失败的本人投递任务重置为待发送。 */
  retryNoticeDelivery(id: string) { return request<NoticeDelivery>(`/notice-deliveries/${encodeURIComponent(id)}/retry`, { method: 'POST' }) },
  /** 读取当前用户的日历发生项，日期区间按中国标准时间解释。 */
  scheduleItems(from: string, to: string) { return request<{ items: ScheduleOccurrence[] }>(`/schedule/items?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`) },
  /** 创建工作事项或开放预约时段。 */
  createScheduleItem(fields: ScheduleFields) { return request<ScheduleOccurrence>('/schedule/items', { method: 'POST', body: JSON.stringify(fields) }) },
  /** 更新整个重复系列。 */
  updateScheduleItem(id: string, fields: ScheduleFields) { return request<ScheduleOccurrence>(`/schedule/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(fields) }) },
  /** 删除整个档期系列。 */
  deleteScheduleItem(id: string) { return request<void>(`/schedule/items/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 仅覆盖重复系列的一个日期。 */
  updateScheduleOccurrence(id: string, date: string, fields: ScheduleFields) { return request<{ updated: boolean }>(`/schedule/items/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(date)}`, { method: 'PATCH', body: JSON.stringify({ ...fields, recurrence: 'none', recurrence_end: '' }) }) },
  /** 仅取消重复系列的一个日期。 */
  cancelScheduleOccurrence(id: string, date: string) { return request<{ cancelled: boolean }>(`/schedule/items/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(date)}`, { method: 'DELETE' }) },
  /** 读取当前用户的预约申请队列。 */
  scheduleBookings(status = 'pending') { return request<{ items: ScheduleBooking[] }>(`/schedule/bookings?status=${encodeURIComponent(status)}`) },
  /** 确认或拒绝访客申请。 */
  decideScheduleBooking(id: string, decision: 'confirm' | 'reject') { return request<{ status: string }>(`/schedule/bookings/${encodeURIComponent(id)}/${decision}`, { method: 'POST' }) },
  /** 取消待确认或已确认申请，并释放一个预约名额。 */
  cancelScheduleBooking(id: string) { return request<{ status: string }>(`/schedule/bookings/${encodeURIComponent(id)}/cancel`, { method: 'POST' }) },
  /** 查询当前预约分享链接是否启用。 */
  scheduleShare() { return request<ScheduleShare>('/schedule/share') },
  /** 生成新随机分享地址并使旧链接失效。 */
  createScheduleShare() { return request<ScheduleShare>('/schedule/share', { method: 'POST' }) },
  /** 撤销公开预约分享链接。 */
  revokeScheduleShare() { return request<{ enabled: boolean }>('/schedule/share', { method: 'DELETE' }) },
  /** 游客读取分享用户的开放时段，接口不携带登录令牌。 */
  publicScheduleSlots(token: string, from: string, to: string) { return request<{ items: SchedulePublicSlot[] }>(`/book/${encodeURIComponent(token)}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {}, false) },
  /** 按用户隔离读取计划和当前提醒配置。 */
  plans() { return request<{ items: PlanRecord[] }>('/plans') },
  /** 读取一条本人计划供通知跳转或编辑页面使用。 */
  plan(id: string) { return request<PlanRecord>(`/plans/${encodeURIComponent(id)}`) },
  /** 创建计划；未填写提醒时由服务端设置提前一小时。 */
  createPlan(fields: PlanFields) { return request<PlanRecord>('/plans', { method: 'POST', body: JSON.stringify(fields) }) },
  /** 修改计划字段；未提供 reminder_offsets 时保留当前提醒。 */
  updatePlan(id: string, patch: Partial<PlanFields>) { return request<PlanRecord>(`/plans/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }) },
  /** 将计划标为完成并取消未发送提醒。 */
  completePlan(id: string) { return request<PlanRecord>(`/plans/${encodeURIComponent(id)}/complete`, { method: 'POST' }) },
  /** 删除计划并取消未发送提醒。 */
  deletePlan(id: string) { return request<void>(`/plans/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 分页搜索当前用户的项目标题与正文。 */
  inspirationProjects(id: string, page = 1) { return request<PageResult<InspirationProjectSummary>>(`/inspirations/${encodeURIComponent(id)}/projects?page=${page}&page_size=20`) },
  projects(page = 1, pageSize = 20, query = '', status: ProjectStatus | '' = '', shotStatus: ProjectShotStatus | '' = '') {
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (query.trim()) params.set('q', query.trim())
    if (status) params.set('status', status)
    else params.set('shot_status', shotStatus)
    return request<PageResult<ProjectSummary> & { status_counts: ProjectStatusCounts; shot_status_counts: ProjectShotStatusCounts }>(`/projects?${params.toString()}`)
  },
  /** 脚本预览双击单张照片时更新实际完成标记；只送文档路径和修订号，不回传完整正文。 */
  setProjectShotItem(id: string, input: { revision: number; path: number[]; completed: boolean }) {
    return request<ProjectShotState>(`/projects/${encodeURIComponent(id)}/shot-progress`, { method: 'PATCH', body: JSON.stringify(input) })
  },
  /** 项目卡片左下角手动勾选全部完成；返回按实际照片数重算后的三态。 */
  setProjectShotCompletion(id: string, input: { revision: number; completed: boolean }) {
    return request<ProjectShotState>(`/projects/${encodeURIComponent(id)}/shot-completion`, { method: 'PATCH', body: JSON.stringify(input) })
  },
  /** 读取真正时间重叠的候选；已有档期由用户明确选择。 */
  projectScheduleCandidates(id: string) { return request<{ items: ScheduleOccurrence[] }>(`/projects/${encodeURIComponent(id)}/schedule/candidates`) },
  syncProjectSchedule(id: string, input: { revision: number; schedule_id?: string; detach?: boolean; create_new?: boolean }) { return request<ProjectScheduleLink>(`/projects/${encodeURIComponent(id)}/schedule`, { method: 'POST', body: JSON.stringify(input) }) },
  projectReview(id: string) { return request<ProjectReview | null>(`/projects/${encodeURIComponent(id)}/review`) },
  completeProjectReview(id: string, revision: number) { return request<ProjectReview>(`/projects/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify({ revision }) }) },
  projectReviews(page = 1, query = '') { return request<PageResult<ProjectReview>>(`/project-reviews?${new URLSearchParams({ page: String(page), page_size: '20', q: query.trim() })}`) },
  review(id: string) { return request<ProjectReview>(`/project-reviews/${encodeURIComponent(id)}`) },
  saveReview(id: string, input: Pick<ProjectReview, 'title' | 'revision'> & { content: string }) { return request<ProjectReview>(`/project-reviews/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }) },
  projectPortfolios(id: string) { return request<{ items: PortfolioRecord[] }>(`/projects/${encodeURIComponent(id)}/portfolios`) },
  setProjectPortfolios(id: string, portfolio_ids: string[]) { return request<{ items: PortfolioRecord[] }>(`/projects/${encodeURIComponent(id)}/portfolios`, { method: 'PUT', body: JSON.stringify({ portfolio_ids }) }) },
  /** 生成只返回预览；用户采用后再通过策划修订保存，不自动覆盖分析草稿。 */
  generateProjectAnalysis(id: string, revision: number, locale: string, signal?: AbortSignal) { return request<{ analysis: string; source_revision: number }>(`/projects/${encodeURIComponent(id)}/ai-analysis`, { method: 'POST', body: JSON.stringify({ revision, locale }), signal }) },
  /** 读取项目正文并校验所有资源引用。 */
  project(id: string) { return request<ProjectRecord>(`/projects/${encodeURIComponent(id)}`) },
  /** 创建带初始内容的项目文档。 */
  createProject(input: ProjectSaveInput) { return request<ProjectRecord>('/projects', { method: 'POST', body: JSON.stringify(input) }) },
  /** 保存项目完整快照，revision 防止较旧的自动保存覆盖较新编辑。 */
  saveProject(id: string, input: ProjectSaveInput) { return request<ProjectRecord>(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) }) },
  /** 读取项目拍摄策划；尚未生成时 revision 为 0。 */
  projectShootPlan(id: string) { return request<ShootPlanRecord>(`/projects/${encodeURIComponent(id)}/shoot-plan`) },
  /** 保存摄影师编辑的问卷、策划、标签和参考图。 */
  saveProjectShootPlan(id: string, input: ShootPlanSaveInput) { return request<ShootPlanRecord>(`/projects/${encodeURIComponent(id)}/shoot-plan`, { method: 'PATCH', body: JSON.stringify(input) }) },
  /** 一键生成拍摄策划；AI 未配置或失败时服务端仍返回规则结果。 */
  generateProjectShootPlan(id: string, input: { revision: number; locale: string; questionnaire?: ShootPlanQuestionnaire }) { return request<ShootPlanRecord>(`/projects/${encodeURIComponent(id)}/shoot-plan/generate`, { method: 'POST', body: JSON.stringify(input) }) },
  /** 按当前标签重新匹配参考图，不直接保存。 */
  matchProjectShootPlanReferences(id: string, input: ShootPlanMatchInput) { return request<{ items: ShootPlanReference[] }>(`/projects/${encodeURIComponent(id)}/shoot-plan/references`, { method: 'POST', body: JSON.stringify(input) }) },
  /** 生成或轮换客户端问卷链接，明文令牌仅在本次响应返回。 */
  shareProjectShootPlanQuestionnaire(id: string, revision: number) { return request<ShootPlanShare>(`/projects/${encodeURIComponent(id)}/shoot-plan/share`, { method: 'POST', body: JSON.stringify({ revision }) }) },
  /** 撤销问卷链接，旧地址立即失效。 */
  revokeProjectShootPlanQuestionnaire(id: string, revision: number) { return request<{ enabled: false; revision: number }>(`/projects/${encodeURIComponent(id)}/shoot-plan/share`, { method: 'DELETE', body: JSON.stringify({ revision }) }) },
  /** 公开问卷页读取项目标题和已提交状态。 */
  publicShootPlanQuestionnaire(token: string) { return request<PublicShootPlanQuestionnaire>(`/shoot-plans/questionnaire/${encodeURIComponent(token)}`, {}, false) },
  /** 客户提交问卷答案。 */
  submitPublicShootPlanQuestionnaire(token: string, questionnaire: ShootPlanQuestionnaire) { return request<PublicShootPlanQuestionnaire>(`/shoot-plans/questionnaire/${encodeURIComponent(token)}`, { method: 'POST', body: JSON.stringify(questionnaire) }, false) },
  /** 软删除项目并保留其灵感图和附件引用关系。 */
  deleteProject(id: string) { return request<void>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }) },
  /** 通过专用入口压缩项目封面并登记为项目资源。 */
  async uploadProjectCover(file: File): Promise<{ storekey: string; file_name: string; file_size: number; content_type: string }> {
    const body = new FormData()
    body.append('file', file, file.name)
    return request('/projects/cover-upload', { method: 'POST', body })
  },
  /** 通过项目和已登记 storekey 读取附件；新文件保存引用前的短暂 404 会按界限重试。 */
  async projectAttachmentContent(projectID: string, storekey: string) {
    const path = `/projects/${encodeURIComponent(projectID)}/attachments/content?storekey=${encodeURIComponent(storekey)}`
    const retryDelays = [150, 300, 600, 900]
    for (let attempt = 0; ; attempt += 1) {
      try { return await requestBlob(path) }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404 || attempt >= retryDelays.length) throw error
        // 上传先完成、项目附件关联后保存；只对这个窗口期的 404 做短暂重试。
        await new Promise(resolve => window.setTimeout(resolve, retryDelays[attempt]))
      }
    }
  },
  /** 游客提交姓名、电话、备注和具体开放发生项。 */
  requestScheduleBooking(token: string, input: { schedule_id: string; start_at: string; name: string; phone: string; note: string }) { return request<ScheduleBookingReceipt>(`/book/${encodeURIComponent(token)}/requests`, { method: 'POST', body: JSON.stringify(input) }, false) },
  /** 创建灵感图；image_key 指向服务端可能压缩的工作副本。 */
  createInspiration(imageKey: string, filename: string, data: Record<string, unknown>, imageMetadata: InspirationImageMetadata) {
    return request<InspirationRecord>('/inspirations', { method: 'POST', body: JSON.stringify({ image_key: imageKey, file_name: filename, data, image_metadata: imageMetadata }) })
  },
  /** 已有灵感图只更新 data，不触发后端对源文件的原位压缩。 */
  updateInspiration(id: string, data: Record<string, unknown>, imageMetadata?: InspirationImageMetadata) {
    const body = imageMetadata ? { data, image_metadata: imageMetadata } : { data }
    return request<InspirationRecord>(`/inspirations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
  },
  /** 只提交标签名称并立即替换该灵感图的标签集合；标签 UUID 由服务端解析。 */
  updateInspirationTags(id: string, tagNames: string[]) {
    return request<InspirationRecord>(`/inspirations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ tag_names: tagNames }) })
  },
}

/** 平台图库必须明确选择组织；组织管理员仅使用当前已验证会话的组织。 */
function managementPath(id: string, orgid?: number, suffix = ''): string {
  return `${orgid === undefined ? '/organization' : '/atelier-7f3c9a2e'}/inspirations/${encodeURIComponent(id)}${suffix}${orgid === undefined ? '' : `?orgid=${orgid}`}`
}

/** 初始化流程中写入登录签发的 Refresh Token，并只把 Access Token 留在内存。 */
export function acceptTokenPair(tokens: TokenPair): void {
  const previous = getSessionInfo()
  if (previous?.session_id === tokens.session_id && previous.session_version > tokens.session_version) return
  accessToken = tokens.access_token
  localStorage.setItem(SESSION_KEY, JSON.stringify({ refresh_token: tokens.refresh_token, orgid: tokens.orgid, session_id: tokens.session_id, session_version: tokens.session_version }))
  localStorage.setItem(REFRESH_KEY, tokens.refresh_token)
  refreshChannel?.postMessage({ type: 'rotated', accessToken, stamp: sessionStamp() })
  window.dispatchEvent(new Event('photo-nini-session-updated'))
}

/** 退出或鉴权彻底失效时清空当前页与同源标签页的登录态。 */
export function clearTokens(): void {
  const identity = sessionStamp()
  void supportsNotificationMonitor().then(supported => { if (supported) return nativeShell.stopNotificationMonitor({ identity }) }).catch(() => {})
  accessToken = null
  localStorage.removeItem(REFRESH_KEY)
  localStorage.removeItem(SESSION_KEY)
  refreshChannel?.postMessage({ type: 'logged-out' })
  window.dispatchEvent(new Event('photo-nini-session-updated'))
}
