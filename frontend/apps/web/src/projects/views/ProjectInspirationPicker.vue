<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft, ArrowRight, Check, Loading, PictureFilled, Plus, Search } from '@element-plus/icons-vue'
import { api } from '../../api/client'
import type { InspirationRecord, TagRecord } from '../../api/types'
import GallerySearchPanel from '../../components/GallerySearchPanel.vue'
import { createGallerySearchState, inspirationRequestOptions, type GallerySearchState } from '../../gallerySearch'
import InspirationPickerImage from './InspirationPickerImage.vue'

const props = defineProps<{
  modelValue: boolean
  /** 点击图片 + 后的实际添加动作；返回 false 表示未添加（如达到上限），选择器不标记、不播放飞入。 */
  add: (item: InspirationRecord) => boolean | void | Promise<boolean | void>
  /** 当前策划已引用的灵感图 id；打开时即显示为已添加，避免重复插入。 */
  existingIds?: string[]
}>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
const { t } = useI18n({ useScope: 'global' })
const route = useRoute()
const router = useRouter()
const search = ref<GallerySearchState>(createGallerySearchState())
const query = computed({ get: () => search.value.query, set: value => { search.value = { ...search.value, query: value } } })
const tags = ref<TagRecord[]>([])
const tagsLoading = ref(false)
const items = ref<InspirationRecord[]>([])
const page = ref(1)
const pageSize = 24
const total = ref(0)
const loading = ref(false)
const addedIds = ref<string[]>([])
const addingIds = ref<string[]>([])
const flyTarget = ref<HTMLElement | null>(null)
let requestVersion = 0
let tagsVersion = 0
let searchTimer: number | undefined
let suppressSearchWatch = false

function itemName(item: InspirationRecord): string {
  return item.file_name || item.tag_names?.join(' · ') || t('projects.pickerImageFallback')
}
function isAdded(item: InspirationRecord): boolean {
  return Boolean(props.existingIds?.includes(item.business_id)) || addedIds.value.includes(item.business_id)
}
function isAdding(item: InspirationRecord): boolean {
  return addingIds.value.includes(item.business_id)
}

/** 按当前搜索、色系/标签/人数条件请求灵感图分页；条件与文本 AND，选中有效色系时按相近色排序。 */
async function load(targetPage = page.value): Promise<void> {
  const version = ++requestVersion
  loading.value = true
  try {
    const result = await api.inspirations(targetPage, pageSize, inspirationRequestOptions(search.value, 'created_desc'))
    if (version !== requestVersion) return
    items.value = result.items
    page.value = result.page
    total.value = result.total
  } catch { if (version === requestVersion) ElMessage.error(t('projects.pickerLoadError')) }
  finally { if (version === requestVersion) loading.value = false }
}

/** 标签获取失败不阻塞图片浏览；色系与人数条件仍可使用。 */
async function loadTags(): Promise<void> {
  const version = ++tagsVersion
  tagsLoading.value = true
  try {
    const collected: TagRecord[] = []
    let nextPage = 1
    while (version === tagsVersion) {
      const result = await api.tags(nextPage, 100)
      collected.push(...result.items)
      if (!result.items.length || collected.length >= result.total) break
      nextPage += 1
    }
    if (version === tagsVersion) tags.value = Array.from(new Map(collected.map(tag => [tag.business_id, tag])).values())
  } catch { if (version === tagsVersion) tags.value = [] }
  finally { if (version === tagsVersion) tagsLoading.value = false }
}

/** 文本或条件变化后短暂合并连续输入，回到第一页重新查询。 */
function scheduleReload(): void {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    searchTimer = undefined
    if (!props.modelValue) return
    page.value = 1
    void load(1)
  }, 220)
}

function changePage(delta: number): void {
  if (loading.value) return
  const next = page.value + delta
  if (next < 1 || (next - 1) * pageSize >= total.value) return
  page.value = next
  void load(next)
}

/** 点击图片其他区域进入原有灵感图详情浏览：复用锚点编辑与长按保存/删除，返回时回到当前策划。 */
function browse(item: InspirationRecord): void {
  emit('update:modelValue', false)
  const returnTo = route.fullPath
  const safeReturn = returnTo.startsWith('/projects/') && !returnTo.includes('//') && !returnTo.includes('..') ? returnTo : ''
  void router.push({ path: `/inspirations/${encodeURIComponent(item.business_id)}`, query: safeReturn ? { returnTo: safeReturn } : {} })
}

/** 照片缩略图从卡片飞入底部“本次已添加”计数控件；减少动态效果时只更新计数。 */
function playFlyIn(start: DOMRect | null, imageSrc: string): void {
  const target = flyTarget.value
  if (!target) return
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const canAnimate = typeof target.animate === 'function' && !reduceMotion
  if (canAnimate) target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
  if (!start || !canAnimate) return
  const end = target.getBoundingClientRect()
  if (!end.width || !end.height || !start.width || !start.height) return
  const clone = document.createElement('div')
  clone.setAttribute('aria-hidden', 'true')
  Object.assign(clone.style, {
    position: 'fixed', left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px`, height: `${start.height}px`,
    overflow: 'hidden', borderRadius: '14px', zIndex: '4000', pointerEvents: 'none',
    background: 'var(--surface-muted)', boxShadow: '0 10px 28px rgb(0 0 0 / 24%)',
  })
  if (imageSrc) {
    const image = document.createElement('img')
    image.src = imageSrc
    image.alt = ''
    Object.assign(image.style, { display: 'block', width: '100%', height: '100%', objectFit: 'cover' })
    clone.append(image)
  }
  document.body.append(clone)
  const dx = end.left + end.width / 2 - (start.left + start.width / 2)
  const dy = end.top + end.height / 2 - (start.top + start.height / 2)
  const scale = Math.max(.12, Math.min(.5, end.height / start.height))
  const animation = clone.animate([
    { transform: 'translate(0px, 0px) scale(1)', opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: .35 },
  ], { duration: 440, easing: 'cubic-bezier(.2, .75, .2, 1)' })
  animation.finished.then(() => clone.remove()).catch(() => clone.remove())
}

/** 只有 + 才把照片加入策划：等待父页面成功后标记已添加、更新计数并播放飞入；选择器保持打开可继续选图。 */
async function handleAdd(item: InspirationRecord, event: MouseEvent): Promise<void> {
  const trigger = event.currentTarget as HTMLElement | null
  if (isAdded(item) || isAdding(item)) return
  const card = trigger?.closest('.inspiration-picker-card') as HTMLElement | null
  const start = card?.getBoundingClientRect() ?? null
  const imageSrc = card?.querySelector('img')?.getAttribute('src') || ''
  addingIds.value = [...addingIds.value, item.business_id]
  try {
    const result = await props.add(item)
    if (result === false) return
    addedIds.value = [...addedIds.value, item.business_id]
    playFlyIn(start, imageSrc)
  } catch { /* 父页面负责展示添加失败反馈，选择器不标记已添加。 */ }
  finally { addingIds.value = addingIds.value.filter(id => id !== item.business_id) }
}

watch(search, () => {
  if (!props.modelValue || suppressSearchWatch) return
  scheduleReload()
}, { deep: true })

watch(() => props.modelValue, open => {
  requestVersion += 1
  tagsVersion += 1
  if (searchTimer !== undefined) { window.clearTimeout(searchTimer); searchTimer = undefined }
  if (open) {
    suppressSearchWatch = true
    search.value = createGallerySearchState()
    addedIds.value = []
    addingIds.value = []
    items.value = []
    total.value = 0
    page.value = 1
    loading.value = false
    void nextTick(() => { suppressSearchWatch = false })
    void load(1)
    void loadTags()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  requestVersion += 1
  tagsVersion += 1
  if (searchTimer !== undefined) window.clearTimeout(searchTimer)
})
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    class="inspiration-picker-dialog"
    width="min(760px, calc(100vw - 24px))"
    top="2vh"
    :title="t('projects.pickerTitle')"
    destroy-on-close
    @close="emit('update:modelValue', false)"
  >
    <div class="inspiration-picker-toolbar">
      <el-input v-model="query" clearable :placeholder="t('projects.pickerSearch')" :aria-label="t('projects.pickerSearch')">
        <template #prefix><el-icon aria-hidden="true"><Search /></el-icon></template>
      </el-input>
    </div>

    <!-- 复用灵感库首页的色系/标签/人数条件面板；搜索框仍使用选择器自己的顶部输入。 -->
    <GallerySearchPanel v-model="search" :tags="tags" :tags-loading="tagsLoading" hide-search />

    <div v-if="loading && !items.length" class="picker-state" role="status">{{ t('common.loading') }}</div>
    <div v-else-if="items.length" class="inspiration-picker-grid" :class="{ 'is-loading': loading }" :aria-busy="loading">
      <article v-for="item in items" :key="item.business_id" class="inspiration-picker-card" :class="{ 'is-added': isAdded(item) }">
        <button
          type="button"
          class="inspiration-picker-browse"
          :aria-label="t('projects.pickerBrowse', { name: itemName(item) })"
          :title="t('projects.pickerBrowse', { name: itemName(item) })"
          @click="browse(item)"
        >
          <InspirationPickerImage :storekey="item.image_key" :label="itemName(item)" fill />
        </button>
        <button
          type="button"
          class="inspiration-picker-add"
          :class="{ 'is-added': isAdded(item), 'is-adding': isAdding(item) }"
          :aria-label="isAdded(item) ? t('projects.pickerAdded') : t('projects.pickerAdd')"
          :aria-disabled="isAdded(item) || isAdding(item)"
          :title="isAdded(item) ? t('projects.pickerAdded') : t('projects.pickerAdd')"
          @click.stop="handleAdd(item, $event)"
        >
          <el-icon v-if="isAdding(item)" class="is-loading" aria-hidden="true"><Loading /></el-icon>
          <el-icon v-else-if="isAdded(item)" aria-hidden="true"><Check /></el-icon>
          <el-icon v-else aria-hidden="true"><Plus /></el-icon>
        </button>
      </article>
    </div>
    <div v-else class="picker-state">{{ t('projects.pickerEmpty') }}</div>

    <template #footer>
      <div class="picker-footer">
        <span class="picker-pagination-info">{{ total }} / {{ page }} {{ t('projects.select') }}</span>
        <div class="picker-footer-end">
          <div class="picker-pagination">
            <el-button :icon="ArrowLeft" :title="t('projects.viewer.previous')" :aria-label="t('projects.viewer.previous')" :disabled="loading || page <= 1" @click="changePage(-1)" />
            <el-button :icon="ArrowRight" :title="t('projects.viewer.next')" :aria-label="t('projects.viewer.next')" :disabled="loading || page * pageSize >= total" @click="changePage(1)" />
          </div>
          <!-- 计数位于页脚最右侧：加号飞入动画的落点就是屏幕右下角；翻页箭头紧随列表信息之后。 -->
          <span ref="flyTarget" class="picker-added" :class="{ 'is-active': addedIds.length > 0 }" role="status" aria-live="polite">
            <el-icon aria-hidden="true"><PictureFilled /></el-icon>
            <span>{{ t('projects.pickerAddedCount', { count: addedIds.length }) }}</span>
          </span>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
/* 界面表面与控件使用全局主题令牌；图片、文档和用户自选封面颜色保持原数据。 */
/* el-dialog 通过 overlay 渲染且根节点不继承作用域属性，弹窗外壳与 header/body/footer 必须用 :global 才能覆盖 Element Plus 与全站移动端底部面板规则。 */
:global(.inspiration-picker-dialog) { display: flex; flex-direction: column; max-height: calc(100dvh - 16px); margin-bottom: 0; padding: 0 !important; overflow: hidden; }
:global(.inspiration-picker-dialog .el-dialog__header) { flex: 0 0 auto; margin-right: 0; padding: 12px 48px 8px 16px; }
:global(.inspiration-picker-dialog .el-dialog__title) { font-size: 17px; font-weight: 650; letter-spacing: -.02em; }
:global(.inspiration-picker-dialog .el-dialog__headerbtn) { top: 4px; right: 4px; width: 44px; height: 44px; }
:global(.inspiration-picker-dialog .el-dialog__body) { flex: 1 1 auto; min-height: 0; max-height: none; padding: 0 16px 8px; overflow-y: auto; }
:global(.inspiration-picker-dialog .el-dialog__footer) { flex: 0 0 auto; padding: 8px 16px 12px; }
.inspiration-picker-toolbar { display: flex; align-items: center; gap: 12px; }
.inspiration-picker-toolbar .el-input { flex: 1; }
.inspiration-picker-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; margin-top: 8px; padding: 2px 0 4px; }
.inspiration-picker-grid.is-loading { opacity: .65; pointer-events: none; }
.inspiration-picker-card { position: relative; min-width: 0; aspect-ratio: 1; overflow: hidden; border: 1px solid var(--line); border-radius: 14px; background: var(--surface-muted); }
.inspiration-picker-card:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--line)); }
.inspiration-picker-browse { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; cursor: pointer; }
.inspiration-picker-browse:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; border-radius: 13px; }
/* 每张图片最下方悬浮的半透明白色加号；只有它执行加入策划，其余位置点击都是浏览。 */
.inspiration-picker-add {
  position: absolute; bottom: 8px; left: 50%; display: grid; width: 36px; height: 36px; place-items: center; padding: 0;
  border: 1px solid rgb(255 255 255 / 52%); border-radius: 50%; background: rgb(255 255 255 / 22%); color: rgb(255 255 255 / 94%);
  font-size: 18px; cursor: pointer; transform: translateX(-50%); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 2px 10px rgb(0 0 0 / 22%); transition: background-color .16s ease, transform .16s ease;
}
.inspiration-picker-add:hover { background: rgb(255 255 255 / 36%); }
.inspiration-picker-add:active { transform: translateX(-50%) scale(.94); }
.inspiration-picker-add.is-added { border-color: rgb(255 255 255 / 72%); background: rgb(255 255 255 / 34%); cursor: default; }
.inspiration-picker-add.is-adding { cursor: wait; }
.inspiration-picker-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.inspiration-picker-add .el-icon.is-loading { animation: picker-spin 1s linear infinite; }
.picker-state { display: grid; min-height: 170px; place-items: center; color: var(--muted); }
.picker-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 12px; }
.picker-pagination-info { white-space: nowrap; }
.picker-footer-end { display: flex; min-width: 0; align-items: center; gap: 8px; }
.picker-added { display: inline-flex; min-height: 28px; align-items: center; gap: 4px; padding: 0 10px; border-radius: 999px; background: var(--surface-soft); color: var(--muted); font-size: 12px; white-space: nowrap; transform-origin: center; }
.picker-added.is-active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.picker-added .el-icon { font-size: 14px; }
.picker-pagination { display: flex; align-items: center; gap: 4px; }
@keyframes picker-spin { to { transform: rotate(360deg); } }
@media (max-width: 768px) {
  /* 移动端全局对话框为底部弹出且高度随内容收缩；选择器改为近乎满屏高的面板，标题才能贴近屏幕顶部。 */
  :global(.inspiration-picker-dialog) { height: calc(100dvh - 8px) !important; max-height: calc(100dvh - 8px) !important; }
  :global(.inspiration-picker-dialog .el-dialog__header) { padding: calc(10px + env(safe-area-inset-top)) 48px 6px 16px; }
  :global(.inspiration-picker-dialog .el-dialog__body) { max-height: none; padding: 0 12px 6px; }
  :global(.inspiration-picker-dialog .el-dialog__footer) { padding: 8px 12px calc(12px + env(safe-area-inset-bottom)); }
  .inspiration-picker-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .inspiration-picker-add { width: 34px; height: 34px; bottom: 7px; }
  .picker-footer :deep(.el-button) { min-width: 40px; min-height: 40px; }
  .picker-added { min-height: 28px; padding: 0 8px; }
}
@media (max-width: 380px) {
  .picker-footer { flex-wrap: wrap; }
  .picker-footer-end { width: 100%; justify-content: space-between; }
}
@media (prefers-reduced-motion: reduce) {
  .inspiration-picker-add { transition: none; }
}
</style>
