import { describe, expect, it } from 'vitest'
import { createIoLimiter } from './imageNetwork'

const turn = () => new Promise(resolve => setTimeout(resolve, 0))

describe('图片下载并发闸门', () => {
  it('按上限排队并在任务完成后继续放行', async () => {
    let active = 0, peak = 0
    const finish: Array<() => void> = []
    const schedule = createIoLimiter(() => 2)
    const task = () => new Promise<string>(resolve => {
      active += 1; peak = Math.max(peak, active)
      finish.push(() => { active -= 1; resolve('done') })
    })
    const jobs = [schedule(task), schedule(task), schedule(task), schedule(task)]
    expect(finish).toHaveLength(2)
    finish.shift()!(); await turn()
    expect(finish).toHaveLength(2)
    finish.shift()!(); await turn()
    expect(finish).toHaveLength(2)
    finish.shift()!(); await turn()
    expect(finish).toHaveLength(1)
    finish.shift()!()
    await expect(Promise.all(jobs)).resolves.toEqual(['done', 'done', 'done', 'done'])
    expect(peak).toBe(2)
  })

  it('任务抛错或同步抛错都会释放槽位，后续请求不被卡死', async () => {
    const schedule = createIoLimiter(() => 1)
    await expect(schedule(async () => { throw new Error('network') })).rejects.toThrow('network')
    await expect(schedule(() => { throw new Error('sync') })).rejects.toThrow('sync')
    await expect(schedule(async () => 'ok')).resolves.toBe('ok')
  })
})
