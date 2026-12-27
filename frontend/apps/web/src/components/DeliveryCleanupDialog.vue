<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Download, FolderOpened, Delete } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { DeliveryPhoto, DeliveryRound } from '../api/delivery'
import { exportFile } from '../platform'
import { lowStarCSV, lowStarPhotos } from '../delivery/rating'
import { pickLocalDirectory, planLocalCleanup, removeLocalFiles, scanLocalDirectory, supportsLocalCleanup, type CleanupPlan, type LocalDirectoryHandle, type LocalFileEntry } from '../delivery/localCleanup'

/** 低星清理只处理未发布、未关联的原件。平台与本机删除独立确认，原始 RAW 默认保留。 */
const props = defineProps<{ taskId: string; photos: DeliveryPhoto[]; rounds: DeliveryRound[] }>()
const emit = defineEmits<{ exportZip: [ids: string[]]; purged: [count: number] }>()
const open = defineModel<boolean>('modelValue', { default: false })
const { t, locale } = useI18n()
const tr = (key: string, args: Record<string, string | number> = {}) => t(`delivery.${key}`, args)

const supported = supportsLocalCleanup()
const exportMax = ref<1 | 2>(1)
const localDir = shallowRef<LocalDirectoryHandle>()
const entries = ref<LocalFileEntry[]>([])
const truncated = ref(false)
const scanning = ref(false)
const localBusy = ref(false)
const platformBusy = ref(false)
const deleteRaw = ref(false)
const locked = computed(() => scanning.value || localBusy.value || platformBusy.value)

const inRound = computed(() => new Set((props.rounds || []).flatMap(round => round.photo_ids)))
const linked = computed(() => new Set((props.photos || []).filter(photo => photo.kind === 'final' && photo.source_id).map(photo => photo.source_id!)))
const lowStar = computed(() => (props.photos || []).filter(photo => photo.kind === 'proof' && (Number(photo.rating) || 0) >= 1 && (Number(photo.rating) || 0) <= exportMax.value))
const eligible = computed(() => lowStar.value.filter(photo => !inRound.value.has(photo.business_id) && !linked.value.has(photo.business_id)))
const blocked = computed(() => lowStar.value.length - eligible.value.length)
const eligibleBytes = computed(() => eligible.value.reduce((sum, photo) => sum + (Number(photo.bytes) || 0), 0))
const lowPhotos = computed(() => lowStarPhotos(props.photos || [], exportMax.value))
/** 选中文件夹中只有一个同名文件，云端却存在受保护同名底片时，不能据此推断可删。 */
function safePlan(photos: DeliveryPhoto[], rounds: DeliveryRound[], files: LocalFileEntry[]) {
  const protectedIDs = new Set(rounds.flatMap(round => round.photo_ids))
  const stems = new Set<string>()
  const key = (filename:string) => filename.normalize('NFC').toLowerCase().replace(/\.[^.]+$/,'')
  for(const photo of photos)if(photo.source_id)protectedIDs.add(photo.source_id)
  const candidates = photos.filter(photo=>{
    if(photo.kind!=='proof')return false
    if(photo.rating>=1&&photo.rating<=exportMax.value&&!protectedIDs.has(photo.business_id))return true
    stems.add(key(photo.filename))
    return false
  })
  return planLocalCleanup(candidates.filter(p=>!stems.has(key(p.filename))),files,exportMax.value)
}
const plan = computed<CleanupPlan>(() => safePlan(props.photos,props.rounds,entries.value))
const targets = (value:CleanupPlan) => value.items.flatMap(item=>item.original?[item.original.path,...(deleteRaw.value?item.raws.map(raw=>raw.path):[])]:[]).sort()
const rawCount = computed(() => plan.value.items.reduce((sum, item) => sum + item.raws.length, 0))
const targetFiles = computed(() => plan.value.matched + (deleteRaw.value ? rawCount.value : 0))

watch(open, value => {
  if (!value) return
  exportMax.value = 1
  entries.value = []
  truncated.value = false
  deleteRaw.value = false
  localDir.value = undefined
})

/** 字节数只用于本地提示，使用当前语言格式化。 */
function formatSize(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = Number(bytes) || 0
  let index = 0
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++ }
  return `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(value)} ${units[index]}`
}

async function chooseFolder() {
  if (!supported) return
  entries.value=[]
  truncated.value=true
  try {
    const handle = localDir.value || await pickLocalDirectory()
    if (!handle) return
    localDir.value = handle
    scanning.value = true
    const result = await scanLocalDirectory(handle)
    entries.value = result.entries
    truncated.value = result.truncated
    if (!result.entries.length) ElMessage.info(tr('cleanupMissing', { count: eligible.value.length }))
  } catch {
    ElMessage.error(tr('cleanupLocalError'))
  } finally {
    scanning.value = false
  }
}

/** 二次检查服务器当前星级和发布、精修关联，以及确认过的本机清单，避免操作过期结果。 */
async function deleteLocal() {
  if (!localDir.value || !plan.value.matched || locked.value || truncated.value) return
  const confirmed = JSON.stringify(targets(plan.value))
  const count = targetFiles.value
  if (!count) return
  try {
    await ElMessageBox.confirm(tr('cleanupConfirmLocal', { count }), tr('confirm'), { confirmButtonText: tr('confirm'), cancelButtonText: tr('cancel'), type: 'warning' })
  } catch { return }
  localBusy.value = true
  try {
    const fresh=await api.deliveryGet(props.taskId)
    if(!open.value||fresh.task.status!=='active'||JSON.stringify(targets(safePlan(fresh.photos,fresh.rounds,entries.value)))!==confirmed){
      ElMessage.error(tr('stateChanged'))
      return
    }
    const result = await removeLocalFiles(localDir.value, plan.value, { deleteOriginals: true, deleteRaw: deleteRaw.value })
    ElMessage.success(tr('cleanupLocalDone', { originals: result.originals, raws: result.raws }))
    if (result.failed.length) ElMessage.error(tr('cleanupLocalFailed', { count: result.failed.length }))
    await chooseFolder()
  } catch {
    ElMessage.error(tr('cleanupLocalError'))
  } finally {
    localBusy.value = false
  }
}

/** 平台删除不可恢复，成功后才通知父组件刷新，避免页面继续显示已删除缩略图。 */
async function purgePlatform() {
  const ids = eligible.value.map(photo => photo.business_id)
  if (!ids.length || platformBusy.value) return
  try {
    await ElMessageBox.confirm(tr('cleanupConfirmPlatform', { count: ids.length }), tr('confirm'), { confirmButtonText: tr('confirm'), cancelButtonText: tr('cancel'), type: 'warning' })
  } catch { return }
  platformBusy.value = true
  try {
    const result = await api.deliveryPurge(props.taskId, ids, exportMax.value)
    ElMessage.success(tr('cleanupPlatformDone', { count: result.deleted }))
    emit('purged', result.deleted)
  } catch {
    ElMessage.error(tr('purgeError'))
  } finally {
    platformBusy.value = false
  }
}

async function exportList() {
  try { await exportFile(new Blob([lowStarCSV(lowPhotos.value)], { type: 'text/csv;charset=utf-8' }), 'low-rated.csv') } catch { ElMessage.error(tr('downloadError')) }
}

function exportZip() {
  const ids = lowPhotos.value.map(photo => photo.business_id)
  if (!ids.length) return
  emit('exportZip', ids)
}
</script>

<template>
  <el-dialog v-model="open" :title="tr('cleanupTitle')" width="min(760px,95vw)" :close-on-click-modal="false">
    <p class="cleanup-hint">{{ tr('cleanupHint') }}</p>
    <div class="cleanup-summary">
      <strong>{{ tr('cleanupEligible', { count: eligible.length }) }}</strong>
      <span v-if="blocked">{{ tr('cleanupBlocked', { count: blocked }) }}</span>
      <span>{{ tr('cleanupPlatformCount', { count: eligible.length, size: formatSize(eligibleBytes) }) }}</span>
    </div>
    <div class="cleanup-export">
        <el-select v-model="exportMax" :disabled="locked" :aria-label="tr('cleanupExportRange')">
          <el-option :value="1" :label="tr('cleanupOnlyOne')" />
          <el-option :value="2" :label="tr('cleanupOneAndTwo')" />
        </el-select>
        <el-button :icon="Download" :disabled="!lowPhotos.length||locked" @click="exportList">{{ tr('cleanupExportList') }}</el-button>
        <el-button :icon="Download" :disabled="!lowPhotos.length" @click="exportZip">{{ tr('cleanupExportZip') }}</el-button>
      </div>
    <el-empty v-if="!lowStar.length" :description="tr('cleanupNoPhotos')" />
    <template v-else>
      <div class="cleanup-platform">
        <el-button type="danger" plain :icon="Delete" :loading="platformBusy" :disabled="!eligible.length||locked" @click="purgePlatform">{{ tr('cleanupPlatform') }}</el-button>
      </div>
      <section class="cleanup-local">
        <h3>{{ tr('cleanupLocal') }}</h3>
        <p v-if="!supported" class="cleanup-note">{{ tr('cleanupUnsupported') }}</p>
        <template v-else>
          <div class="cleanup-local-actions">
            <el-button :icon="FolderOpened" :disabled="locked" :loading="scanning" @click="chooseFolder">{{ localDir ? tr('cleanupRescan') : tr('cleanupPickFolder') }}</el-button>
            <el-button v-if="localDir" :disabled="locked" @click="localDir=undefined;chooseFolder()">{{ tr('cleanupReselect') }}</el-button>
            <el-checkbox v-model="deleteRaw" :disabled="locked">{{ tr('cleanupDeleteRaw') }}</el-checkbox>
          </div>
          <p v-if="localDir && plan" class="cleanup-note">{{ tr('cleanupLocalSummary', { matched: plan.matched, raws: rawCount }) }}</p>
          <p v-if="localDir && plan" class="cleanup-note">{{ tr('cleanupLocalBytes', { original: formatSize(plan.originalBytes), raw: formatSize(plan.rawBytes) }) }}</p>
          <p v-if="localDir && plan.missing" class="cleanup-note">{{ tr('cleanupMissing', { count: plan.missing }) }}</p>
          <p v-if="localDir && plan.ambiguous" class="cleanup-note">{{ tr('cleanupAmbiguous', { count: plan.ambiguous }) }}</p>
          <p v-if="truncated&&localDir&&!scanning" class="cleanup-note">{{ tr('truncateBlock') }}</p>
          <details v-if="plan.matched&&!truncated"><summary>{{ tr('cleanupReview') }}</summary><p v-for="path in targets(plan)" :key="path" class="cleanup-note">{{ path }}</p></details>
          <el-button type="warning" plain :icon="Delete" :loading="localBusy" :disabled="!plan.matched||truncated||locked" @click="deleteLocal">{{ tr('cleanupDeleteLocal') }}</el-button>
        </template>
      </section>
    </template>
    <template #footer><el-button @click="open = false">{{ tr('cleanupClose') }}</el-button></template>
  </el-dialog>
</template>

<style scoped>
.cleanup-hint,.cleanup-note{color:var(--el-text-color-secondary);font-size:13px;line-height:1.55;overflow-wrap:anywhere}.cleanup-summary{display:flex;gap:14px;flex-wrap:wrap;padding:12px 0;font-size:14px}.cleanup-summary span{color:var(--el-text-color-secondary)}.cleanup-export,.cleanup-local-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0}.cleanup-export .el-select{width:160px}.cleanup-platform{margin:14px 0;padding:14px 0;border-top:1px solid var(--el-border-color-lighter);border-bottom:1px solid var(--el-border-color-lighter)}.cleanup-local h3{margin:8px 0;font-size:16px}.cleanup-local .el-button{margin-top:8px}
</style>
