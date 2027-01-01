import type { MenuEntry } from './menu'

export interface GalleryMenuProject {
  business_id: string
  title: string
}

export interface GalleryImageMenuOptions {
  batchLabel: string
  batch: () => void | Promise<void>
  addLabel: string
  addProjects: GalleryMenuProject[]
  addStatus?: string
  addDisabled?: boolean
  onAdd: (project: GalleryMenuProject) => void | Promise<void>
  downloadLabel: string
  onDownload: () => void | Promise<void>
  deleteLabel: string
  onDelete: () => void | Promise<void>
  relatedProjects: GalleryMenuProject[]
  relatedStatus?: string
  onOpenRelated: (project: GalleryMenuProject) => void | Promise<void>
}

/**
 * 构造灵感库图片长按菜单。
 *
 * 行顺序固定为：批量、添加到策划、下载、删除、已关联策划。加载或出错时用同一位置的
 * 禁用状态行反馈，避免关联项目迟到后改变前四项的位置。
 */
export function createGalleryImageMenu(options: GalleryImageMenuOptions): MenuEntry[] {
  const addChildren: MenuEntry[] = options.addStatus
    ? [{ label: options.addStatus, disabled: true }]
    : options.addProjects.length
      ? options.addProjects.map(project => ({
        label: project.title,
        run: () => options.onAdd(project),
      }))
      : [{ label: options.addLabel, disabled: true }]
  const entries: MenuEntry[] = [
    { label: options.batchLabel, run: options.batch },
    { label: options.addLabel, children: addChildren, disabled: options.addDisabled },
    { label: options.downloadLabel, run: options.onDownload },
    { label: options.deleteLabel, run: options.onDelete, danger: true },
  ]
  if (options.relatedStatus) entries.push({ label: options.relatedStatus, disabled: true })
  else entries.push(...options.relatedProjects.map(project => ({
    label: project.title,
    run: () => options.onOpenRelated(project),
  })))
  return entries
}
