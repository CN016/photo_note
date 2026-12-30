<script setup lang="ts">
import { computed, onMounted, provide, reactive, shallowRef, type Component } from 'vue'
import {
  matchedRouteKey,
  routeLocationKey,
  routerViewLocationKey,
  useRouter,
  type RouteLocationNormalizedLoaded,
  type RouteRecordNormalized,
} from 'vue-router'
import { loadPrimarySectionPreview } from '../primarySectionPreview'

/**
 * 跟手滑动时在页面下方直接渲染目标一级栏目的真实组件。
 * 页面被隔离在 inert 预览层里，不接收点击；路由对象由本组件提供，避免 useRoute 读到当前旧页面。
 */
const props = defineProps<{ path: string }>()
const router = useRouter()
const resolved = router.resolve(props.path)
const targetRecord = resolved.matched[resolved.matched.length - 1]
// 每个预览持有独立的路由记录副本，页面注册的离开守卫不会污染真实路由记录。
const previewRecord = targetRecord
  ? ({ ...targetRecord, leaveGuards: new Set(), updateGuards: new Set() } as unknown as RouteRecordNormalized)
  : undefined
const previewRoute = reactive({
  ...resolved,
  matched: previewRecord ? [...resolved.matched.slice(0, -1), previewRecord] : [...resolved.matched],
}) as unknown as RouteLocationNormalizedLoaded
provide(routeLocationKey, previewRoute)
provide(matchedRouteKey, computed(() => previewRecord))
provide(routerViewLocationKey, shallowRef(previewRoute))

const component = shallowRef<Component | null>(null)
onMounted(async () => {
  component.value = await loadPrimarySectionPreview(router, props.path)
})
</script>

<template>
  <component :is="component" v-if="component" />
</template>
