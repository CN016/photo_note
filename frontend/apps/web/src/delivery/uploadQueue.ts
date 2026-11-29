/** 浏览器最多同时上传 10 张；实际网络并发还受浏览器连接数和平台代理限制。 */
export const DEFAULT_UPLOAD_CONCURRENCY = 10

/**
 * 用固定数量的并发通道处理队列。每个通道按顺序领取下一项，避免一次性创建全部 Promise；
 * shouldStop 在领取下一项前检查，已开始的上传会正常结束。
 */
export async function runUploadPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  if (!items.length) return
  const lanes = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length))
  let cursor = 0
  const run = async () => {
    while (!shouldStop()) {
      const index = cursor++
      if (index >= items.length) return
      await worker(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: lanes }, run))
}
