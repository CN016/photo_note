import { describe, expect, it } from 'vitest'
import { DEFAULT_UPLOAD_CONCURRENCY, runUploadPool } from './uploadQueue'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('交付上传并发队列', () => {
  it('默认并发为 10，全部任务完成且不超过上限', async () => {
    const items = Array.from({ length: 25 }, (_, index) => index)
    let active = 0
    let maximum = 0
    const seen: number[] = []
    await runUploadPool(items, DEFAULT_UPLOAD_CONCURRENCY, async item => {
      active += 1
      maximum = Math.max(maximum, active)
      seen.push(item)
      await pause(2)
      active -= 1
    })
    expect(maximum).toBe(10)
    expect(seen.sort((a, b) => a - b)).toEqual(items)
  })

  it('停止后不再领取新任务，已开始的任务正常结束', async () => {
    let stopped = false
    let processed = 0
    let active = 0
    await runUploadPool(Array.from({ length: 30 }, (_, index) => index), 10, async () => {
      active += 1
      await pause(2)
      processed += 1
      active -= 1
      if (processed >= 3) stopped = true
    }, () => stopped)
    expect(processed).toBeLessThan(30)
    expect(active).toBe(0)
  })

  it('空队列不启动通道', async () => {
    let called = 0
    await runUploadPool([], 10, async () => { called += 1 })
    expect(called).toBe(0)
  })
})
