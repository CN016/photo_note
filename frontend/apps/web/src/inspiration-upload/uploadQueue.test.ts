import { computed, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { createUploadItem, isUploadItemRetryable } from './uploadQueue'

// 上传页的按钮和进度依赖 computed 观察条目字段；这里固定回归“直接修改原始对象不触发更新”的问题。
describe('inspiration upload queue', () => {
  it('创建响应式条目后修改状态会刷新可上传判断', () => {
    const items = ref([createUploadItem(1, {} as File)])
    const retryable = computed(() => items.value.some(isUploadItemRetryable))
    expect(retryable.value).toBe(false)
    const item = items.value[0]
    item.previewUrl = 'blob:preview'
    item.stage = 'ready'
    expect(retryable.value).toBe(true)
    item.stage = 'uploading'
    expect(retryable.value).toBe(false)
    item.stage = 'failed'
    expect(retryable.value).toBe(true)
  })

  it('预览失败或已完成的条目不会再次上传', () => {
    const previewFailed = createUploadItem(1, {} as File)
    previewFailed.previewUrl = 'blob:preview'
    previewFailed.previewFailed = true
    previewFailed.stage = 'ready'
    expect(isUploadItemRetryable(previewFailed)).toBe(false)
    const done = createUploadItem(2, {} as File)
    done.previewUrl = 'blob:preview'
    done.stage = 'done'
    expect(isUploadItemRetryable(done)).toBe(false)
  })
})
