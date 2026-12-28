import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开语言文件键，用来确认策划选择器新增/移除文案在中英文中同步。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

/** 取出脚本中的具名函数体，用于确认特定交互没有夹带其它动作（如添加时关闭选择器）。 */
function functionBody(script: string, name: string): string {
  const start = script.indexOf(`function ${name}(`)
  expect(start, `缺少函数 ${name}`).toBeGreaterThan(-1)
  const end = script.indexOf('\n}\n', start)
  expect(end, `函数 ${name} 缺少结束标记`).toBeGreaterThan(start)
  return script.slice(start, end + 3)
}

const picker = source('./views/ProjectInspirationPicker.vue')
const pickerTemplate = picker.slice(picker.indexOf('</script>'))
const pickerScript = picker.slice(0, picker.indexOf('</script>'))
const pickerImage = source('./views/InspirationPickerImage.vue')
const previewPage = source('../views/ProjectPreviewPage.vue')
const shootPlanPage = source('../views/ShootPlanPage.vue')
const projectEditorPage = source('../views/ProjectEditorPage.vue')
const editorPage = source('../views/EditorPage.vue')
const searchPanel = source('../components/GallerySearchPanel.vue')
const galleryPage = source('../views/GalleryPage.vue')
const zh = JSON.parse(source('../i18n/projects.zh-CN.json')) as Record<string, unknown>
const en = JSON.parse(source('../i18n/projects.en-US.json')) as Record<string, unknown>

describe('策划灵感图选择器布局与文案', () => {
  it('标题上移：移动端底部面板几乎贴近屏幕顶部，标题内边距收紧，内容区独立滚动', () => {
    expect(picker).toContain('class="inspiration-picker-dialog"')
    expect(picker).toContain('top="2vh"')
    // el-dialog 的 overlay 根节点不继承 scoped 作用域属性，弹窗外壳必须使用 :global 才能覆盖全站移动端底部面板。
    expect(picker).toContain(':global(.inspiration-picker-dialog) { display: flex; flex-direction: column; max-height: calc(100dvh - 16px); margin-bottom: 0; padding: 0 !important; overflow: hidden; }')
    expect(picker).toContain(':global(.inspiration-picker-dialog .el-dialog__header) { flex: 0 0 auto; margin-right: 0; padding: 12px 48px 8px 16px; }')
    expect(picker).toContain(':global(.inspiration-picker-dialog) { height: calc(100dvh - 8px) !important; max-height: calc(100dvh - 8px) !important; }')
    expect(picker).toContain(':global(.inspiration-picker-dialog .el-dialog__header) { padding: calc(10px + env(safe-area-inset-top)) 48px 6px 16px; }')
    expect(picker).toContain(':global(.inspiration-picker-dialog .el-dialog__body) { flex: 1 1 auto; min-height: 0; max-height: none; padding: 0 16px 8px; overflow-y: auto; }')
    expect(picker).toContain(':global(.inspiration-picker-dialog .el-dialog__body) { max-height: none; padding: 0 12px 6px; }')
    // 标题行仍保留关闭按钮的右侧安全距离，避免标题与关闭按钮重叠。
    expect(picker).toContain(':global(.inspiration-picker-dialog .el-dialog__headerbtn) { top: 4px; right: 4px; width: 44px; height: 44px; }')
  })

  it('移除“添加图片到灵感库”按钮、提示与本地文件输入，不再创建灵感图或上传', () => {
    expect(pickerTemplate).not.toContain('createInspiration')
    expect(pickerScript).not.toContain('createInspiration')
    expect(picker).not.toContain('createInspirationHint')
    expect(picker).not.toContain('projectUploadLimit')
    expect(picker).not.toContain('UploadFilled')
    expect(picker).not.toContain('type="file"')
    expect(pickerTemplate).not.toContain('t(\'projects.createInspiration\')')
    expect(pickerTemplate).not.toContain('t(\'projects.uploading\')')
    expect(pickerTemplate).not.toContain('inspiration-picker-upload')
  })

  it('卡片不显示文件名，图片铺满整个卡片，卡片只保留浏览与加号两个按钮', () => {
    expect(pickerTemplate).not.toContain('item.file_name')
    expect(pickerTemplate).not.toContain('file_name')
    expect(pickerScript).toContain('return item.file_name || item.tag_names?.join(\' · \') || t(\'projects.pickerImageFallback\')')
    expect(pickerTemplate).toContain('<InspirationPickerImage :storekey="item.image_key" :label="itemName(item)" fill />')
    expect(pickerTemplate.match(/<button\b/g)?.length).toBe(2)
    expect(pickerTemplate).toContain('class="inspiration-picker-browse"')
    expect(pickerTemplate).toContain('class="inspiration-picker-add"')
    // 文件名只用于无障碍标签与悬浮提示，不渲染成卡片可见文字。
    expect(pickerTemplate).toContain(':aria-label="t(\'projects.pickerBrowse\', { name: itemName(item) })"')
    expect(pickerTemplate).toContain(':title="t(\'projects.pickerBrowse\', { name: itemName(item) })"')
    // 卡片为方形裁切容器；图片填充模式去掉独立圆角与方形比例，由卡片决定尺寸。
    expect(picker).toContain('.inspiration-picker-card { position: relative; min-width: 0; aspect-ratio: 1; overflow: hidden;')
    expect(pickerImage).toContain('fill?: boolean')
    expect(pickerImage).toContain(':class="{ \'is-fill\': fill }"')
    expect(pickerImage).toContain('.picker-image.is-fill { display: block; height: 100%; aspect-ratio: auto; border-radius: 0; }')
    expect(pickerImage).toContain('.picker-image img { width: 100%; height: 100%; object-fit: cover; }')
    // 保留移动端 3 列、桌面 6 列。
    expect(picker).toContain('.inspiration-picker-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; margin-top: 8px; padding: 2px 0 4px; }')
    expect(picker).toContain('.inspiration-picker-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }')
  })
})

describe('选择器复用灵感库色系/标签/人数筛选', () => {
  it('复用 GallerySearchPanel 条件面板，只隐藏它自带的文本搜索，保留选择器自己的搜索框', () => {
    expect(picker).toContain("import GallerySearchPanel from '../../components/GallerySearchPanel.vue'")
    expect(picker).toContain("import { createGallerySearchState, inspirationRequestOptions, type GallerySearchState } from '../../gallerySearch'")
    expect(pickerTemplate).toContain('<el-input v-model="query" clearable :placeholder="t(\'projects.pickerSearch\')" :aria-label="t(\'projects.pickerSearch\')">')
    expect(pickerTemplate).toContain('<GallerySearchPanel v-model="search" :tags="tags" :tags-loading="tagsLoading" hide-search />')
    expect(picker).toContain('const search = ref<GallerySearchState>(createGallerySearchState())')
    expect(picker).toContain("const query = computed({ get: () => search.value.query, set: value => { search.value = { ...search.value, query: value } } })")
    expect(searchPanel).toContain('hideSearch?: boolean')
    expect(searchPanel).toContain('<template v-if="!hideSearch">')
    expect(searchPanel).toContain('<div class="gallery-condition-body text-condition">')
    // 灵感库首页不传 hide-search，仍显示完整搜索框与条件面板。
    expect(galleryPage).toContain('<GallerySearchPanel v-model="gallerySearch" :tags="tags" :tags-loading="tagsLoading" />')
    expect(galleryPage).not.toContain('<GallerySearchPanel v-model="gallerySearch" :tags="tags" :tags-loading="tagsLoading" hide-search />')
  })

  it('搜索与色系/标签/人数条件合并为同一请求，并加载标签供条件面板使用', () => {
    expect(picker).toContain("const result = await api.inspirations(targetPage, pageSize, inspirationRequestOptions(search.value, 'created_desc'))")
    expect(picker).toContain('await api.tags(nextPage, 100)')
    // 标签分页收集，避免标签总数超过一页时缺失可选项。
    expect(picker).toContain('if (!result.items.length || collected.length >= result.total) break')
    expect(picker).toContain('tags.value = Array.from(new Map(collected.map(tag => [tag.business_id, tag])).values())')
    // 文本或条件变化后防抖合并，并回到第一页重新查询。
    expect(picker).toContain("searchTimer = window.setTimeout(() => {")
    expect(picker).toContain('page.value = 1')
    expect(picker).toContain('void load(1)')
    expect(picker).toContain('watch(search, () => {')
    expect(picker).toContain('}, { deep: true })')
    // 打开时重置条件、加载第一页并加载标签；重置本身不触发重复请求。
    expect(picker).toContain('search.value = createGallerySearchState()')
    expect(picker).toContain('suppressSearchWatch = true')
    expect(picker).toContain('void nextTick(() => { suppressSearchWatch = false })')
    expect(picker).toContain('void loadTags()')
    // 翻页边界与加载状态。
    expect(picker).toContain('if (loading.value) return')
    expect(picker).toContain('if (next < 1 || (next - 1) * pageSize >= total.value) return')
    expect(picker).toContain(':disabled="loading || page <= 1"')
    expect(picker).toContain(':disabled="loading || page * pageSize >= total"')
    // 加载失败使用选择器自己的错误文案，不误用拍摄策划页的加载失败提示。
    expect(picker).toContain("catch { if (version === requestVersion) ElMessage.error(t('projects.pickerLoadError')) }")
  })
})

describe('每图悬浮加号：加入策划、飞入右下角并留在选择器', () => {
  it('加号是卡片内独立按钮，位于底部居中，半透明白色悬浮', () => {
    expect(pickerTemplate).toContain('@click.stop="handleAdd(item, $event)"')
    expect(picker).toContain('position: absolute; bottom: 8px; left: 50%; display: grid; width: 36px; height: 36px; place-items: center; padding: 0;')
    expect(picker).toContain('border: 1px solid rgb(255 255 255 / 52%); border-radius: 50%; background: rgb(255 255 255 / 22%); color: rgb(255 255 255 / 94%);')
    expect(picker).toContain('backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);')
    expect(picker).toContain('transform: translateX(-50%)')
    expect(pickerTemplate).toContain('<el-icon v-if="isAdding(item)" class="is-loading" aria-hidden="true"><Loading /></el-icon>')
    expect(pickerTemplate).toContain('<el-icon v-else-if="isAdded(item)" aria-hidden="true"><Check /></el-icon>')
    expect(pickerTemplate).toContain('<el-icon v-else aria-hidden="true"><Plus /></el-icon>')
  })

  it('只有 + 调用父页面添加；等待成功后才标记已添加并播放飞入，不关闭选择器', () => {
    const body = functionBody(pickerScript, 'handleAdd')
    expect(body).toContain('if (isAdded(item) || isAdding(item)) return')
    expect(body).toContain('const result = await props.add(item)')
    expect(body).toContain('if (result === false) return')
    expect(body).toContain('addedIds.value = [...addedIds.value, item.business_id]')
    expect(body).toContain('playFlyIn(start, imageSrc)')
    // 添加过程中不发送关闭事件，也不跳转路由；选择器保持打开可继续选图。
    expect(body).not.toContain('emit(')
    expect(body).not.toContain('router.')
    expect(body).not.toContain('browse(')
    // 添加失败（父页面抛错）时不标记已添加。
    expect(body).toContain('catch { /* 父页面负责展示添加失败反馈，选择器不标记已添加。 */ }')
    expect(body).toContain('finally { addingIds.value = addingIds.value.filter(id => id !== item.business_id) }')
    // 已添加包含当前策划原本已引用的 id 与本次会话新增的 id。
    expect(pickerScript).toContain('return Boolean(props.existingIds?.includes(item.business_id)) || addedIds.value.includes(item.business_id)')
    expect(pickerTemplate).toContain(':aria-disabled="isAdded(item) || isAdding(item)"')
    expect(pickerTemplate).toContain(':aria-label="isAdded(item) ? t(\'projects.pickerAdded\') : t(\'projects.pickerAdd\')"')
  })

  it('飞入动画从卡片飞向底部计数控件：临时克隆挂到 body，结束后移除，减少动态效果时只更新计数', () => {
    const body = functionBody(pickerScript, 'playFlyIn')
    expect(body).toContain('const reduceMotion = window.matchMedia?.(\'(prefers-reduced-motion: reduce)\').matches ?? false')
    expect(body).toContain("const canAnimate = typeof target.animate === 'function' && !reduceMotion")
    expect(body).toContain('document.body.append(clone)')
    expect(body).toContain("position: 'fixed'")
    expect(body).toContain("zIndex: '4000'")
    expect(body).toContain("pointerEvents: 'none'")
    expect(body).toContain('clone.animate([')
    expect(body).toContain('translate(${dx}px, ${dy}px) scale(${scale})')
    expect(body).toContain('duration: 440')
    expect(body).toContain('animation.finished.then(() => clone.remove()).catch(() => clone.remove())')
    expect(body).toContain('target.animate(')
    expect(pickerTemplate).toContain('<span ref="flyTarget" class="picker-added" :class="{ \'is-active\': addedIds.length > 0 }" role="status" aria-live="polite">')
    expect(pickerTemplate).toContain("t('projects.pickerAddedCount', { count: addedIds.length })")
    // 计数位于页脚最右侧，飞入目标落在屏幕右下角；翻页箭头在它左侧。
    expect(pickerTemplate.indexOf('class="picker-pagination"')).toBeGreaterThan(-1)
    expect(pickerTemplate.indexOf('ref="flyTarget"')).toBeGreaterThan(pickerTemplate.indexOf('class="picker-pagination"'))
  })
})

describe('点击图片其他区域只浏览：进入详情可加锚点、长按保存/删除', () => {
  it('浏览按钮铺满卡片且不调用添加；点击后关闭选择器并带 returnTo 进入灵感图详情', () => {
    expect(pickerTemplate).toContain('@click="browse(item)"')
    expect(pickerTemplate).toContain(":aria-label=\"t('projects.pickerBrowse', { name: itemName(item) })\"")
    const body = functionBody(pickerScript, 'browse')
    expect(body).toContain("emit('update:modelValue', false)")
    expect(body).toContain("const returnTo = route.fullPath")
    expect(body).toContain("returnTo.startsWith('/projects/') && !returnTo.includes('//') && !returnTo.includes('..')")
    expect(body).toContain('void router.push({ path: `/inspirations/${encodeURIComponent(item.business_id)}`, query: safeReturn ? { returnTo: safeReturn } : {} })')
    expect(body).not.toContain('props.add')
    expect(body).not.toContain('handleAdd')
    expect(body).not.toContain('addedIds')
    // 浏览器按钮样式覆盖卡片并承担键盘焦点。
    expect(picker).toContain('.inspiration-picker-browse { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; cursor: pointer; }')
  })

  it('详情页沿用既有锚点工具与长按菜单；从选择器删除未被引用图片后回到原策划', () => {
    // 复用 EditorPage 现有能力：锚点工具、详情长按菜单、保存与删除。
    expect(editorPage).toContain("if (panel === 'anchors') { anchorMode.value = true; cropMode.value = false }")
    expect(editorPage).toContain('const detailImageLongPress = createLongPress(() => {')
    expect(editorPage).toContain('async function saveDetailImage(): Promise<void>')
    expect(editorPage).toContain('async function deleteDetailImage(): Promise<void>')
    expect(editorPage).toContain("await api.deleteInspiration(imageID)")
    // 长按在按住期间打开菜单；松手补发的兼容 click 会命中遮罩，因此遮罩用 pointerdown 关闭，避免菜单瞬间关闭。
    expect(editorPage).toContain('class="detail-image-actions-layer" data-native-overlay @pointerdown.self="closeDetailImageMenu"')
    expect(editorPage).not.toContain('class="detail-image-actions-layer" data-native-overlay @click.self="closeDetailImageMenu"')
    // r39 的 returnTo 返回逻辑保留；删除成功且存在合法 returnTo 时回到策划，否则仍去灵感库。
    expect(editorPage).toContain('const detailBackTarget = computed(() => {')
    expect(editorPage).toContain('else if (detailBackTarget.value !== \'/inspirations\') {')
    expect(editorPage).toContain('if (window.history.state?.back === detailBackTarget.value) router.back()')
    expect(editorPage).toContain('else await router.replace(detailBackTarget.value)')
    expect(editorPage).toContain('else await router.replace(\'/inspirations\')')
  })
})

describe('三个策划页面适配新的加号添加入口', () => {
  it('策划详情页：绑定 :add 与已有引用，添加串行写入并返回布尔结果，不占用本地上传状态', () => {
    expect(previewPage).toContain('<ProjectInspirationPicker v-model="pickerOpen" :add="addFromInspiration" :existing-ids="pickerExistingIds" />')
    expect(previewPage).not.toContain('@select="addFromInspiration"')
    expect(previewPage).toContain('const pickerExistingIds = computed(() => items.value.flatMap(item => item.record ? [item.record.business_id] : []))')
    expect(previewPage).toContain('let inspirationAddQueue: Promise<unknown> = Promise.resolve()')
    expect(previewPage).toContain('const run = inspirationAddQueue.then(() => runAddFromInspiration(item))')
    expect(previewPage).toContain('inspirationAddQueue = run.catch(() => false)')
    expect(previewPage).toContain('async function addFromInspiration(item: InspirationRecord): Promise<boolean>')
    expect(previewPage).toContain('if (previewMode.value || !project.value) return false')
    expect(previewPage).toContain('await appendInspirationImages([item.business_id])')
    expect(previewPage).toContain('return true')
    expect(previewPage).toContain("catch { ElMessage.error(t('projectPreview.addPhotoError')); return false }")
    // 加号进行中不改变底部加号/本地上传的 addingPhotos 状态；本地文件上传逻辑保持不变。
    expect(previewPage).not.toContain('if (previewMode.value || addingPhotos.value) return')
    expect(previewPage).toContain('async function addFiles(files: File[]): Promise<void>')
    expect(previewPage).toContain('const created = await createProjectInspiration(file)')
  })

  it('拍摄策划页：绑定 :add 与已有引用（替换行排除自身），达到 12 张上限返回 false', () => {
    expect(shootPlanPage).toContain('<ProjectInspirationPicker v-model="pickerOpen" :add="chooseInspiration" :existing-ids="pickerExistingIds" />')
    expect(shootPlanPage).not.toContain('@select="chooseInspiration"')
    expect(shootPlanPage).toContain('.filter((_, index) => index !== replacingIndex.value)')
    expect(shootPlanPage).toContain('.map(reference => reference.inspiration_id))')
    expect(shootPlanPage).toContain('function chooseInspiration(item: InspirationRecord): boolean {')
    expect(shootPlanPage).toContain("if (references.value.length >= 12) { ElMessage.warning(t('shootPlan.references.limit')); return false }")
    expect(shootPlanPage).toContain('  replacingIndex.value = null\n  return true\n}')
  })

  it('旧版策划编辑页：绑定 :add，编辑器未就绪返回 false', () => {
    expect(projectEditorPage).toContain('<ProjectInspirationPicker v-model="pickerOpen" :add="insertInspiration" />')
    expect(projectEditorPage).not.toContain('@select="insertInspiration"')
    expect(projectEditorPage).toContain('function insertInspiration(item: InspirationRecord): boolean {')
    expect(projectEditorPage).toContain('if (!editor.value) return false')
    expect(projectEditorPage).toContain('return true')
    expect(projectEditorPage).toContain("type: 'inspirationImage', attrs: { src: `inspiration://${item.business_id}`, width: 100, layout: 'original' }")
  })
})

describe('策划选择器文案', () => {
  it('新增加号/浏览/兜底文案存在且中英文键一致；旧的上传提示文案已移除', () => {
    expect(leafKeys(zh).sort()).toEqual(leafKeys(en).sort())
    const zhKeys = leafKeys(zh)
    for (const key of ['pickerAdd', 'pickerAdded', 'pickerAddedCount', 'pickerBrowse', 'pickerImageFallback', 'pickerLoadError']) {
      expect(zhKeys, key).toContain(key)
    }
    expect(zhKeys).not.toContain('createInspiration')
    expect(zhKeys).not.toContain('createInspirationHint')
    // 保留标题、搜索、空状态与分页说明。
    for (const key of ['pickerTitle', 'pickerSearch', 'pickerEmpty', 'select']) expect(zhKeys, key).toContain(key)
    expect(zh.pickerAdd).toBe('添加到策划')
    expect(zh.pickerAdded).toBe('已添加到策划')
    expect(zh.pickerAddedCount).toBe('本次已添加 {count} 张')
    expect(zh.pickerBrowse).toBe('浏览图片：{name}')
    expect(zh.pickerImageFallback).toBe('灵感库图片')
    expect(zh.pickerLoadError).toBe('无法加载灵感库图片，请稍后重试。')
    expect(en.pickerAdd).toBe('Add to plan')
    expect(en.pickerAdded).toBe('Added to plan')
    expect(en.pickerAddedCount).toBe('Added {count} this time')
    expect(en.pickerBrowse).toBe('View image: {name}')
    expect(en.pickerImageFallback).toBe('Inspiration image')
    expect(en.pickerLoadError).toBe("Couldn't load inspiration images. Try again later.")
    expect(String(zh.pickerAddedCount)).toContain('{count}')
    expect(String(en.pickerAddedCount)).toContain('{count}')
    expect(String(zh.pickerBrowse)).toContain('{name}')
    expect(String(en.pickerBrowse)).toContain('{name}')
  })
})
