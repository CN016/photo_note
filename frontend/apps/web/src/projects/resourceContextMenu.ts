import { nextTick, onBeforeUnmount, onMounted } from 'vue'
import type { NodeViewProps } from '@tiptap/vue-3'
import { ElMessage, ElMessageBox } from 'element-plus'
import { registerMenu, openMenu, type MenuEntry } from '../context-menu/menu'
import { exportFile } from '../platform'
import { i18n } from '../i18n'

interface ResourceActions {
  readOnly: () => boolean
  image: () => boolean
  load: () => Promise<Blob>
  view: () => void
  details?: () => void
  filename: () => string
  size: (small: boolean) => void
}

/** 每个节点直接登记实际 DOM，根捕获入口即可优先命中，避免右键冒泡被编辑器截断。 */
export function useResourceContextMenu(props: NodeViewProps, options: ResourceActions) {
  let dispose: (() => void) | undefined
  let alive = true
  onMounted(async () => {
    await nextTick()
    const position = props.getPos()
    if (!alive || typeof position !== 'number') return
    const element = props.editor.view.nodeDOM(position)
    if (!(element instanceof HTMLElement)) return
    dispose = registerMenu(element, event => {
      const position = props.getPos()
      if (typeof position !== 'number') return false
      props.editor.commands.setNodeSelection(position)
      const node = props.node
      const valid = () => !props.editor.isDestroyed && element.isConnected && props.node === node
      const t = (key: string) => i18n.global.t(`contextMenu.${key}`)
      const items: MenuEntry[] = [{ label: t(options.image() ? 'viewImage' : 'preview'), run: () => { if (valid()) options.view() } }]
      if (options.details) items.push({ label: t('details'), run: () => { if (valid()) options.details?.() } })
      items.push({ label: t('download'), run: async () => {
        let blob: Blob
        try {
          blob = await options.load()
        } catch {
          ElMessage.error(i18n.global.t('common.fileExport.failed'))
          return
        }
        if (!valid()) return
        // 统一经过平台导出入口：Android 图片交接给 Activity 并由原生 Toast 报告结果，
        // 其他文件或平台由入口展示成功/失败反馈；这里只吞掉已由入口提示过的异常。
        await exportFile(blob, options.filename(), { androidImageHandoff: options.image() }).catch(() => {})
      } })
      if (!options.readOnly()) {
        items.push({ label: t('size'), children: [
          { label: t('small'), active: Number(node.attrs.width) < 34, run: () => { if (valid()) options.size(true) } },
          { label: t('fullWidth'), active: Number(node.attrs.width) === 100, run: () => { if (valid()) options.size(false) } },
          { label: t('customWidth'), run: async () => {
            try {
              const result = await ElMessageBox.prompt(t('widthRange'), t('customWidth'), { inputValue: String(Math.round(Number(node.attrs.width) || 100)), inputPattern: /^(?:[3-9]\d|100)$/, inputErrorMessage: t('widthRange'), confirmButtonText: t('confirm'), cancelButtonText: t('cancel') })
              if (valid() && !options.readOnly()) props.updateAttributes({ width: Number(result.value), layout: Number(result.value) === 100 ? 'original' : 'small' })
            } catch { /* 取消尺寸输入不写正文。 */ }
          } },
        ] })
        items.push({ label: t('removeReference'), danger: true, run: () => { if (valid() && !options.readOnly()) props.deleteNode() } })
      }
      openMenu(event.clientX, event.clientY, items, element)
      return true
    })
  })
  onBeforeUnmount(() => { alive = false; dispose?.() })
}
