import { isAndroid } from '../../../../packages/platform-adapters'

/**
 * 图片二进制请求的全局并发闸门。
 * Android 1.5.6 及更早壳的本机回环代理只有 4 个工作线程，一次列表刷新可能同时触发缩略图、
 * 高清预取、日历与列表请求；图片下载不加限制会占满代理线程并饿死列表和静态资源。
 * 旧壳由 Web 侧把图片下载压到 2 路，给接口与本地资源保留 2 个工作线程；桌面浏览器保留 4 路。
 */
export function createIoLimiter(limit: () => number) {
  let active = 0
  const queue: Array<() => void> = []
  const max = () => {
    const value = Math.floor(limit())
    return Number.isFinite(value) && value > 0 ? value : 1
  }
  function pump() {
    while (active < max() && queue.length) {
      active += 1
      const run = queue.shift()!
      run()
    }
  }
  return function schedule<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        let pending: Promise<T>
        try { pending = Promise.resolve(task()) } catch (error) { active -= 1; pump(); reject(error); return }
        pending.then(resolve, reject).finally(() => { active -= 1; pump() })
      })
      pump()
    })
  }
}

/** 图片（缩略图、工作图、交付预览）共享同一预算；不包含上传与普通 JSON 请求。 */
export const withImageNetwork = createIoLimiter(() => (isAndroid() ? 2 : 4))
