<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Check } from '@element-plus/icons-vue'
import type { DeliveryPhoto } from '../api/delivery'
import DeliveryImage from './DeliveryImage.vue'
import DeliveryStars from './DeliveryStars.vue'
import DeliveryMenu from './DeliveryMenu.vue'

/** 单张只显示照片、当前角色的星级和文件名。文件详情与操作经点击文件名打开，触屏无需悬停。 */
const props=defineProps<{
 namespace:string; task:string; token?:string; code?:string; photos:DeliveryPhoto[]; checked:string[]
 batchMode:boolean; client:boolean; ratings:Record<string,number>; readonly:boolean; disabled:boolean
}>()
const emit=defineEmits<{ open:[photo:DeliveryPhoto]; rate:[photo:DeliveryPhoto,value:number] }>()
const {t}=useI18n()
const tr=(key:string,args:Record<string,string|number>={})=>t(`${props.namespace}.${key}`,args)
</script>

<template>
  <div class="photo-grid">
    <article v-for="photo in photos" :key="photo.business_id" class="delivery-tile">
      <div class="photo-media" role="button" tabindex="0" :aria-pressed="batchMode?checked.includes(photo.business_id):undefined"
        :aria-label="tr(batchMode?'choosePhoto':'viewPhoto',{name:photo.filename})"
        @keydown.enter.self.prevent="emit('open',photo)" @keydown.space.self.prevent="emit('open',photo)" @click="emit('open',photo)">
        <DeliveryImage :task="task" :photo="photo.business_id" :filename="photo.filename" :token="token" :code="code" :retry-label="tr('retry')" />
        <span v-if="batchMode" class="mark" aria-hidden="true"><el-icon v-if="checked.includes(photo.business_id)"><Check/></el-icon></span>
      </div>
      <DeliveryStars v-if="photo.kind==='proof'" :namespace="namespace" :label="photo.filename+' · '+tr('rating')" :model-value="client?ratings[photo.business_id]||0:photo.rating" size="small"
        :disabled="disabled" :readonly="readonly" @change="emit('rate',photo,$event)"/>
      <DeliveryMenu :label="photo.filename" filename>
        <strong>{{ photo.filename }}</strong>
        <span v-if="photo.group_name">{{ photo.group_name }}</span>
        <slot :photo="photo"/>
      </DeliveryMenu>
    </article>
  </div>
</template>

<style scoped>
.photo-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(208px,1fr));gap:20px 16px;margin:18px 0}
.delivery-tile{min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:2px;font-size:14px}
.photo-media{width:100%;display:grid;position:relative;cursor:zoom-in;border-radius:9px;overflow:hidden;margin-bottom:4px}
.photo-media[aria-pressed]{cursor:pointer}
.photo-media[aria-pressed="true"],.photo-media:focus-visible{outline:3px solid var(--el-color-primary);outline-offset:2px}
.photo-media:hover{outline:2px solid var(--el-color-primary);outline-offset:2px}
.mark{position:absolute;top:8px;right:8px;width:26px;height:26px;display:grid;place-items:center;border-radius:50%;border:2px solid white;background:#14182080;color:white}
[aria-pressed="true"] .mark{background:var(--el-color-primary)}
@media(max-width:768px){.photo-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 10px}.delivery-tile{font-size:13px;gap:0}}
</style>
