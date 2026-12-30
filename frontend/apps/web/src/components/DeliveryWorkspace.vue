<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Upload, Download, Search, Setting, Share, Picture, Plus, MoreFilled, ArrowLeft, ArrowRight, Filter, Folder, Refresh, Document, Select, ChatDotRound, Star, StarFilled } from '@element-plus/icons-vue'
import QRCode from 'qrcode'
import { api } from '../api/client'
import { ApiError } from '../api/types'
import type { DeliveryTask, DeliveryDetail, DeliveryPhoto, DeliverySettings } from '../api/delivery'
import { exportFile } from '../platform'
import { isAndroid, isWindowsPC, MAX_NATIVE_EXPORT_BYTES } from '../../../../packages/platform-adapters'
import { portfolioPublicBase } from '../views/portfolioPublicBase'
import { csvCell, matchOriginals, selectionCSV } from '../delivery/matching'
import { localOriginalZip } from '../delivery/localZip'
import { ratingCounts } from '../delivery/rating'
import { canSubmitCount, noteText, settingsForm, roundProofs, publishedFinals, exportParts } from '../delivery/workflow'
import { deliveryPrefill } from '../projects/workflowPresentation'
import { loadDeliveryImage } from '../images/detailImages'
import DeliveryLocalCopy from './DeliveryLocalCopy.vue'
import type { DeliveryRevision } from '../api/delivery'
import { sortShootingOrder } from '../delivery/ordering'
import { detectHorizontalSwipe, type SwipePoint } from '../delivery/swipe'
import { DEFAULT_UPLOAD_CONCURRENCY, runUploadPool } from '../delivery/uploadQueue'
import DeliveryImage from './DeliveryImage.vue'
import DeliveryMenu from './DeliveryMenu.vue'
import DeliveryGallery from './DeliveryGallery.vue'
import DeliveryStars from './DeliveryStars.vue'
import DeliveryCleanupDialog from './DeliveryCleanupDialog.vue'
import LanguageSwitcher from './LanguageSwitcher.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'

const props=defineProps<{namespace:string;public?:boolean}>()
const {t,locale}=useI18n();const tr=(key:string,args:Record<string,string|number>={})=>t(`${props.namespace}.${key}`,args)
const route=useRoute();const router=useRouter()
const id=computed(()=>String(route.params.id||''));const token=computed(()=>String(route.params.token||''))
const tasks=ref<DeliveryTask[]>([]);const detail=ref<DeliveryDetail>();const loading=ref(false);const busy=ref(false);const error=ref('');const code=ref('');const unlocked=ref(false)
const tab=ref('upload');const search=ref('');const taskFilter=ref('');const photoFilter=ref('');const page=ref(1);const group=ref('');const checked=ref<string[]>([])
const selected=ref<string[]>([]);const notes=ref<Record<string,string>>({});const dirty=ref(false);const saving=ref(false);const saveError=ref(false)
const clientRatings=ref<Record<string,number>>({});const downloadStars=ref<number[]>([4])
const preloadWanted=ref<string[]>([]);const preloadSkipped=ref<string[]>([]);const preloadVersion=ref(0);const preloadDirty=ref(false);const preloadSaving=ref(false);const preloadError=ref(false)
const cleanupOpen=ref(false);const pendingRatings=new Map<string,number>();const ratingSaving=ref(false)
const ratingFailed=ref(false)
const exportProgress=ref('');const syncAt=ref<Date|null>(null);const syncing=ref(false);const syncFailed=ref(false);
const settingsOpen=ref(false);const shareOpen=ref(false);const historyOpen=ref(false);const link=ref('');const qr=ref('');const createMode=ref(false)
const directoryPicker=ref<HTMLInputElement>();const picker=ref<HTMLInputElement>();const localPicker=ref<HTMLInputElement>();const uploadKind=ref<'proof'|'final'>('proof')
const queue=ref<{file:File;status:string;kind:'proof'|'final';group:string;revision?:string;uploadID?:string;error?:string;attempts?:number;networkError?:boolean}[]>([]);const cancelled=ref(false);const uploading=ref(false);const uploadControllers=new Set<AbortController>()
const viewer=ref<DeliveryPhoto>();const matchOpen=ref(false);const matches=ref<ReturnType<typeof matchOriginals>>([])
const form=ref<DeliverySettings>(settingsForm())
let draftKey='';let generation=0;let readGeneration=0;let timer:ReturnType<typeof setTimeout>|undefined;let preloadTimer:ReturnType<typeof setTimeout>|undefined;let ratingTimer:ReturnType<typeof setTimeout>|undefined;let syncTimer:ReturnType<typeof setInterval>|undefined;let disposed=false
let planningCreateHandled=false

const assigningGroup=ref('')
const batchMode=ref(false)
const copyOpen=ref(false)
const projectID=computed(()=>typeof route.query.project_id==='string'?route.query.project_id:'')
const feedback=ref<Record<string,string>>({})
const showVersions=ref(false)
const viewerStage=ref<HTMLElement>()
const viewerIndex=computed(()=>photos.value.findIndex(item=>item.business_id===viewer.value?.business_id))
const clock=ref(Date.now())
const clockTimer=setInterval(()=>{clock.value=Date.now()},1000)
const saveConflict=ref(false)
const submitting=ref(false)
const accessNeeded=ref(false)
const savedDraftRound=ref(0)
const revisionFile=ref<HTMLInputElement>()
const revisionTicket=ref('')
const activeTask=computed(()=>task.value?.status==='active')
const blocked=computed(()=>busy.value||uploading.value||loading.value)
const isWindows=isWindowsPC()
/** 采用服务端版本前必须重新读取成功；失败仍保留当前页草稿。 */
async function adoptServerSelection(){
 if(!await ask(tr('discardDraft')) || !await load(false))return
 takeSelection()
 removeDraft()
}
function takeSelection(){
 selected.value=[...(round.value?.selected_ids||[])]
 notes.value={...(round.value?.notes||{})}
 applyClientRatings()
 savedDraftRound.value=round.value?.number||0
 dirty.value=false
 saveError.value=false
 saveConflict.value=false
}
function removeDraft(){
 try{if(draftKey)sessionStorage.removeItem(draftKey)}catch{/* 禁用存储时仍可在内存选片。 */}
}
const task=computed(()=>detail.value?.task)
const round=computed(()=>detail.value?.rounds.find(r=>r.number===task.value?.current_round))
const notPublished=computed(()=>props.public&&!round.value)
const stages=['upload','cull','select','retouch']
const currentStage=computed(()=>task.value?.stage==='delivered'?'retouch':task.value?.stage||'upload')
const filteredTasks=computed(()=>tasks.value.filter(v=>(!taskFilter.value||v.status===taskFilter.value)&&`${v.title} ${v.customer}`.toLocaleLowerCase().includes(search.value.toLocaleLowerCase())))
const allPhotos=computed(()=>detail.value?.photos||[])
const photoMap=computed(()=>new Map(allPhotos.value.map(p=>[p.business_id,p])))
const savedProofs=computed(()=>roundProofs(allPhotos.value,round.value))
const proofPhotos=computed(()=>allPhotos.value.filter(p=>p.kind==='proof'))
const selectedPhotos=computed(()=>sortShootingOrder(savedProofs.value.filter(p=>selected.value.includes(p.business_id))))
const currentFinals=computed(()=>publishedFinals(allPhotos.value))
const drafts=computed(()=>allPhotos.value.filter(p=>p.kind==='final'&&!p.published_batch))
const finals=computed(()=>props.public?currentFinals.value:showVersions.value?allPhotos.value.filter(p=>p.kind==='final'):[...drafts.value,...currentFinals.value])
const finalCount=computed(()=>finals.value.length)
const revisions=computed(()=>detail.value?.revisions||[])
const pendingRevisions=computed(()=>revisions.value.filter(item=>item.status==='pending'))
const canRequest=computed(()=>props.public&&activeTask.value&&task.value?.stage==='delivered'&&task.value?.allow_revision&&!task.value.received_at)
const requests=computed(()=>Object.entries(feedback.value).map(([photo_id,note])=>({photo_id,note:note.trim()})).filter(item=>item.note))
const canReceive=computed(()=>task.value?.stage==='delivered'&&!task.value.received_at&&!pendingRevisions.value.length&&!requests.value.length)
const canDownloadFinal=computed(()=>!props.public||!!(task.value?.allow_download&&(!task.value.allow_revision||task.value.received_at)))
const userRatings=computed(()=>props.public||tab.value==='select')
/** 浏览阶段和业务阶段互不写入，选择视图只按冻结快照及客户自己的星级筛选。 */
const stagePhotos=computed(()=>tab.value==='retouch'?finals.value:userRatings.value?savedProofs.value:proofPhotos.value)
const photos=computed(()=>sortShootingOrder(stagePhotos.value.filter(p=>{
  if(tab.value==='download'&&!downloadStars.value.includes(clientRating(p)))return false
  if(search.value&&!p.filename.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()))return false
  if(group.value&&p.group_name!==group.value)return false
  if(!photoFilter.value)return true
  if(photoFilter.value==='selected')return selected.value.includes(p.business_id)
  if(photoFilter.value==='wanted')return preloadWanted.value.includes(p.business_id)
  if(photoFilter.value==='pending')return pendingRevisions.value.some(item=>item.photo_id===p.business_id)
  if(photoFilter.value==='draft')return !p.published_batch
  return (userRatings.value?clientRating(p):p.rating)===Number(photoFilter.value)
 })))
const visible=computed(()=>photos.value.slice((page.value-1)*60,page.value*60))
const groups=computed(()=>[...new Set(stagePhotos.value.map(p=>p.group_name).filter(Boolean))])
const clientStarCounts=computed(()=>{
 const counts:Record<number,number>={1:0,2:0,3:0,4:0,5:0}
 for(const id of round.value?.photo_ids||[]){
  const value=clientRatings.value[id]||0
  if(value>=1&&value<=5)counts[value]=(counts[value]||0)+1
 }
 return counts
})
const downloadIDs=computed(()=>photos.value.map(p=>p.business_id))
const matchedCount=computed(()=>matches.value.filter(m=>m.file).length)
const expired=computed(()=>!!round.value?.deadline&&Date.parse(round.value.deadline)<=clock.value)
const canSelect=computed(()=>props.public&&round.value?.status==='open'&&activeTask.value&&task.value?.stage==='select'&&!expired.value&&!submitting.value)
const countValid=computed(()=>!!round.value&&canSubmitCount(round.value,selected.value.length))
const availableFinal=computed(()=>(detail.value?.photos||[]).some(p=>p.kind==='final'&&p.published_batch>0))
const missingFinals=computed(()=>selectedPhotos.value.filter(p=>!(detail.value?.photos||[]).some(f=>f.kind==='final'&&f.source_id===p.business_id)))
const starCounts=computed(()=>ratingCounts(detail.value?.photos||[]))
const publishMinRating=computed(()=>task.value?.publish_min_rating||2)
const publishableCount=computed(()=>proofPhotos.value.filter(p=>!p.rating||p.rating>=publishMinRating.value).length)
const preloadRoundNumber=computed(()=>props.public?(round.value?.number||0):0)
const canPreload=computed(()=>props.public?!!round.value&&!!task.value?.allow_original:task.value?.status==='active')
const preloadWantedCount=computed(()=>preloadWanted.value.length)
const cleanupLowStar=computed(()=>proofPhotos.value.filter(p=>(Number(p.rating)||0)>=1&&(Number(p.rating)||0)<=2))
const failedCount=computed(()=>queue.value.filter(item=>item.status==='failed').length)
const queuedCount=computed(()=>queue.value.filter(item=>item.status==='queued').length)
const formatDate=(v:string)=>new Intl.DateTimeFormat(locale.value,{dateStyle:'medium',timeStyle:'short'}).format(new Date(v))
const number=(v:number)=>new Intl.NumberFormat(locale.value).format(v)
watch([search,group,photoFilter,tab,showVersions],()=>{page.value=1;checked.value=[]})
watch(tab,()=>{photoFilter.value='';group.value='';search.value='';batchMode.value=false;viewer.value=undefined})
watch(batchMode,()=>{checked.value=[]})
watch(photos,items=>{page.value=Math.max(1,Math.min(page.value,Math.ceil(items.length/60)))})
watch(viewer,photo=>{
 if(!photo)return
 if(!viewerStage.value)void nextTick(()=>viewerStage.value?.focus())
 const index=viewerIndex.value
 if(index<0)return
 // 仅预取当前图前后相邻的预览，复用公私授权缓存。
 for(const other of [photos.value[index-1],photos.value[index+1]]){
  if(other&&task.value)void loadDeliveryImage(task.value.business_id,other.business_id,token.value,code.value).catch(()=>{})
 }
})
/** 每次路由加载独立代次；公开访问码仅存内存，不写 URL、本地存储或日志。 */
async function load(reset=true){
 const stamp=++readGeneration
 if(reset)loading.value=true
 error.value=''
 try{
  if(props.public||id.value){
   const result=props.public?await api.deliveryPublicGet(token.value,code.value):await api.deliveryGet(id.value)
   if(stamp!==readGeneration||disposed)return false
   detail.value=result
   unlocked.value=true
   accessNeeded.value=false
   if(viewer.value)viewer.value=photoMap.value.get(viewer.value.business_id)
   if(reset){
    tab.value=props.public?(result.task.stage==='delivered'?'retouch':'select'):currentStage.value
    takeSelection()
    applyPreloads()
    if(props.public)await restoreDraft()
    else if(route.query.settings==='1')openSettings()
   }
  }else{
   const result=await api.deliveryList(projectID.value||undefined)
   if(stamp!==readGeneration||disposed)return false
   tasks.value=result.items
   await openPlanningCreate()
  }
  return true
 }catch(e){
  if(stamp!==readGeneration||disposed)return false
  if(props.public&&e instanceof ApiError&&[401,403,404].includes(e.status)){
   accessNeeded.value=e.status===401
   if(!accessNeeded.value||code.value)error.value=tr(accessNeeded.value?'codeError':'accessError')
   unlocked.value=false
   detail.value=undefined
   viewer.value=undefined
  }else error.value=tr(e instanceof ApiError&&e.status===429?'slowDown':'loadError')
  return false
 }finally{if(stamp===readGeneration)loading.value=false}
}
watch(()=>route.fullPath,()=>{
 generation++
 detail.value=undefined
 resetFilters(true);queue.value=[];link.value='';qr.value='';shareOpen.value=false
 unlocked.value=false;planningCreateHandled=false;preloadWanted.value=[];preloadSkipped.value=[];preloadVersion.value=0
 preloadDirty.value=false;preloadError.value=false;code.value='';feedback.value={};viewer.value=undefined
 void load()
},{immediate:true})
function unsaved(){return dirty.value||saving.value||uploading.value||preloadDirty.value||ratingSaving.value||pendingRatings.size>0||requests.value.length>0||queuedCount.value>0}
function beforeUnload(event:BeforeUnloadEvent){if(unsaved()){event.preventDefault();event.returnValue=''}}
window.addEventListener('beforeunload',beforeUnload)
onBeforeUnmount(()=>{
 window.removeEventListener('beforeunload',beforeUnload)
 document.removeEventListener('visibilitychange',onSelectionVisibilityChange)
 window.removeEventListener('online',onUploadOnline)
 clearInterval(clockTimer)
 stopSelectionSync()
 disposed=true;generation++;readGeneration++
 for(const controller of uploadControllers)controller.abort()
 clearTimeout(timer);clearTimeout(ratingTimer);clearTimeout(preloadTimer)
 cancelled.value=true
})
onBeforeRouteLeave(async()=>{
 if(!props.public&&pendingRatings.size)await flushRatings()
 return !unsaved()||await ask(tr('leaveWarning'),tr('leave'))
})
function fail(key='operationError'){ElMessage.error(tr(key))}
async function ask(message:string,label=tr('confirm')){
 try{
  await ElMessageBox.confirm(message,tr('confirm'),{confirmButtonText:label,cancelButtonText:tr('cancel'),type:'warning'})
  return true
 }catch{return false}
}

/**
 * 管理端选片页每 5 秒读取一次客户草稿/提交。只在页面可见、无上传/保存/动作在途时替换详情，
 * 避免覆盖正在进行的操作；客户从草稿变为已提交时提示摄影师确认。
 */
async function syncSelection(){
 if(props.public||!task.value||!round.value||!['select','retouch'].includes(tab.value)||blocked.value||saving.value||preloadDirty.value||syncing.value||ratingSaving.value||pendingRatings.size)return
 if(document.visibilityState!=='visible'||settingsOpen.value)return
 syncing.value=true
 const stamp=readGeneration
 const previousStatus=round.value.status
 try{
  const fresh=await api.deliveryGet(id.value)
  if(stamp!==readGeneration||disposed||blocked.value||settingsOpen.value||preloadDirty.value||pendingRatings.size||ratingSaving.value)return
  detail.value=fresh
  takeSelection()
  applyPreloads()
  if(viewer.value)viewer.value=photoMap.value.get(viewer.value.business_id)
  syncAt.value=new Date();syncFailed.value=false
  if(previousStatus==='open'&&round.value?.status==='submitted')ElMessage.success(tr('selectionSubmittedNotice'))
 }catch{if(stamp===readGeneration&&!disposed)syncFailed.value=true}
 finally{syncing.value=false}
}
function stopSelectionSync(){
 if(syncTimer){clearInterval(syncTimer);syncTimer=undefined}
}
function startSelectionSync(){
 stopSelectionSync()
 if(props.public)return
 syncTimer=setInterval(()=>{void syncSelection()},5000)
}
function onSelectionVisibilityChange(){
 if(document.visibilityState==='visible'){onUploadOnline();void syncSelection()}
}
document.addEventListener('visibilitychange',onSelectionVisibilityChange)
window.addEventListener('online',onUploadOnline)
function syncLabel(){
 if(syncing.value)return tr('selectionSyncing')
 if(syncFailed.value)return tr('selectionSyncError')
 if(!syncAt.value)return tr('selectionSync')
 return tr('selectionSyncedAt',{time:new Intl.DateTimeFormat(locale.value,{timeStyle:'medium'}).format(syncAt.value)})
}
watch([()=>tab.value,()=>task.value?.business_id,()=>round.value?.status],()=>{
 const active=!props.public&&['select','retouch'].includes(tab.value)&&!!round.value&&['open','submitted','confirmed'].includes(round.value.status)
 if(active){startSelectionSync();void syncSelection()}else stopSelectionSync()
},{immediate:true})

/** 服务器清单按受众和轮次恢复；没有记录时版本为 0，首次保存由服务端创建。 */
function applyPreloads(){
 const audience=props.public?'customer':'owner'
 const roundNumber=props.public?(round.value?.number||0):0
 const item=(detail.value?.preloads||[]).find(p=>p.audience===audience&&p.round_number===roundNumber)
 preloadWanted.value=[...(item?.wanted_ids||[])]
 preloadSkipped.value=[...(item?.skipped_ids||[])]
 preloadVersion.value=item?.version||0
 preloadDirty.value=false;preloadError.value=false
}
/** 下载默认只含四星底片。切换分享或重置下载筛选时恢复默认，不改动客户实际打星。 */
function resetFilters(resetDownload:boolean){
 search.value='';group.value='';photoFilter.value=''
 if(resetDownload)downloadStars.value=[4]
 page.value=1
}
function toggleDownloadStar(value:number){
 page.value=1
 const index=downloadStars.value.indexOf(value)
 if(index>=0)downloadStars.value.splice(index,1)
 else downloadStars.value.push(value)
}
/** 客户星级是选片和下载的唯一依据；旧轮次未保存星级时，把已选照片按 5 星回填。 */
function applyClientRatings(){
 const map:Record<string,number>={...(round.value?.client_ratings||{})}
 for(const id of round.value?.selected_ids||[])if(!map[id])map[id]=5
 clientRatings.value=map
}
function clientRating(photo:DeliveryPhoto){return clientRatings.value[photo.business_id]||0}
function syncSelectedFromRatings(){
 selected.value=(round.value?.photo_ids||[]).filter(id=>clientRatings.value[id]===5)
}
/** 5 星进入精修选片；超过数量规则时不允许再加 5 星，其他星级不占用选片额度。 */
function setClientRating(photo:DeliveryPhoto,value:number){
 if(!canSelect.value)return
 if(value===5&&clientRating(photo)!==5&&round.value?.limit_mode!=='unlimited'&&selected.value.length>=(round.value?.selection_limit||0)){fail('limitReached');return}
 if(value===0)delete clientRatings.value[photo.business_id]
 else clientRatings.value[photo.business_id]=value
 syncSelectedFromRatings()
 changed()
}
let preloadChange=0
function preloadChanged(){
 preloadChange++
 if(!canPreload.value)return
 preloadDirty.value=true;preloadError.value=false
 if(preloadTimer)clearTimeout(preloadTimer)
 preloadTimer=setTimeout(()=>{void savePreload()},700)
}
/** 同一页只允许一个预下载保存请求在途；失败保留本地勾选并提供重试或采用服务器清单。 */
async function savePreload(){
 if(preloadSaving.value||!preloadDirty.value)return
 if(preloadTimer)clearTimeout(preloadTimer)
 if(props.public&&!round.value)return
 preloadSaving.value=true;const stamp=generation;const changedAt=preloadChange
 const payload={round:preloadRoundNumber.value,version:preloadVersion.value,wanted_ids:[...preloadWanted.value],skipped_ids:[...preloadSkipped.value]}
 try{
  const result=props.public
   ?await api.deliverySavePublicPreload(token.value,code.value,payload)
   :await api.deliverySaveOwnerPreload(id.value,payload)
  if(stamp!==generation)return
  preloadVersion.value=result.version;preloadDirty.value=changedAt!==preloadChange;preloadError.value=false
 }catch{if(stamp===generation){preloadError.value=true;preloadDirty.value=true}}
 finally{preloadSaving.value=false;if(preloadDirty.value&&!preloadError.value&&stamp===generation)preloadTimer=setTimeout(()=>{void savePreload()},700)}
}
async function adoptPreload(){
 if(preloadSaving.value)return
 if(await ask(tr("discardDraft"))&&await load(false))applyPreloads()
}
function preloadState(photo:DeliveryPhoto):'wanted'|'skipped'|'unseen'{
 if(preloadWanted.value.includes(photo.business_id))return 'wanted'
 if(preloadSkipped.value.includes(photo.business_id))return 'skipped'
 return 'unseen'
}
function togglePreloadWanted(photo:DeliveryPhoto){
 if(!canPreload.value)return
 const index=preloadWanted.value.indexOf(photo.business_id)
 if(index>=0)preloadWanted.value.splice(index,1)
 else{
  preloadWanted.value.push(photo.business_id)
  const skipped=preloadSkipped.value.indexOf(photo.business_id);if(skipped>=0)preloadSkipped.value.splice(skipped,1)
 }
 preloadChanged()
}
function addCheckedToPreload(){
 const ids=new Set(checked.value)
 let changed=false
 for(const photo of proofPhotos.value){
  if(!ids.has(photo.business_id)||preloadWanted.value.includes(photo.business_id))continue
  preloadWanted.value.push(photo.business_id);changed=true
  const index=preloadSkipped.value.indexOf(photo.business_id);if(index>=0)preloadSkipped.value.splice(index,1)
 }
 if(changed){preloadChanged();ElMessage.success(tr('preloadAdded'))}
}
/** 星级批量保存使用短延迟合并点击；保留失败项直至重试成功。 */
function scheduleRatingFlush(){
 if(ratingTimer)clearTimeout(ratingTimer)
 ratingTimer=setTimeout(()=>{void flushRatings()},350)
}
function ratePhotos(ids:string[],value:number){
 if(!task.value||task.value.status!=='active'||props.public)return
 const map=new Map(proofPhotos.value.map(photo=>[photo.business_id,photo]))
 for(const id of ids){
  const photo=map.get(id)
  if(!photo)continue
  photo.rating=value;pendingRatings.set(id,value)
 }
 if(pendingRatings.size)scheduleRatingFlush()
}
function setPhotoRating(photo:DeliveryPhoto,value:number){
 if(busy.value||uploading.value)return
 ratePhotos([photo.business_id],value)
}
function rateChecked(value:number){
 if(!checked.value.length)return
 ratePhotos([...checked.value],value)
}
let ratingFlight:Promise<boolean>|undefined
/** 将落库屏障复用给发布、刷新、清理和退出。失败保留未保存的星级，用户可重试。 */
function flushRatings():Promise<boolean>{
 clearTimeout(ratingTimer)
 if(ratingFlight)return ratingFlight
 if(!pendingRatings.size)return Promise.resolve(true)
 ratingSaving.value=true
 ratingFailed.value=false
 ratingFlight=writeRatings().finally(()=>{ratingSaving.value=false;ratingFlight=undefined})
 return ratingFlight
}
async function writeRatings(){
 while(pendingRatings.size&&!disposed){
  const value=pendingRatings.values().next().value!
  const ids=[...pendingRatings].filter(([,rating])=>value===rating).map(([key])=>key)
  try{await api.deliveryRate(id.value,ids,value)}
  catch{ratingFailed.value=true;fail('ratingError');return false}
  for(const key of ids)if(pendingRatings.get(key)===value)pendingRatings.delete(key)
 }
 return !disposed
}
async function openCleanup(){if(await flushRatings()&&await load(false))cleanupOpen.value=true}
async function onPurged(){cleanupOpen.value=false;checked.value=[];if(await load(false))applyPreloads()}
async function exportLowStars(ids:string[]){cleanupOpen.value=false;await downloadZip('proof',ids)}
async function refresh(){
 if(!await flushRatings())return
 if(preloadDirty.value||dirty.value){fail('saveFirst');return}
 if(requests.value.length&&!await ask(tr('discardRevision')))return
 feedback.value={};feedbackBatch.value=undefined
 if(await load(false)){takeSelection();applyPreloads()}
}
function viewerRate(value:number){
 if(!viewer.value||viewer.value.kind!=='proof'||props.public)return
 setPhotoRating(viewer.value,value)
}
/** 大图快捷键仅在看图时生效，不截取输入框和菜单操作。 */
function viewerKey(event:KeyboardEvent){
 if(!viewer.value||event.ctrlKey||event.altKey||event.metaKey||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return
 if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
  event.preventDefault()
  nextPhoto(event.key==='ArrowLeft'?-1:1)
 }else if(/^[0-5]$/.test(event.key)&&viewer.value.kind==='proof'&&tab.value!=='download'){
  if(props.public&&canSelect.value&&!saveConflict.value)setClientRating(viewer.value,Number(event.key))
  else if(!userRatings.value)viewerRate(Number(event.key))
 }
}
function cardClick(photo:DeliveryPhoto){
 if(!batchMode.value){viewer.value=photo;return}
 const key=photo.business_id
 checked.value=checked.value.includes(key)?checked.value.filter(v=>v!==key):[...checked.value,key]
}
/** 管理写入成功后重新读取权威版本。错误与取消不能流入后续分享动作。 */
async function action(name:string,value?:string,extra:Record<string,unknown>={}){
 if(!task.value||blocked.value)return false
 if(name==='share'&&!round.value){fail('shareNeedsPublish');return false}
 busy.value=true
 try{
  if(!await flushRatings())return false
  const base=name==='share'?publicBase():''
  const result=await api.deliveryAction(id.value,{version:task.value.version,action:name,value,...extra})
  if(disposed)return false
  if(name==='share'){
   link.value=new URL(`d/${result.token}`,base).href
   qr.value=''
   shareOpen.value=true
   try{qr.value=await QRCode.toDataURL(link.value,{width:480,margin:2})}catch{fail('qrError')}
  }else if(name==='revoke'){link.value='';qr.value='';shareOpen.value=false}
  if(!await load(false))return false
  takeSelection()
  if(!preloadDirty.value)applyPreloads()
  if(['stage','publish','reopen','confirm','publish_final'].includes(name))tab.value=currentStage.value
  if(name==='group'){assigningGroup.value='';batchMode.value=false}
  ElMessage.success(tr('saved'))
  return true
 }catch(e){
  fail(e instanceof Error&&e.message==='public_url_unavailable'?'baseMissing':e instanceof ApiError&&e.status===409?'stateChanged':'operationError')
  if(await load(false))takeSelection()
  return false
 }finally{busy.value=false}
}
async function confirmAction(name:string,value?:string){
 if(await ask(tr(`confirm_${name}`)))await action(name,value)
}
async function shareTask(reset=false){
 if(!reset&&link.value&&task.value?.shared){shareOpen.value=true;return}
 if(task.value?.shared&&!await ask(tr('confirm_share')))return
 await action('share')
}
const publishDescription=computed(()=>{
 const t=task.value
 if(!t)return ''
 return tr('publishSummary',{count:number(publishableCount.value),min:t.publish_min_rating,unrated:number(starCounts.value[0]||0),rule:tr(`limit_${t.limit_mode}`),limit:t.limit_mode==='unlimited'?'':number(t.selection_limit)})
})
/** 仅首轮成功才创建新链接；退回时保留已有分享授权。确认前等待星级合并写入。 */
async function publishAndShare(){
 if(!task.value||blocked.value||!await flushRatings())return
 // 分享前核对另一设备是否已改过星级或发布过新轮次，使用最新规则与数量供确认。
 if(!await load(false))return
 if(!task.value||task.value.status!=='active'||pendingRevisions.value.length){fail('stateChanged');return}
 if(!publishableCount.value){fail('noPublishable');return}
 if(task.value.limit_mode==='exact'&&publishableCount.value<task.value.selection_limit){fail('fewPhotos');return}
 if(task.value.deadline&&Date.parse(task.value.deadline)<=Date.now()){fail('deadlinePassed');return}
 const first=!round.value
 if(first){try{publicBase()}catch{fail('baseMissing');return}}
 const summary=publishDescription.value
 const version=task.value.version
 if(!await ask(summary+' '+tr(first?'firstPublish':'confirm_reopen')))return
 if(version!==task.value.version||summary!==publishDescription.value){fail('stateChanged');return}
 if(await action(first?'publish':'reopen')&&first&&round.value&&!task.value?.shared)await action('share')
}
function openSettings(create=false,preset:Partial<DeliverySettings>={}){
 createMode.value=create
 form.value=create?{...settingsForm(),...preset}:settingsForm(task.value)
 settingsOpen.value=true
}
/** 策划关联只接受已鉴权的 UUID，保留旧版只预填表单、不猜配关系的入口。 */
async function openPlanningCreate(){
 if(props.public||id.value||planningCreateHandled||route.query.create!=='1')return
 planningCreateHandled=true
 if(projectID.value){
  const project=await api.project(projectID.value)
  if(!disposed&&project.business_id===projectID.value)openSettings(true,deliveryPrefill(project.title,project.shooting,locale.value))
  return
 }
 const read=(value:unknown)=>typeof value==='string'?value.slice(0,4000):''
 openSettings(true,{title:read(route.query.title).slice(0,120),customer:read(route.query.customer).slice(0,120),description:read(route.query.description)})
}
async function saveSettings(){
 if(Array.from(form.value.access_code||'').length>64){fail('codeLength');return}
 if(!form.value.title.trim()){fail('titleRequired');return}
 if(!createMode.value){
  if(await action('settings',undefined,{settings:form.value}))settingsOpen.value=false
  return
 }
 if(busy.value)return
 busy.value=true
 try{
  const result=await api.deliveryCreate({...form.value,project_id:projectID.value||undefined})
  settingsOpen.value=false
  const path=`/delivery/tasks/${result.business_id}`
  if(route.query.create==='1')await router.replace(path)
  else await router.push(path)
 }catch{fail()}finally{busy.value=false}
}
/** 返修意见按本次查看的发布批次整体提交，失败保留输入，禁止默默改投其他版本。 */
const feedbackBatch=ref<number>()
function setFeedback(photo:DeliveryPhoto,value:string){
 if(!requests.value.length)feedbackBatch.value=task.value?.latest_batch
 feedback.value[photo.business_id]=noteText(value)
}
async function sendFeedback(){
 const batch=feedbackBatch.value
 if(!canRequest.value||!batch||!requests.value.length||blocked.value)return
 if(!await ask(tr('revisionConfirm',{count:number(requests.value.length)})))return
 busy.value=true
 try{
  await api.deliveryRequestRevisions(token.value,code.value,batch,requests.value)
  feedback.value={}
  feedbackBatch.value=undefined
  await load(false)
  ElMessage.success(tr('saved'))
 }catch(e){fail(e instanceof ApiError&&e.status===409?'stateChanged':'operationError')}finally{busy.value=false}
}
async function returnRevision(item:DeliveryRevision){
 try{
  const answer=await ElMessageBox.prompt(tr('returnReason'),tr('returnRevision'),{inputType:'textarea',inputValidator:v=>!!v?.trim()&&Array.from(v.trim()).length<=2000,inputErrorMessage:tr('noteLimit'),confirmButtonText:tr('confirm'),cancelButtonText:tr('cancel')})
  await action('return_revision',answer.value.trim(),{revision_id:item.business_id})
 }catch{/* 取消时保留待返修状态。 */}
}
async function exportRevisions(){
 const rows=pendingRevisions.value.map(item=>[item.photo_id,photoMap.value.get(item.photo_id)?.filename||'',item.note].map(csvCell).join(','))
 await exportFile(new Blob(['\ufeffphoto_id,filename,note\r\n'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}),'revisions.csv').catch(()=>fail('downloadError'))
}
function uploadRevision(ticket:string){
 revisionTicket.value=ticket
 revisionFile.value?.click()
}
function chooseRevision(event:Event){
 const input=event.target as HTMLInputElement
 uploadKind.value='final'
 if(input.files?.length)enqueueFiles([input.files[0]!],revisionTicket.value)
 input.value=''
 revisionTicket.value=''
}
function chooseUpload(kind:'proof'|'final'){uploadKind.value=kind;picker.value?.click()}
/** 文件选择与拖入共用队列；目录选择只接收支持的位图，不把未知格式静默当作成功。 */
function enqueueFiles(files:File[],revision?:string){
 if(!task.value||task.value.status!=='active'||props.public||uploading.value||busy.value)return
 const accepted=files.filter(f=>/\.(jpe?g|png|webp|gif)$/i.test(f.name))
 if(accepted.length!==files.length)ElMessage.info(tr('unsupportedFiles'))
 queue.value.push(...accepted.map(file=>({file,status:'queued',kind:uploadKind.value,revision,uploadID:globalThis.crypto?.randomUUID?.(),group:file.webkitRelativePath.split('/').slice(0,-1).join('/').slice(0,120)})))
 void runQueue()
}
function addFiles(event:Event){const input=event.target as HTMLInputElement;enqueueFiles(Array.from(input.files||[]));input.value=''}
function dropFiles(event:DragEvent){
 event.preventDefault()
 if(props.public||tab.value==='select'||(tab.value==='retouch'&&round.value?.status!=='confirmed'))return
 uploadKind.value=tab.value==='retouch'?'final':'proof'
 enqueueFiles(Array.from(event.dataTransfer?.files||[]))
}
function chooseDirectory(){uploadKind.value=tab.value==='retouch'?'final':'proof';directoryPicker.value?.click()}

/** 上传失败原因优先展示服务端业务说明；网络和登录问题使用本地化提示。 */
function uploadErrorMessage(error:unknown){
 if(error instanceof ApiError){
  if(error.code==='network')return tr('uploadErrorNetwork')
  if(error.status===401)return tr('uploadErrorSession')
  if(error.message)return error.message
 }
 return tr('uploadErrorGeneric')
}
const MAX_UPLOAD_ATTEMPTS=3
const waitUploadRetry=(attempt:number)=>new Promise(resolve=>setTimeout(resolve,1500*attempt))
/** 网络错误和网关/限流类临时错误可以自动重试；重复文件、格式和轮次变化不重试。 */
function retryableUploadError(error:unknown){
 if(!(error instanceof ApiError))return false
 return error.code==='network'||[408,429,500,502,503,504].includes(error.status)
}
/** 单张上传遇到临时网络错误自动退避重试；业务错误立即失败，避免无意义重试。 */
async function uploadQueueItem(item:{file:File;status:string;kind:'proof'|'final';group:string;revision?:string;uploadID?:string;error?:string;attempts?:number;networkError?:boolean},round:string):Promise<void>{
 if(cancelled.value||item.status!=='queued')return
 item.status='uploading';item.error='';item.networkError=false
 const body=new FormData()
 body.append('file',item.file,item.file.name)
 body.append('kind',item.kind)
 body.append('round',round)
 body.append('group_name',item.group)
 if(item.revision)body.append('revision_id',item.revision)
 if(item.uploadID)body.append('upload_id',item.uploadID)
 const controller=new AbortController()
 uploadControllers.add(controller)
 let timedOut=false
 // 单张超大文件在极慢网络下最多等待五分钟；卡死连接会超时进入自动重试或停止队列。
 const timeout=setTimeout(()=>{timedOut=true;controller.abort()},300000)
 try{
  await api.deliveryUpload(id.value,body,controller.signal)
  item.status='done';item.attempts=0;item.error=''
 }catch(error){
  if(cancelled.value||(controller.signal.aborted&&!timedOut)){
   item.status='queued';return
  }
  const retryable=timedOut||retryableUploadError(error)
  item.attempts=(item.attempts||0)+1
  if(retryable&&item.attempts<MAX_UPLOAD_ATTEMPTS&&!cancelled.value&&!disposed){
   item.status='retrying';item.networkError=true
   item.error=tr('uploadRetrying',{attempt:item.attempts+1,total:MAX_UPLOAD_ATTEMPTS})
   await waitUploadRetry(item.attempts)
   if(cancelled.value||disposed){item.status='queued';return}
   item.status='queued'
   return uploadQueueItem(item,round)
  }
  item.status='failed';item.networkError=retryable;item.error=uploadErrorMessage(error)
 }finally{
  clearTimeout(timeout)
  uploadControllers.delete(controller)
 }
}
/** 停止后续上传：阻止队列领取新任务，同时中断在途请求，立即回到可继续状态。 */
function stopUploads(){
 cancelled.value=true
 for(const controller of uploadControllers)controller.abort()
}
/**
 * 最多同时上传 10 张。并发只共享开始时的当前轮次快照，服务端按轮次识别发布后的迟到上传，
 * 因此不再因每次上传递增任务版本互相冲突；全部结束后只刷新一次资产列表，避免移动端重复重载。
 */
async function runQueue(){
 if(uploading.value)return
 if(!task.value){fail('operationError');return}
 const pending=queue.value.filter(item=>item.status==='queued')
 if(!pending.length)return
 uploading.value=true;cancelled.value=false
 try{
  const round=String(task.value.current_round||0)
  await runUploadPool(pending,DEFAULT_UPLOAD_CONCURRENCY,item=>uploadQueueItem(item,round),()=>cancelled.value)
 }finally{
  uploading.value=false
  if(!disposed){
   // 结束时释放已上传的 File 引用，保留客户可以继续或重试的条目。
   if(queue.value.every(item=>item.status==='done'))queue.value=[]
   if(await flushRatings())await load(false)
  }
 }
}
/** 只重试失败项；继续上传只处理停止后仍处于 queued 的项，两个动作互不混淆。 */
function retryFailedUploads(){
 if(uploading.value)return
 let count=0
 for(const item of queue.value){
  if(item.status!=='failed')continue
  item.status='queued';item.error='';item.attempts=0;item.networkError=false;count++
 }
 if(count){ElMessage.info(tr('retryStarted',{count}));void runQueue()}
}
function continueUploads(){
 if(uploading.value)return
 const count=queuedCount.value
 if(count){ElMessage.info(tr('continueStarted',{count}));void runQueue()}
}
function clearFailed(){
 queue.value=queue.value.filter(item=>item.status!=='failed')
}
/** 网络恢复后只自动恢复网络失败的项，重复文件等业务失败仍需用户处理。 */
function onUploadOnline(){
 if(uploading.value||!navigator.onLine)return
 let changed=false
 for(const item of queue.value){
  if(item.status!=='failed'||!item.networkError)continue
  item.status='queued';item.error='';item.attempts=0;item.networkError=false;changed=true
 }
 if(changed)void runQueue()
}
function changed(){dirty.value=true;saveError.value=false;persistDraft();if(timer)clearTimeout(timer);timer=setTimeout(()=>{void saveSelection(false)},700)}
/** 断网草稿仅存当前标签页会话，键使用令牌摘要，不保存访问码或令牌；重开旧轮次不会自动覆盖新轮次。 */
function persistDraft(){if(!draftKey||!round.value)return;try{sessionStorage.setItem(draftKey,JSON.stringify({round:round.value.number,version:round.value.version,selected_ids:selected.value,ratings:clientRatings.value,notes:notes.value}))}catch{/* 浏览器拒绝会话存储时仍保留内存草稿和离开确认。 */}}
async function restoreDraft(){
 if(!globalThis.crypto?.subtle)return
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token.value));draftKey='photo-nini.delivery-draft.'+[...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,'0')).join('')
 try{
  const raw=sessionStorage.getItem(draftKey);if(!raw)return
  const draft=JSON.parse(raw) as {round:number;version:number;selected_ids:string[];ratings?:Record<string,number>;notes:Record<string,string>}
  if(round.value?.status!=='open'||draft.round!==round.value.number){sessionStorage.removeItem(draftKey);return}
  if(!Array.isArray(draft.selected_ids)||draft.selected_ids.some(v=>!round.value!.photo_ids.includes(v)))return
  selected.value=draft.selected_ids;notes.value=draft.notes||{};if(draft.ratings)clientRatings.value={...draft.ratings};dirty.value=true;saveError.value=draft.version!==round.value.version;saveConflict.value=saveError.value
  ElMessage.info(tr(saveError.value?'draftConflict':'draftRestored'))
  if(!saveError.value)timer=setTimeout(()=>{void saveSelection(false)},700)
 }catch{/* 无效或被手动修改的本地草稿不影响服务器记录。 */}
}

/** 同一页面只允许一个选片请求在途；新操作在返回后继续同步，版本冲突保留本地选择供用户检查。 */
async function saveSelection(submit:boolean){
 if(!round.value||saving.value||!canSelect.value||savedDraftRound.value!==round.value.number)return
 if(submit&&!countValid.value){fail('exactRequired');return}
 clearTimeout(timer)
 saving.value=true;submitting.value=submit
 const r=round.value
 const payload={round:r.number,version:r.version,selected_ids:[...selected.value],ratings:{...clientRatings.value},notes:{...notes.value},submit}
 dirty.value=false
 try{
  await api.deliverySelect(token.value,code.value,payload)
  if(disposed)return
  if(!await load(false))throw new Error('selection_refresh')
  if(!dirty.value||submit){takeSelection();removeDraft()}
  else if(round.value?.number===payload.round&&round.value.version===payload.version+1)persistDraft()
  else{saveError.value=true;saveConflict.value=true}
  if(submit)ElMessage.success(tr('submitted'))
 }catch(e){
  if(disposed)return
  dirty.value=true;saveError.value=true;persistDraft()
  saveConflict.value=e instanceof ApiError&&e.status===409
  if(saveConflict.value)await load(false)
  fail(saveConflict.value?'draftConflict':'selectionError')
 }finally{
  saving.value=false;submitting.value=false
  if(!disposed&&dirty.value&&!saveError.value)timer=setTimeout(()=>{void saveSelection(false)},500)
 }
}
async function submitSelection(){
 if(!countValid.value){fail('exactRequired');return}
 if(!await ask(tr('confirm_submit'),tr('submit')))return
 // 确认期间定时草稿可能在途，等待它取得最新版本后再提交。
 while(saving.value&&!disposed)await new Promise(resolve=>setTimeout(resolve,60))
 if(!disposed&&!saveError.value)await saveSelection(true)
}
function setNote(key:string,value:string){
 if(!canSelect.value||saveConflict.value)return
 notes.value[key]=noteText(value)
 changed()
}
async function download(photo:DeliveryPhoto){busy.value=true;try{const blob=props.public?await api.deliveryPublicFile(token.value,code.value,photo.business_id,true):await api.deliveryFile(id.value,photo.business_id,true);await exportFile(blob,photo.filename)}catch{fail('downloadError')}finally{busy.value=false}}
/** 异步作业明确区分排队、生成和下载；离开页面停止轮询，后台作业保持可恢复。 */
async function downloadZip(kind:string,explicitIds?:string[]){
 busy.value=true;exportProgress.value=tr('exportQueued');const stamp=generation
 try{
  let files=kind==='final'?currentFinals.value:proofPhotos.value
  if(explicitIds){const wanted=new Set(explicitIds);files=files.filter(p=>wanted.has(p.business_id))}
  else if(kind==='proof'&&!props.public)files=selectedPhotos.value
  if(!files.length)return
  const batches=exportParts(files,isAndroid()?MAX_NATIVE_EXPORT_BYTES-1024*1024:256*1024*1024)
  for(let index=0;index<batches.length;index++){
   const batch=batches[index]!
   let job=await api.deliveryCreateExport(id.value,kind,props.public?token.value:'',code.value,batch.map(p=>p.business_id))
   while(job.status==='pending'||job.status==='running'){
    if(disposed||stamp!==generation)return
    exportProgress.value=tr('exportPart',{part:index+1,parts:batches.length})+' · '+tr('exportProgress',{done:job.progress,total:job.total})
    await new Promise(resolve=>setTimeout(resolve,1500))
    if(disposed||stamp!==generation)return
    job=await api.deliveryExportStatus(id.value,job.business_id,props.public?token.value:'',code.value)
   }
   if(job.status!=='completed')throw new Error('export_failed')
   exportProgress.value=tr('downloading')
   const blob=await api.deliveryExportFile(id.value,job.business_id,props.public?token.value:'',code.value)
   const result=await exportFile(blob,`delivery-${kind}-${index+1}.zip`)
   if(result==='cancelled')break
  }
 }catch{fail('downloadError')}finally{busy.value=false;exportProgress.value=''}
}
async function exportList(){await exportFile(new Blob([selectionCSV(selectedPhotos.value)],{type:'text/csv;charset=utf-8'}),'selection.csv')}
async function exportTXT(){await exportFile(new Blob([selectedPhotos.value.map(v=>v.filename).join('\r\n')],{type:'text/plain;charset=utf-8'}),'selection.txt')}
function matchFiles(event:Event){const input=event.target as HTMLInputElement;matches.value=matchOriginals(selectedPhotos.value,Array.from(input.files||[]));input.value='';matchOpen.value=true}
async function exportLocal(){busy.value=true;try{const items=matches.value.filter(v=>v.file).map(v=>({name:`${v.photo.business_id}/${v.file!.name}`,file:v.file!}));if(isAndroid()&&items.reduce((n,v)=>n+v.file.size,0)>MAX_NATIVE_EXPORT_BYTES-1024*1024)throw new Error('native_export_too_large');await exportFile(await localOriginalZip(items),'selected-originals.zip')}catch{fail('localExportError')}finally{busy.value=false}}
function publicBase():string{const base=portfolioPublicBase(import.meta.env.VITE_PUBLIC_WEB_BASE_URL,import.meta.env.VITE_ANDROID_WEB_UPDATE_URL,location.origin);if(!base)throw new Error('public_url_unavailable');return base}
async function copyLink(){try{const {clipboardAdapter}=await import('../../../../packages/platform-adapters');if(!clipboardAdapter.canWriteText())throw new Error('clipboard');await clipboardAdapter.writeText(link.value);ElMessage.success(tr('copied'))}catch{fail('copyError')}}
async function saveQR(){try{await exportFile(await(await fetch(qr.value)).blob(),'delivery-qr.png')}catch{fail()}}
async function receive(){
 const batch=task.value?.latest_batch
 if(!batch||!canReceive.value||!await ask(tr('receiveConfirm')))return
 busy.value=true
 try{
  await api.deliveryReceive(token.value,code.value,batch)
  await load(false)
 }catch{fail('stateChanged');await load(false)}finally{busy.value=false}
}
function nextPhoto(delta:number){const list=photos.value;if(!list.length)return;const i=list.findIndex(p=>p.business_id===viewer.value?.business_id);viewer.value=list[(i+delta+list.length)%list.length]}
let swipeStart:SwipePoint|undefined
/** 大图预览支持单指左右滑动切换；垂直滑动、长按和多指手势不拦截。 */
function viewerTouchStart(event:TouchEvent){
 if(event.touches.length!==1){swipeStart=undefined;return}
 const touch=event.touches[0]!
 swipeStart={x:touch.clientX,y:touch.clientY,time:Date.now()}
}
function viewerTouchEnd(event:TouchEvent){
 if(!swipeStart)return
 const touch=event.changedTouches[0]
 const start=swipeStart;swipeStart=undefined
 if(!touch)return
 const direction=detectHorizontalSwipe(start,{x:touch.clientX,y:touch.clientY,time:Date.now()})
 if(direction==='next')nextPhoto(1)
 else if(direction==='previous')nextPhoto(-1)
}
function viewerTouchCancel(){swipeStart=undefined}
function selectionLabel(){return round.value?.limit_mode==='unlimited'?tr('selectedCount',{count:number(selected.value.length)}):tr('selectedLimit',{count:number(selected.value.length),limit:number(round.value?.selection_limit||0)})}
const showProofTools=computed(()=>!props.public&&['upload','cull'].includes(tab.value))
const readOnlyStars=computed(()=>props.public?(tab.value!=='select'||!canSelect.value||saveConflict.value):userRatings.value||!activeTask.value)
function changeRating(photo:DeliveryPhoto,value:number){
 if(readOnlyStars.value)return
 if(props.public)setClientRating(photo,value)
 else setPhotoRating(photo,value)
}
const publishBlocked=computed(()=>blocked.value||!activeTask.value||!!pendingRevisions.value.length||!!queuedCount.value||!!failedCount.value)

function revisionFor(photo:DeliveryPhoto){return pendingRevisions.value.find(item=>item.photo_id===photo.business_id)}
function canDownload(photo:DeliveryPhoto){return !props.public||(photo.kind==='proof'?task.value?.allow_original:canDownloadFinal.value)}
</script>

<template>
 <div class="delivery-app" :class="{customer:props.public}">
  <header class="delivery-top" :class="{ 'has-navigation-drawer': !props.public && !id }">
    <RouterLink v-if="id" class="icon-link" to="/delivery/tasks" :aria-label="tr('tasks')"><el-icon><ArrowLeft/></el-icon></RouterLink>
   <el-icon v-else class="brand-icon"><Picture/></el-icon>
   <strong class="brand-label">{{ tr('title') }}</strong>
   <h1 v-if="task" :title="task.title">{{ task.title }}</h1>
   <div class="top-actions">
    <template v-if="task&&!props.public">
     <button v-if="round" type="button" class="icon-link" :disabled="blocked" :aria-label="tr(task.shared?(link?'viewShare':'resetShare'):'share')" :title="tr('share')" @click="shareTask()"><el-icon><Share/></el-icon></button>
     <button type="button" class="icon-link" :disabled="blocked" :aria-label="tr('settings')" :title="tr('settings')" @click="openSettings()"><el-icon><Setting/></el-icon></button>
    </template>
    <DeliveryMenu :icon="MoreFilled" :label="tr('more')" icon-only>
     <template v-if="task">
      <strong>{{ task.title }}</strong>
      <p v-if="task.description">{{ task.description }}</p>
      <span v-if="task.status!=='active'">{{ tr(`status_${task.status}`) }}</span>
      <template v-if="tab==='select'&&round">
       <strong>{{ tr('overallNote') }}</strong>
        <el-input v-if="props.public" :model-value="notes.overall" type="textarea" :rows="5" :disabled="!canSelect||saveConflict" :placeholder="tr('overallNote')" :aria-label="tr('overallNote')" @update:model-value="setNote('overall',$event)"/>
        <template v-else>
         <p>{{ round.notes?.overall||tr('noNotes') }}</p>
         <p v-for="p in savedProofs.filter(p=>round?.notes?.[p.business_id])" :key="p.business_id">{{ p.filename }} · {{ round.notes?.[p.business_id] }}</p>
        </template>
       <strong>{{ tr('guide') }}</strong>
        <p>{{ tr(task.allow_original?'clientStarGuide':'clientStarGuideNoDownload') }}</p>
        <p>{{ tr(`limit_${round.limit_mode}`) }} {{ round.limit_mode!=='unlimited'?number(round.selection_limit):'' }}</p>
        <span v-if="round.deadline">{{ tr('deadline') }} {{ formatDate(round.deadline) }}</span>
      </template>
      <template v-if="!props.public">
       <RouterLink v-if="task.project_id" :to="`/projects/${task.project_id}`">{{ tr('project') }}</RouterLink>
       <span v-if="tab==='select'&&round">{{ syncLabel() }}</span>
       <el-button v-if="tab==='select'&&round" text :disabled="publishBlocked" @click="publishAndShare">{{ tr('reopen') }}</el-button>
       <el-button text @click="historyOpen=true">{{ tr('history') }}</el-button>
       <el-button v-if="task.shared" text :disabled="blocked" @click="shareTask(true)">{{ tr('resetShare') }}</el-button>
       <el-button v-if="task.shared" type="danger" text :disabled="blocked" @click="confirmAction('revoke')">{{ tr('revoke') }}</el-button>
      </template>
      <el-button text :icon="Refresh" :disabled="blocked||saving" @click="refresh">{{ tr('refresh') }}</el-button>
     </template>
     <div class="preferences"><ThemeSwitcher/><LanguageSwitcher/></div>
    </DeliveryMenu>
   </div>
  </header>
  <main id="main-content" class="delivery-main" v-loading="loading">
   <el-alert v-if="error" :title="error" type="error" :closable="false"><el-button @click="load()">{{ tr('retry') }}</el-button></el-alert>
   <form v-if="props.public&&!unlocked&&accessNeeded" class="access-form" @submit.prevent="load()"><h1>{{ tr('openDelivery') }}</h1><el-input v-model="code" type="password" show-password :placeholder="tr('accessCode')" :aria-label="tr('accessCode')"/><el-button type="primary" native-type="submit" :loading="loading">{{ tr('open') }}</el-button></form>
   <template v-else-if="!id&&!task&&!props.public">
    <div class="list-tools">
     <h1>{{ tr('tasks') }} <small>{{ number(filteredTasks.length) }}</small></h1>
     <DeliveryMenu :label="tr('searchTasks')" :icon="Search" icon-only :active="!!search||!!taskFilter">
          <el-input v-model="search" :prefix-icon="Search" clearable :placeholder="tr('searchTasks')" :aria-label="tr('searchTasks')"/><el-select v-model="taskFilter" clearable :placeholder="tr('allStatuses')" :aria-label="tr('allStatuses')"><el-option v-for="s in ['active','paused','completed','archived','cancelled']" :key="s" :value="s" :label="tr(`status_${s}`)"/></el-select>
     </DeliveryMenu>
     <button class="primary" type="button" :aria-label="tr('newSelectionProject')" @click="openSettings(true)"><el-icon><Plus/></el-icon>{{ tr('createShort') }}</button>
    </div>
    <el-empty v-if="!filteredTasks.length&&!loading" :description="tr(search.trim()||taskFilter?'noTasksFiltered':'noTasks')"><el-button v-if="search.trim()||taskFilter" @click="search='';taskFilter=''">{{ tr('clearFilters') }}</el-button></el-empty>
    <div class="task-grid">
     <article v-for="item in filteredTasks" :key="item.business_id" class="task-card">
      <div class="task-card-top">
       <el-tag effect="plain">{{ tr(`stage_${item.stage}`) }}</el-tag>
       <DeliveryMenu :label="tr('more')" :icon="MoreFilled" icon-only>
        <RouterLink :to="`/delivery/tasks/${item.business_id}`">{{ tr('open') }}</RouterLink>
        <RouterLink v-if="item.project_id" :to="`/projects/${item.project_id}`">{{ tr('project') }}</RouterLink>
        <el-button @click="router.push({path:'/delivery/tasks/'+item.business_id,query:{settings:'1'}})">{{ tr('settings') }}</el-button>
       </DeliveryMenu>
      </div>
      <RouterLink class="task-link" :data-shared-transition="item.business_id" :to="`/delivery/tasks/${item.business_id}`">
       <h2>{{ item.title }}</h2><p v-if="item.customer">{{ item.customer }}</p>
       <span>{{ tr(`status_${item.status}`) }} · </span><time>{{ formatDate(item.updated_at) }}</time>
      </RouterLink>
     </article>
    </div>
   </template>
   <template v-else-if="task">
    <section class="stage-content" @dragover.prevent @drop="dropFiles">
     <div class="command-row">
      <nav v-if="!props.public" class="phase-tabs" :aria-label="tr('stages')">
       <button v-for="stage in stages" :key="stage" type="button" :aria-current="currentStage===stage?'step':undefined" :aria-pressed="tab===stage" :aria-label="tr('stage_'+stage)" @click="tab=stage">
        <span class="full-text">{{ tr('stage_'+stage) }}</span><span class="short-text">{{ tr('short_'+stage) }}</span>
       </button>
      </nav>
      <nav v-else class="customer-tabs" :aria-label="tr('stages')">
       <button type="button" :aria-pressed="tab==='select'" :aria-label="tr('selection')" @click="tab='select'">{{ tr('short_select') }}</button>
       <button v-if="task.allow_original&&round" type="button" :aria-pressed="tab==='download'" :aria-label="tr('downloadPhotos')" @click="tab='download'">{{ tr('short_download') }}</button>
       <button v-if="availableFinal" type="button" :aria-pressed="tab==='retouch'" :aria-label="tr('finals')" @click="tab='retouch'">{{ tr('short_retouch') }}</button>
      </nav>
      <div v-if="!notPublished" class="tools">
       <DeliveryMenu :icon="Search" :label="tr('searchPhotos')" icon-only :active="!!search">
      <el-input v-model="search" :prefix-icon="Search" clearable :placeholder="tr('searchPhotos')" :aria-label="tr('searchPhotos')"/>
       </DeliveryMenu>
       <DeliveryMenu :icon="Filter" :label="tr('filters')" icon-only :active="!!photoFilter||!!group||tab==='download'">
        <template v-if="tab==='download'">
         <strong>{{ tr('downloadStars') }}</strong>
         <div class="download-ratings" role="group" :aria-label="tr('downloadStars')">
          <button v-for="n in [5,4,3,2,1]" :key="n" type="button" :aria-pressed="downloadStars.includes(n)"
            :aria-label="tr('ratingStars',{count:n})+' ('+number(clientStarCounts[n]||0)+')'" @click="toggleDownloadStar(n)">
           <span>{{ number(n) }}<el-icon><StarFilled v-if="downloadStars.includes(n)"/><Star v-else/></el-icon></span>
           <small>{{ number(clientStarCounts[n]||0) }}</small>
          </button>
         </div>
        </template>
       <el-select v-if="tab!=='download'" v-model="photoFilter" clearable :placeholder="tr('allPhotos')" :aria-label="tr('allPhotos')">
        <template v-if="tab==='retouch'">
         <el-option v-if="!props.public" value="draft" :label="tr('draft')"/>
         <el-option value="pending" :label="tr('revision_pending')"/>
        </template>
        <template v-else>
         <el-option v-if="tab==='select'" value="selected" :label="tr('selectedOnly')"/>
         <el-option value="0" :label="tr('ratingUnrated')"/>
         <el-option v-for="n in [5,4,3,2,1]" :key="n" :value="String(n)" :label="tr('ratingStars',{count:n})"/>
         <el-option v-if="showProofTools" value="wanted" :label="tr('preload')"/>
        </template>
       </el-select>
       <el-select v-model="group" filterable clearable :placeholder="tr('group')" :aria-label="tr('group')">
        <el-option v-for="g in groups" :key="g" :value="g" :label="g"/>
       </el-select>
       <el-button text @click="resetFilters(tab==='download')">{{ tr(tab==='download'?'resetDownloadFilters':'clearFilters') }}</el-button>
      </DeliveryMenu>
       <template v-if="!props.public">
        <button v-if="activeTask&&tab!=='select'" type="button" class="icon-link" :aria-label="tr(batchMode?'exitBatch':'batchMode')" :title="tr('batchMode')" :aria-pressed="batchMode" @click="batchMode=!batchMode"><el-icon><Select/></el-icon></button>
       <DeliveryMenu v-if="batchMode" :label="tr('selectedCount',{count:checked.length})">
        <el-button @click="checked=photos.map(p=>p.business_id)">{{ tr('selectFiltered') }}</el-button>
        <el-button @click="checked=[]">{{ tr('clearChecked') }}</el-button>
        <template v-if="showProofTools">
         <span>{{ tr('ratingBatch') }}</span>
         <DeliveryStars :model-value="0" :disabled="!checked.length||blocked" size="large" @change="rateChecked"/>
         <el-button :disabled="!checked.length||blocked" @click="rateChecked(0)">{{ tr('ratingClear') }}</el-button>
         <el-button :disabled="!checked.length||blocked" @click="addCheckedToPreload">{{ tr('preload') }}</el-button>
        </template>
        <el-select v-model="assigningGroup" allow-create filterable clearable default-first-option :placeholder="tr('group')" :aria-label="tr('group')">
         <el-option v-for="g in groups" :key="g" :value="g" :label="g"/>
        </el-select>
        <el-button :disabled="!checked.length||blocked" @click="action('group',assigningGroup,{photo_ids:checked})">{{ tr('applyGroup') }}</el-button>
       </DeliveryMenu>
        <DeliveryMenu v-if="showProofTools" :icon="MoreFilled" :label="tr('stageActions')" icon-only>
         <el-button v-if="tab==='upload'" text :icon="Folder" :disabled="blocked||!activeTask" @click="chooseDirectory">{{ tr('uploadDirectory') }}</el-button>
         <el-button v-if="tab==='upload'&&!round&&task.stage==='upload'" text :disabled="blocked||!activeTask||!proofPhotos.length" @click="action('stage','cull')">{{ tr('startCull') }}</el-button>
         <el-button v-if="tab==='upload'" text :disabled="publishBlocked||!proofPhotos.length" @click="publishAndShare">{{ tr(round?'reopen':'publishAndShare') }}</el-button>
         <template v-else>
        <span>{{ tr('ratingSummary',{five:starCounts[5],four:starCounts[4],three:starCounts[3],two:starCounts[2],one:starCounts[1],unrated:starCounts[0]}) }}</span>
        <span>{{ publishDescription }}</span>
        <el-button text @click="photoFilter='wanted'">{{ tr('preloadWantedCount',{count:preloadWantedCount}) }}</el-button>
        <el-button text :disabled="!preloadWanted.length||blocked" @click="downloadZip('proof',preloadWanted)">{{ tr('preloadOwnerExport') }}</el-button>
        <el-button text type="danger" :disabled="blocked||!activeTask||!cleanupLowStar.length" @click="openCleanup">{{ tr('cleanup') }} · {{ number(cleanupLowStar.length) }}</el-button>
         </template>
        </DeliveryMenu>
        <DeliveryMenu v-if="tab==='select'&&selected.length" icon-only :label="tr('exportSelection')" :icon="Download">
         <el-button text  :disabled="busy" :icon="Download" @click="exportList">{{ tr('exportCSV') }}</el-button><el-button text  :disabled="busy" @click="exportTXT">{{ tr('exportTXT') }}</el-button><el-button text  :disabled="busy" @click="localPicker?.click()">{{ tr('matchOriginals') }}</el-button><el-button text  :disabled="busy" @click="downloadZip('proof')">{{ tr('exportOriginals') }}</el-button>
         <el-button text v-if="isWindows" :disabled="blocked" @click="copyOpen=true">{{ tr('localCopy') }}</el-button>
        </DeliveryMenu>
        <DeliveryMenu v-if="tab==='retouch'" icon-only :label="tr('versions')" :icon="Document">
         <span>{{ tr('retouchCounts',{selected:number(selected.length),finals:number(finalCount),linked:number(finals.filter(p=>p.source_id&&selected.includes(p.source_id)).length)}) }}</span>
         <p v-if="missingFinals.length">{{ tr('missingFinals',{count:missingFinals.length}) }} · {{ missingFinals.map(p=>p.filename).join(', ') }}</p>
         <el-checkbox v-model="showVersions">{{ tr('allVersions') }}</el-checkbox>
         <el-button text :disabled="blocked||!availableFinal" @click="downloadZip('final')">{{ tr('downloadFinals') }}</el-button>
        </DeliveryMenu>
        <template v-if="tab==='upload'">
         <button type="button" class="primary" :disabled="blocked||!activeTask" @click="chooseUpload('proof')">{{ tr('uploadProof') }}</button>
        </template>
        <button v-if="tab==='cull'" type="button" class="primary" :disabled="publishBlocked||!proofPhotos.length" @click="publishAndShare">{{ tr(round?'short_reopen':'publishAndShare') }}</button>
        <template v-if="tab==='select'&&round">
         <span class="brief">{{ selectionLabel() }}</span>
         <button v-if="round.status==='submitted'" type="button" class="primary" :disabled="blocked||!activeTask" @click="confirmAction('confirm')">{{ tr('short_confirm') }}</button>
         <span v-else class="brief">{{ tr(`round_${round.status}`) }}</span>
        </template>
        <template v-if="tab==='retouch'">
         <span v-if="task.received_at" class="brief">{{ tr('received') }}</span>
         <button type="button" :class="drafts.length?'icon-link':'primary'" :aria-label="tr('uploadFinal')" :disabled="blocked||!activeTask||round?.status!=='confirmed'" @click="chooseUpload('final')"><el-icon v-if="drafts.length"><Upload/></el-icon><template v-else>{{ tr('uploadFinal') }}</template></button>
         <button v-if="drafts.length" type="button" class="primary" :disabled="blocked||!activeTask||round?.status!=='confirmed'" @click="confirmAction('publish_final')">{{ tr('publishFinal') }} · {{ number(drafts.length) }}</button>
        </template>
       </template>
      </div>
      <div v-if="props.public&&round||tab==='retouch'&&revisions.length" :class="props.public?'customer-bar':'revision-tools'">
       <template v-if="tab==='select'&&round">
        <strong>{{ selectionLabel() }}</strong>
        <button v-if="canSelect||submitting" class="primary" type="button" :disabled="saving||blocked||saveError" @click="submitSelection">{{ tr(saving?'saving':'submit') }}</button>
        <span v-else>{{ tr(expired&&round.status==='open'?'expired':`round_${round.status}`) }}</span>
       </template>
       <template v-if="tab==='download'">
        <span>{{ tr('downloadSelectedCount',{count:number(downloadIDs.length)}) }}</span>
        <button class="primary" type="button" :disabled="!downloadIDs.length||blocked" @click="downloadZip('proof',downloadIDs)">{{ tr('downloadProofs') }}</button>
       </template>
       <template v-if="tab==='retouch'">
       <DeliveryMenu v-if="revisions.length||canRequest" :icon="ChatDotRound" :label="tr('revisionList',{count:pendingRevisions.length})" :active="!!pendingRevisions.length" wide>
        <p v-if="canRequest&&!requests.length">{{ tr('revisionHint') }}</p>
        <el-button v-if="!props.public&&pendingRevisions.length" :icon="Download" @click="exportRevisions">{{ tr('exportRevisions') }}</el-button>
        <div v-for="r in revisions" :key="r.business_id" class="revision-item">
         <button v-if="photoMap.has(r.photo_id)" class="text-link" @click="viewer=photoMap.get(r.photo_id)">{{ photoMap.get(r.photo_id)?.filename }}</button>
         <span>{{ tr('revision_'+r.status) }} · {{ formatDate(r.created_at) }}</span>
         <p>{{ r.note }}</p><p v-if="r.reply">{{ r.reply }}</p>
         <template v-if="!props.public&&r.status==='pending'">
          <span v-if="r.replacement_id">{{ tr('replacementDraft') }}</span>
          <template v-else>
           <el-button :disabled="blocked||!activeTask" @click="uploadRevision(r.business_id)">{{ tr('uploadRevision') }}</el-button>
           <el-button :disabled="blocked||!activeTask" @click="returnRevision(r)">{{ tr('returnRevision') }}</el-button>
          </template>
         </template>
        </div>
       </DeliveryMenu>
        <template v-if="props.public">
         <button v-if="canDownloadFinal" :class="task.received_at?'primary':'icon-link'" type="button" :aria-label="tr('downloadFinals')" :disabled="blocked" @click="downloadZip('final')"><el-icon><Download/></el-icon><template v-if="task.received_at">{{ tr('short_download') }}</template></button>
         <button v-if="canRequest&&requests.length" class="primary" type="button" :disabled="blocked" @click="sendFeedback">{{ tr('sendRevision',{count:requests.length}) }}</button>
         <button v-else-if="!task.received_at" class="primary" type="button" :disabled="blocked||!canReceive" @click="receive">{{ tr('confirmReceive') }}</button>
         <span v-else-if="!canDownloadFinal">{{ tr('received') }}</span>
        </template>
       </template>
      </div>
     </div>
     <p v-if="exportProgress" role="status" aria-live="polite">{{ exportProgress }}</p>
     <el-button v-if="ratingFailed" :loading="ratingSaving" @click="flushRatings">{{ tr('retryRatings') }}</el-button>
     <div v-if="saveError" class="action-bar" role="alert">
      <span>{{ tr(saveConflict?'draftConflict':'selectionError') }}</span>
      <el-button :disabled="saving" @click="adoptServerSelection">{{ tr('adoptServer') }}</el-button>
      <el-button v-if="canSelect&&savedDraftRound===round?.number" :disabled="saving" @click="saveSelection(false)">{{ tr('retrySave') }}</el-button>
     </div>
     <div v-if="preloadError" class="action-bar" role="alert">
      <span>{{ tr('preloadError') }}</span>
      <el-button @click="adoptPreload">{{ tr('preloadAdopt') }}</el-button>
      <el-button @click="savePreload">{{ tr('retrySave') }}</el-button>
     </div>
      <DeliveryMenu v-if="(uploading||failedCount||queuedCount)&&!props.public" :label="tr('uploadProgress',{done:queue.filter(q=>q.status==='done').length,total:queue.length})+(failedCount?' · '+tr('upload_failed'):'')" wide><div class="inline-actions"><strong>{{ tr('uploadProgress',{done:number(queue.filter(q=>q.status==='done').length),total:number(queue.length)}) }}</strong><span class="upload-concurrency">{{ tr('uploadConcurrency') }}</span><el-button v-if="uploading" @click="stopUploads">{{ tr('stopQueue') }}</el-button><template v-else><el-button :disabled="!failedCount" @click="retryFailedUploads">{{ tr('retryFailedCount',{count:failedCount}) }}</el-button><el-button :disabled="!queuedCount" @click="continueUploads">{{ tr('continueUploadCount',{count:queuedCount}) }}</el-button><el-button v-if="failedCount" @click="clearFailed">{{ tr('clearFailed') }}</el-button></template></div><ul><li v-for="(q,i) in queue.filter(q=>q.status!=='done')" :key="i"><span>{{ q.file.name }}</span><span>{{ tr(`upload_${q.status}`) }}</span><small v-if="q.error" class="upload-error">{{ q.error }}</small></li></ul><el-button v-if="!uploading&&!queuedCount&&!failedCount" @click="queue=[]">{{ tr('clearDone') }}</el-button></DeliveryMenu>
     <el-empty v-if="!photos.length&&!loading" :description="tr(notPublished?'notPublished':'noPhotos')"/>
     <DeliveryGallery :namespace="namespace" :task="task.business_id" :photos="visible" :token="token" :code="code" :client="userRatings" :ratings="clientRatings"
      :checked="checked" :batch-mode="batchMode" :disabled="blocked" :readonly="readOnlyStars" @open="cardClick" @rate="changeRating">
      <template #default="{photo}">
       <span v-if="photo.kind==='final'">{{ photo.published_batch?tr('batch',{batch:photo.published_batch}):tr('draft') }}<template v-if="!props.public"> · {{ tr(photo.source_id?'linked':'unlinked') }}</template></span>
       <el-button @click="viewer=photo">{{ tr('viewLarge') }}</el-button>
       <el-button v-if="showProofTools&&canPreload" :disabled="blocked" @click="togglePreloadWanted(photo)">{{ tr(preloadState(photo)==='wanted'?'removePreload':'preload') }}</el-button>
       <el-button v-if="canDownload(photo)" :disabled="blocked" @click="download(photo)">{{ tr('download') }}</el-button>
       <el-input v-if="props.public&&tab==='select'&&round" :model-value="notes[photo.business_id]" type="textarea" :disabled="!canSelect||saveConflict" :placeholder="tr('photoNote')" :aria-label="tr('photoNote')" @update:model-value="setNote(photo.business_id,$event)"/>
       <p v-else-if="!props.public&&round?.notes?.[photo.business_id]">{{ round.notes[photo.business_id] }}</p>
       <p v-if="revisionFor(photo)">{{ revisionFor(photo)?.note }}</p>
       <el-input v-else-if="canRequest&&photo.kind==='final'" :model-value="feedback[photo.business_id]" type="textarea" :disabled="blocked" :placeholder="tr('revisionNote')" :aria-label="tr('revisionNote')" @update:model-value="setFeedback(photo,$event)"/>
      </template>
     </DeliveryGallery>
     <el-pagination v-if="photos.length>60" v-model:current-page="page" :page-size="60" :total="photos.length" layout="prev, pager, next"/>
     </section>
   </template>
  </main>
  <input ref="revisionFile" class="file-picker" type="file" accept="image/jpeg,image/png,image/webp,image/gif" @change="chooseRevision"/>
  <DeliveryLocalCopy v-if="isWindows&&!props.public" v-model="copyOpen" :photos="selectedPhotos"/>
  <input ref="directoryPicker" class="file-picker" type="file" webkitdirectory multiple @change="addFiles"/><input ref="picker" class="file-picker" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple @change="addFiles"/><input ref="localPicker" class="file-picker" type="file" webkitdirectory multiple @change="matchFiles"/>
  <el-drawer v-model="settingsOpen" :title="createMode?tr('newSelectionProject'):tr('settings')" size="min(600px,96vw)" :close-on-click-modal="false"><el-form label-position="top" @submit.prevent="saveSettings"><el-form-item :label="tr('name')"><el-input v-model="form.title" maxlength="120"/></el-form-item><el-form-item :label="tr('customer')"><el-input v-model="form.customer" maxlength="120"/></el-form-item><el-form-item :label="tr('description')"><el-input v-model="form.description" type="textarea" maxlength="4000"/></el-form-item><el-form-item :label="tr('internalNote')"><el-input v-model="form.internal_note" type="textarea" maxlength="4000"/></el-form-item><div class="form-row"><el-form-item :label="tr('limitMode')"><el-select v-model="form.limit_mode"><el-option v-for="m in ['unlimited','max','exact']" :key="m" :value="m" :label="tr(`limit_${m}`)"/></el-select></el-form-item><el-form-item v-if="form.limit_mode!=='unlimited'" :label="tr('limit')"><el-input-number v-model="form.selection_limit" :min="1" :max="10000"/></el-form-item></div><el-form-item :label="tr('publishMinRating')"><el-select v-model="form.publish_min_rating"><el-option v-for="n in [1,2,3,4,5]" :key="n" :value="n" :label="tr('ratingStars',{count:n})"/></el-select><p class="form-hint">{{ tr('publishMinRatingHint') }}</p></el-form-item><el-form-item :label="tr('deadline')"><el-date-picker v-model="form.deadline" type="datetime" value-format="YYYY-MM-DDTHH:mm:ssZ"/></el-form-item><el-form-item :label="tr('expiry')"><el-date-picker v-model="form.expires_at" type="datetime" value-format="YYYY-MM-DDTHH:mm:ssZ"/></el-form-item><el-form-item :label="tr('accessCode')"><el-input v-model="form.access_code" type="password" show-password autocomplete="new-password" :placeholder="task?.has_access_code?tr('keepCode'):tr('optionalCode')" :maxlength="128"/></el-form-item><el-checkbox v-if="task?.has_access_code" v-model="form.clear_access_code">{{ tr('clearCode') }}</el-checkbox><div><el-checkbox v-model="form.allow_original">{{ tr('allowOriginal') }}</el-checkbox></div><div><el-checkbox v-model="form.allow_revision" :disabled="!!pendingRevisions.length">{{ tr('allowRevision') }}</el-checkbox></div><div><el-checkbox v-model="form.allow_download">{{ tr('allowDownload') }}</el-checkbox></div></el-form><div v-if="task&&!createMode" class="task-lifecycle"><el-select :model-value="task.status" :disabled="busy" @change="(v:string)=>confirmAction('status',v)"><el-option v-for="s in ['active','paused','completed','archived','cancelled']" :key="s" :value="s" :label="tr(`status_${s}`)"/></el-select><el-button v-if="task.shared" type="danger" plain :disabled="busy" @click="confirmAction('revoke')">{{ tr('revoke') }}</el-button></div><template #footer><el-button @click="settingsOpen=false">{{ tr('cancel') }}</el-button><el-button type="primary" :loading="busy" @click="saveSettings">{{ tr('save') }}</el-button></template></el-drawer>
  <el-dialog v-model="shareOpen" :title="tr('share')" width="min(460px,94vw)"><div class="qr-content"><img v-if="qr" :src="qr" :alt="tr('qr')"/><el-input :model-value="link" readonly :aria-label="tr('shareLink')"/><el-button @click="copyLink">{{ tr('copyLink') }}</el-button><el-button :icon="Download" @click="saveQR">{{ tr('downloadQR') }}</el-button></div></el-dialog>
  <el-dialog v-model="historyOpen" :title="tr('history')" width="min(640px,94vw)"><ul class="history-list"><li v-for="(event,i) in detail?.events" :key="i"><span>{{ tr(`event_${event.action}`) }}</span><time>{{ formatDate(event.at) }}</time></li></ul><h3>{{ tr('roundHistory') }}</h3><div v-for="r in detail?.rounds" :key="r.number" class="history-round"><strong>{{ tr('roundNumber',{number:r.number}) }} · {{ tr(`round_${r.status}`) }}</strong><span>{{ tr('selectedCount',{count:r.selected_ids.length}) }}</span></div></el-dialog>
  <el-dialog :model-value="!!viewer" class="delivery-viewer" fullscreen :title="viewer?.filename" @opened="viewerStage?.focus()" @close="viewer=undefined">
   <template v-if="viewer&&task">
    <div ref="viewerStage" class="viewer-stage" tabindex="0" @touchstart.passive="viewerTouchStart" @touchend="viewerTouchEnd" @touchcancel="viewerTouchCancel" @keydown="viewerKey">
     <DeliveryImage :key="viewer.business_id" large :task="task.business_id" :photo="viewer.business_id" :filename="viewer.filename" :token="token" :code="code" :retry-label="tr('retry')"/>
    </div>
    <div class="viewer-actions" @keydown="viewerKey">
     <button type="button" class="icon-link" :aria-label="tr('previous')" @click="nextPhoto(-1)"><el-icon><ArrowLeft/></el-icon></button>
     <DeliveryStars v-if="viewer.kind==='proof'" :namespace="namespace" :model-value="userRatings?clientRating(viewer):viewer.rating" :readonly="readOnlyStars" size="large" :disabled="blocked" @change="changeRating(viewer!,$event)"/>
     <button type="button" class="icon-link" :aria-label="tr('next')" @click="nextPhoto(1)"><el-icon><ArrowRight/></el-icon></button>
     <DeliveryMenu v-if="showProofTools||canDownload(viewer)" :icon="MoreFilled" :label="tr('more')" icon-only>
     <el-button text v-if="showProofTools&&canPreload" :disabled="blocked" @click="togglePreloadWanted(viewer)">{{ tr(preloadState(viewer)==='wanted'?'removePreload':'preload') }}</el-button>
     <el-button text v-if="canDownload(viewer)" :disabled="blocked" @click="download(viewer)">{{ tr('download') }}</el-button>
     </DeliveryMenu>
     <el-button v-if="canRequest&&requests.length" type="primary" :disabled="blocked" @click="sendFeedback">{{ tr('sendRevision',{count:requests.length}) }}</el-button>
    </div>
    <div class="viewer-details">
     <p v-if="!props.public&&round?.notes?.[viewer.business_id]" class="customer-note">{{ round.notes[viewer.business_id] }}</p>
     <el-input v-if="props.public&&viewer.kind==='proof'" :model-value="notes[viewer.business_id]" type="textarea" :disabled="!canSelect||saveConflict" :placeholder="tr('photoNote')" :aria-label="tr('photoNote')" @update:model-value="setNote(viewer!.business_id,$event)"/>
     <p v-if="revisionFor(viewer)">{{ revisionFor(viewer)?.note }}</p>
     <el-input v-else-if="viewer.kind==='final'&&canRequest" :model-value="feedback[viewer.business_id]" type="textarea" :disabled="blocked" :placeholder="tr('revisionNote')" :aria-label="tr('revisionNote')" @update:model-value="setFeedback(viewer!,$event)"/>
     <el-select v-if="!props.public&&viewer.kind==='final'&&!viewer.published_batch&&!viewer.previous_id" :model-value="viewer.source_id" filterable clearable :placeholder="tr('linkSource')" :disabled="blocked" @change="(v:string)=>action('link',undefined,{photo_ids:[viewer!.business_id],source_id:v||null})">
      <el-option v-for="p in proofPhotos" :key="p.business_id" :value="p.business_id" :label="`${p.group_name} / ${p.filename}`"/>
     </el-select>
    </div>
   </template>
  </el-dialog>
  <el-dialog v-model="matchOpen" :title="tr('matchOriginals')" width="min(820px,96vw)"><p>{{ tr('matchCounts',{matched:matchedCount,total:matches.length}) }}</p><div v-for="m in matches" :key="m.photo.business_id" class="match-row"><strong>{{ m.photo.filename }}</strong><el-select v-if="m.candidates.length>1" v-model="m.file" value-key="webkitRelativePath" :placeholder="tr('ambiguous')"><el-option v-for="(f,i) in m.candidates" :key="i" :label="f.webkitRelativePath||f.name" :value="f"/></el-select><span v-else>{{ m.file?(m.file.webkitRelativePath||m.file.name):tr('missing') }}</span></div><template #footer><el-button @click="exportList">{{ tr('exportCSV') }}</el-button><el-button type="primary" :disabled="matchedCount!==matches.length||!matchedCount" :loading="busy" @click="exportLocal">{{ tr('exportMatched') }}</el-button></template></el-dialog>
  <DeliveryCleanupDialog v-if="!props.public&&task" v-model="cleanupOpen" :task-id="task.business_id" :photos="detail?.photos||[]" :rounds="detail?.rounds||[]" @export-zip="exportLowStars" @purged="onPurged"/>
 </div>
</template>

<style scoped>
.delivery-app{min-height:100dvh;color:var(--ink)}
.delivery-top,.top-actions,.command-row,.tools,.list-tools,.customer-tabs,.phase-tabs,.customer-bar,.action-bar,.task-card-top,.preferences,.viewer-actions,.task-lifecycle,.inline-actions{display:flex;align-items:center;gap:8px}
.delivery-top{min-height:56px;padding:4px max(24px,calc((100vw - 1460px)/2));border-bottom:1px solid var(--line)}
.delivery-top.has-navigation-drawer{padding-left:max(68px,calc((100vw - 1460px)/2))}
.delivery-top h1{min-width:0;margin:0 0 0 6px;padding-left:14px;border-left:1px solid var(--line-strong);font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand-icon,.brand-label{flex:none;font-size:17px}.brand-icon{color:var(--accent);font-size:20px}
.top-actions,.tools,.list-tools h1+.menu-trigger{margin-left:auto}
.icon-link,.text-link,.primary,.customer-tabs button,.phase-tabs button{display:inline-flex;align-items:center;justify-content:center;background:none;border:0;cursor:pointer;color:inherit;text-decoration:none;font-size:14px;gap:5px}
.icon-link{flex:none;min-height:36px;min-width:36px;color:var(--ink-soft);font-size:18px;border-radius:8px}
.icon-link[aria-pressed=true],.icon-link:hover,.text-link,.task-link:hover{color:var(--accent);background-color:var(--el-color-primary-light-9)}
.primary{padding:0 14px;min-height:34px;border-radius:10px;color:var(--accent-ink);background:var(--accent);font-size:13px;font-weight:600}
.primary:hover:not(:disabled){background:var(--accent-hover)}
.delivery-main{max-width:1508px;padding:8px 24px 40px;margin:auto}
.list-tools{padding:8px 0 16px}.list-tools h1{margin:0 auto 0 0;font-size:20px}.list-tools small,.brief{color:var(--muted);font-size:13px}
.command-row{min-height:52px;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--line)}
.tools,.top-actions{gap:2px}.tools{flex-wrap:wrap}.tools .primary,.tools .brief{margin-left:10px}
.customer-tabs,.phase-tabs{gap:22px}
.customer-tabs button,.phase-tabs button{padding:0;min-height:50px;border-bottom:2px solid transparent;font-size:14px;color:var(--ink-soft)}
.customer-tabs [aria-pressed=true],.phase-tabs [aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:600}
.short-text{display:none}
.customer-bar{gap:12px;font-size:13px;padding-left:10px}
.download-ratings{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}
.download-ratings button{display:grid;justify-items:center;align-content:center;gap:2px;min-height:50px;border:1px solid transparent;border-radius:8px;padding:2px 0;background:var(--el-fill-color-light);color:var(--el-text-color-regular);cursor:pointer}
.download-ratings button:hover,.download-ratings button:focus-visible{border-color:var(--el-color-primary)}
.download-ratings button[aria-pressed=true]{background:var(--el-color-primary-light-9);color:var(--el-color-primary);border-color:currentColor}
.download-ratings span{display:flex;align-items:center;gap:3px;font-size:14px;font-weight:600}
.download-ratings small{font-size:12px;font-variant-numeric:tabular-nums}
.task-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(264px,1fr));gap:16px}
.task-card{border-radius:14px;padding:12px 18px 18px;min-width:0}
.task-link{display:block;color:inherit;text-decoration:none;overflow-wrap:anywhere}
.task-link h2{font-size:18px;margin:14px 0}.task-link p,.task-link span,.task-link time{font-size:13px;color:var(--muted)}
.task-card-top,.preferences{justify-content:space-between}
.file-picker{display:none}
.action-bar,.task-lifecycle,.inline-actions,.viewer-actions{flex-wrap:wrap}
.action-bar{padding:12px 0}.task-lifecycle{margin-top:12px}
.viewer-actions{justify-content:center;margin:10px 0;color:white}
.viewer-actions .icon-link,.viewer-actions :deep(.menu-trigger){color:white}
.viewer-details{margin:auto;max-width:720px;white-space:pre-wrap;overflow-wrap:anywhere}
.viewer-stage{background:#16191d;outline:none;touch-action:pan-y}
:global(body .el-dialog.delivery-viewer){height:100dvh;max-height:100dvh;margin:0!important;padding:0;border:0;border-radius:0!important;background:#16191d!important;color:white;box-shadow:none!important}
:global(body .delivery-viewer .el-dialog__header){padding:16px 48px 12px 16px}
:global(body .delivery-viewer .el-dialog__close){color:white}
:global(body .delivery-viewer .el-dialog__title){overflow-wrap:anywhere;color:white}
:global(body .delivery-viewer .el-dialog__body){color:white;padding:0;max-height:none;overflow:visible}
.viewer-details{padding:0 12px 20px}
.viewer-actions .icon-link:hover,.viewer-actions :deep(.menu-trigger:hover){background:#34383e}
.delivery-app :deep(.el-checkbox__label){white-space:normal}
.delivery-app :deep(.el-checkbox){height:auto;min-height:36px;max-width:100%}
.access-form{max-width:360px;display:grid;gap:16px;margin:12vh auto}
.form-row{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.form-hint,.upload-concurrency{font-size:12px;color:var(--muted)}
.qr-content{text-align:center}.qr-content img{display:block;width:min(300px,80vw);margin:auto}
.qr-content .el-input{margin:16px 0}
.history-list{padding:0;list-style:none}
.history-list li,.history-round,.match-row{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.match-row .el-select{width:60%}
.upload-error{color:var(--el-color-danger);overflow-wrap:anywhere}
.revision-item{display:grid;gap:6px;border-bottom:1px solid var(--line);padding-bottom:8px}
@media(max-width:1080px){.full-text{display:none}.short-text{display:inline}.phase-tabs{gap:14px}}
@media(max-width:768px){
 .delivery-top{min-height:50px;padding:3px 12px;gap:6px}
 .delivery-top h1{font-size:15px;padding-left:10px;margin-left:4px}
 .brand-label{font-size:15px}.brand-icon{font-size:18px}
 .delivery-main{padding:0 12px 24px}
 .customer .delivery-main{padding-bottom:calc(84px + env(safe-area-inset-bottom))}
 .customer-bar{position:fixed;bottom:0;left:0;right:0;z-index:30;min-height:58px;justify-content:space-between;padding:8px 14px calc(8px + env(safe-area-inset-bottom));background:var(--surface-overlay);border-top:1px solid var(--line);gap:4px}
 .customer-bar .primary{min-height:40px}
 .customer-bar :deep(.menu-trigger){flex:0 1 auto}
 .command-row{min-height:46px;gap:0}
 .phase-tabs{width:100%;justify-content:space-between;gap:6px}
 .customer-tabs{gap:14px}
 .customer-tabs button,.phase-tabs button{font-size:13px;min-height:44px}
 .tools{gap:0;min-height:44px}
 .icon-link{min-height:44px;min-width:38px}
 .tools .primary,.tools .brief{margin-left:6px}
 .list-tools{padding:10px 0}.list-tools h1{font-size:17px}
 .task-grid{grid-template-columns:minmax(0,1fr)}
 .form-row{grid-template-columns:minmax(0,1fr);gap:0}
 .history-list li,.match-row{flex-direction:column;gap:6px}.match-row .el-select{width:100%}
 .viewer-stage :deep(.delivery-image.large){height:clamp(160px,calc(100dvh - 224px),70dvh)}
 .viewer-actions{gap:0}.viewer-actions :deep(.star-button){width:clamp(30px,10vw,44px)}
}
@media(max-width:380px){.customer-tabs{gap:9px}.customer-bar{padding-left:8px;padding-right:8px}.customer-bar .primary{padding:0 8px}}
</style>
