<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { loadDeliveryImage } from '../images/detailImages'
const props = defineProps<{ task: string; photo: string; filename: string; token?: string; code?: string; large?: boolean; retryLabel: string }>()
const root = ref<HTMLElement>(); const src=ref(''); const failed=ref(false)
let generation=0
let observer: IntersectionObserver | undefined
/** 列表仅在接近视口时请求缩略图；大图和相邻图预读共享有界缓存，避免消耗整页高清流量和公开限额。 */
async function load(){
 const stamp=++generation;failed.value=false
 try{
  const blob=await loadDeliveryImage(props.task,props.photo,props.token,props.code,!props.large)
  if(stamp!==generation)return; if(src.value)URL.revokeObjectURL(src.value);src.value=URL.createObjectURL(blob)
 }catch{if(stamp===generation)failed.value=true}
}
/** 滚动、筛选和换图时释放旧的 Blob URL；不支持观察器的容器直接请求缩略图。 */
function reset(){
  generation++
  observer?.disconnect()
  if(src.value) URL.revokeObjectURL(src.value)
  src.value=''
  failed.value=false
}
function observe(){
  reset()
  if (props.large || !root.value || typeof IntersectionObserver === 'undefined') { void load(); return }
  const stamp=generation
  observer=new IntersectionObserver(entries=>{
    if(stamp!==generation || !entries.some(item=>item.isIntersecting))return
    observer?.disconnect()
    void load()
  },{rootMargin:'240px'})
  observer.observe(root.value)
}
onMounted(observe)
watch(()=>[props.task,props.photo,props.token,props.code,props.large],observe)
onBeforeUnmount(reset)
</script>
<template><div ref="root" class="delivery-image" :class="{large}"><img v-if="src" :src="src" :alt="filename" decoding="async"/><el-button v-else-if="failed" @click.stop="load">{{ retryLabel }}</el-button><span v-else aria-hidden="true"></span></div></template>
<style scoped>
/* 图片脱离网格的自动行计算，避免竖图按固有高度撑大行轨道后被外层裁切。 */
.delivery-image{position:relative;min-width:0;min-height:0;width:100%;aspect-ratio:4/3;display:grid;place-items:center;background:var(--el-fill-color-light);overflow:hidden}
.delivery-image img{position:absolute;inset:0;width:100%;height:100%;min-height:0;object-fit:contain;object-position:center}
.delivery-image.large{aspect-ratio:auto;height:65dvh;background:#16191d}
</style>
