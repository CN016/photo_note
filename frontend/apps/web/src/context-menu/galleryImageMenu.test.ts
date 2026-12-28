import { describe, expect, it, vi } from 'vitest'
import { createGalleryImageMenu } from './galleryImageMenu'

describe('灵感库图片菜单', () => {
  it('管理第一项、添加第二项，已关联策划从第三项开始，不再提供复制图片', async () => {
    const manage = vi.fn()
    const add = vi.fn()
    const open = vi.fn()
    const entries = createGalleryImageMenu({
      manageLabel: '管理',
      manage,
      addLabel: '添加到…',
      addProjects: [{ business_id: 'p2', title: '海边策划' }],
      onAdd: add,
      relatedProjects: [{ business_id: 'p1', title: '春日策划' }],
      onOpenRelated: open,
    })

    expect(entries.map(entry => entry.label)).toEqual(['管理', '添加到…', '春日策划'])
    await entries[0]?.run?.()
    expect(manage).toHaveBeenCalledTimes(1)
    await entries[1]?.children?.[0]?.run?.()
    expect(add).toHaveBeenCalledTimes(1)
    await entries[2]?.run?.()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('添加加载/禁用状态下不改变管理与添加两行位置', () => {
    const entries = createGalleryImageMenu({
      manageLabel: 'Manage',
      manage: () => {},
      addLabel: 'Add to…',
      addProjects: [],
      addStatus: 'Loading…',
      addDisabled: true,
      onAdd: () => {},
      relatedProjects: [],
      relatedStatus: 'Loading…',
      onOpenRelated: () => {},
    })
    expect(entries.map(entry => entry.label)).toEqual(['Manage', 'Add to…', 'Loading…'])
    expect(entries[1]?.disabled).toBe(true)
    expect(entries[1]?.children?.[0]?.disabled).toBe(true)
  })
})
