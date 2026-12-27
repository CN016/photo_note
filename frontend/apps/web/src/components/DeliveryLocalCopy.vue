<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FolderOpened } from '@element-plus/icons-vue'
import type { DeliveryPhoto } from '../api/delivery'
import { windowsOriginals, type OriginalScan } from '../../../../packages/platform-adapters'
import { matchPairs, type MatchRow } from '../delivery/localMatch'

const props = defineProps<{ photos: DeliveryPhoto[] }>()
const open = defineModel<boolean>({ required: true })
const { t, locale } = useI18n()
const tr = (key: string, values: Record<string, string | number> = {}) => t('localCopy.' + key, values)
const number = (n: number) => new Intl.NumberFormat(locale.value).format(n)

const source = shallowRef<OriginalScan>()
const rows = ref<MatchRow[]>([])
const outcomes = ref(new Map<number,'copied'|'skipped'|'failed'>())
const busy = ref<''|'scan'|'copy'>('')
const stopping = ref(false)
const message = ref('')
const page = ref(1)
const issuesOnly = ref(false)
const done = ref(0)
const total = ref(0)
const pageSize = 20
let session = ''
let timer: ReturnType<typeof setInterval> | undefined

/** 分页只渲染当前匹配项，数千张原片也不创建成千上万个下拉框。 */
const unresolved = (row: MatchRow) => row.candidates.length > 1 && row.chosen == null
const ambiguous = computed(() => rows.value.filter(unresolved).length)
const missing = computed(() => rows.value.filter(row => !row.candidates.length).length)
const filtered = computed(() => issuesOnly.value ? rows.value.filter(row => row.candidates.length !== 1) : rows.value)
const preview = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(issuesOnly, () => { page.value = 1 })

/** 一个本机文件可能被多个预览图命中。本轮去重，重试时跳过已完成和已存在的项目。 */
const pending = computed(() => Array.from(new Set(rows.value.flatMap(({ chosen }) => {
  if (chosen == null || chosen < 0) return []
  const outcome = outcomes.value.get(chosen)
  return outcome !== 'copied' && outcome !== 'skipped' ? [chosen] : []
}))))
const estimate = computed(() => {
  const size = pending.value.reduce((sum, i) => sum + (source.value?.files[i]?.bytes || 0), 0)
  const unit = size >= 1e9 ? 'gigabyte' : size >= 1e6 ? 'megabyte' : 'kilobyte'
  const scale = unit === 'gigabyte' ? 1e9 : unit === 'megabyte' ? 1e6 : 1e3
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit, maximumFractionDigits: 2 }).format(size / scale)
})
const summary = computed(() => {
  const counts = { copied: 0, skipped: 0, failed: 0 }
  for (const status of outcomes.value.values()) counts[status]++
  return tr('result', { copied: number(counts.copied), skipped: number(counts.skipped), failed: number(counts.failed) })
})

/** 只展示稳定错误类型，避免把本地绝对路径或宿主异常原文带到网页。 */
function showError(error: unknown) {
  const errors = ['folder','expired','selection','cancelled','busy','overlap','tooMany']
  message.value = typeof error === 'string' && errors.includes(error) ? error : 'error'
}
function release() {
  if (session) void windowsOriginals.stop(session, true).catch(() => {})
  session = ''
  clearInterval(timer)
  busy.value = ''
  stopping.value = false
  message.value = ''
  rows.value = []
  outcomes.value.clear()
  source.value = undefined
  page.value = 1
  issuesOnly.value = false
}

/** 迟到的进度、失败和结果不能落入下一任务。切换选片清单时关闭旧会话。 */
function start(action: 'scan' | 'copy') {
  done.value = 0
  busy.value = action
  message.value = ''
  const current = session
  let polling = false
  timer = setInterval(async () => {
    if (polling) return
    polling = true
    try {
      const count = await windowsOriginals.progress(current)
      if (session === current && busy.value === action) done.value = count
    } catch { /* 选择器尚未完成初始化时，最终操作负责展示失败原因。 */ }
    finally { polling = false }
  }, 250)
  return current
}
function finish(current: string) {
  if (current !== session) return
  clearInterval(timer)
  busy.value = ''
  stopping.value = false
}
async function scan() {
  if (busy.value) return
  release()
  session = crypto.randomUUID()
  const current = start('scan')
  const photos = props.photos.map(({business_id, filename, group_name}) => ({business_id, filename, group_name}))
  try {
    const result = await windowsOriginals.scan(current, photos.map(photo => photo.filename), locale.value === 'en-US')
    if (current !== session) return
    source.value = result
    rows.value = matchPairs(photos, result.files)
  } catch (error) { if (session === current) showError(error) }
  finally { finish(current) }
}
async function copy() {
  if (busy.value || !pending.value.length || ambiguous.value) return
  const current = start('copy')
  const ids = [...pending.value]
  total.value = ids.length
  try {
    const result = await windowsOriginals.copy(current, ids, locale.value === 'en-US')
    if (session !== current) return
    for (const status of ['copied','skipped','failed'] as const) {
      for (const id of result[status]) outcomes.value.set(id, status)
    }
    if (result.cancelled) message.value = 'cancelled'
  } catch (error) { if (session === current) showError(error) }
  finally { finish(current) }
}
async function cancel() {
  const current = session
  stopping.value = true
  try { await windowsOriginals.stop(current, false) }
  catch (error) { if (session === current) { stopping.value = false; showError(error) } }
}

watch(open, value => { if (value) void scan(); else release() }, { immediate: true })
watch(() => props.photos.map(p => p.business_id).join(','), () => { if (open.value) open.value = false })
onBeforeUnmount(release)
</script>

<template>
  <el-dialog v-model="open" width="min(820px,94vw)" :title="tr('title')" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy">
    <div class="originals">
      <div v-if="busy" role="status" aria-live="polite">
        {{ stopping ? tr('stopping') : busy === 'scan' ? tr('scanning', { n: number(done) }) : tr('copying', { n: number(done), total: number(total) }) }}
        <el-progress v-if="busy === 'copy'" :percentage="Math.min(100, Math.round(done / total * 100))" />
      </div>
      <p v-if="message" role="alert">{{ tr(message) }}</p>
      <p v-if="outcomes.size" role="status">{{ summary }}</p>
      <template v-if="source">
        <div class="originals-summary">
          <strong>{{ tr('preview', { files: number(pending.length), size: estimate }) }}</strong>
          <span>{{ tr('issues', { ambiguous: number(ambiguous), missing: number(missing) }) }}</span>
        </div>
        <span v-if="source.unreadable">{{ tr('unreadable', { n: number(source.unreadable) }) }}</span>
        <el-checkbox v-if="rows.some(row => row.candidates.length !== 1)" v-model="issuesOnly">{{ tr('filter') }}</el-checkbox>
        <div class="originals-list" :key="page">
          <div v-for="row in preview" :key="row.key" class="originals-row">
            <span>{{ [row.photo.group_name, row.photo.filename].filter(Boolean).join(' / ') }}</span>
            <strong>{{ tr(row.raw ? 'raw' : 'jpg') }}</strong>
            <span v-if="!row.candidates.length">{{ tr('missing') }}</span>
            <span v-else-if="row.candidates.length === 1">{{ source.files[row.candidates[0]!]!.name }}</span>
            <el-select v-else v-model="row.chosen" :disabled="!!busy || !!outcomes.size" :placeholder="tr('resolve')" :aria-label="row.photo.filename + ' ' + tr(row.raw ? 'raw' : 'jpg')">
              <el-option :value="-1" :label="tr('skip')"/>
              <el-option v-for="i in row.candidates" :key="i" :value="i" :label="source.files[i]!.name"/>
            </el-select>
            <span v-if="row.chosen != null && outcomes.has(row.chosen)">{{ tr(outcomes.get(row.chosen)!) }}</span>
          </div>
        </div>
        <el-pagination v-if="filtered.length > pageSize" v-model:current-page="page" :aria-label="tr('pagination')" :total="filtered.length" :page-size="pageSize" layout="prev,pager,next"/>
      </template>
    </div>
    <template #footer>
      <el-button v-if="busy" :disabled="stopping" @click="cancel">{{ tr('cancel') }}</el-button>
      <template v-else>
        <el-button @click="open = false">{{ tr('close') }}</el-button>
        <el-button :icon="FolderOpened" @click="scan">{{ tr('scan') }}</el-button>
        <el-button v-if="source" type="primary" :disabled="!!ambiguous || !pending.length" @click="copy">{{ tr(outcomes.size ? 'retry' : 'copy') }}</el-button>
      </template>
    </template>
  </el-dialog>
</template>

<style scoped>
.originals { display: grid; gap: 12px; min-width: 0; }
.originals-summary { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.originals p { margin: 0; }
.originals-list { overflow-y: auto; max-height: 42vh; }
.originals-row { display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) 42px minmax(0, 1.6fr) auto; gap: 8px; min-height: 44px; border-bottom: 1px solid var(--el-border-color-lighter); overflow-wrap: anywhere; }
</style>
