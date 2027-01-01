import { describe, expect, it, vi } from 'vitest'
import { createGalleryImageMenu } from './galleryImageMenu'

describe('灵感库图片菜单', () => {
  it('批量、添加到、下载、删除四项固定在前，已关联策划随后，不再提供复制图片', async () => {
    const batch = vi.fn()
    const add = vi.fn()
    const download = vi.fn()
    const remove = vi.fn()
    const open = vi.fn()
    const entries = createGalleryImageMenu({
      batchLabel: '批量',
      batch,
      addLabel: '添加到…',
      addProjects: [{ business_id: 'p2', title: '海边策划' }],
      onAdd: add,
      downloadLabel: '下载',
      onDownload: download,
      deleteLabel: '删除',
      onDelete: remove,
      relatedProjects: [{ business_id: 'p1', title: '春日策划' }],
      onOpenRelated: open,
    })

    expect(entries.map(entry => entry.label)).toEqual(['批量', '添加到…', '下载', '删除', '春日策划'])
    await entries[0]?.run?.()
    expect(batch).toHaveBeenCalledTimes(1)
    await entries[1]?.children?.[0]?.run?.()
    expect(add).toHaveBeenCalledTimes(1)
    await entries[2]?.run?.()
    expect(download).toHaveBeenCalledTimes(1)
    expect(entries[3]?.danger).toBe(true)
    await entries[3]?.run?.()
    expect(remove).toHaveBeenCalledTimes(1)
    await entries[4]?.run?.()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('添加加载/禁用状态下不改变批量、添加、下载、删除四项位置', () => {
    const entries = createGalleryImageMenu({
      batchLabel: 'Batch',
      batch: () => {},
      addLabel: 'Add to…',
      addProjects: [],
      addStatus: 'Loading…',
      addDisabled: true,
      onAdd: () => {},
      downloadLabel: 'Download',
      onDownload: () => {},
      deleteLabel: 'Delete',
      onDelete: () => {},
      relatedProjects: [],
      relatedStatus: 'Loading…',
      onOpenRelated: () => {},
    })
    expect(entries.map(entry => entry.label)).toEqual(['Batch', 'Add to…', 'Download', 'Delete', 'Loading…'])
    expect(entries[1]?.disabled).toBe(true)
    expect(entries[1]?.children?.[0]?.disabled).toBe(true)
  })
})
