import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { i18n, setLocale } from './i18n'
import { router } from './router'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/notification/style/css'
// ElMessageBox 通过服务方法调用，不会由模板组件的按需解析自动加载样式。
import 'element-plus/es/components/message-box/style/css'
// 引入组件库完整暗色令牌，确保日期选择器、菜单和挂到 body 的弹层共享暗色状态。
import 'element-plus/theme-chalk/dark/css-vars.css'
import './style.css'
import './glass.css'
import './inspiration-detail.css'
import './refined-ui.css'
import './swiftui-theme.css'
import { initializeTheme } from './theme'
import { installBackendHealthMonitor } from './backendHealth'
import { initializePlatform } from './platform'
import { installNavigationMotion } from './motion/navigationMotion'
import { installRoutePrefetch } from './routePrefetch'
import { notifyNativePageReady } from '../../../packages/platform-adapters'

/** SPA 启动时同步根节点语言状态，再挂载共享 Web 应用。 */
document.documentElement.lang = i18n.global.locale.value
document.title = i18n.global.t('common.brand')
initializeTheme()
const app = createApp(App)
app.use(createPinia())
app.use(i18n)
app.use(router)
app.provide('setLocale', setLocale)
installBackendHealthMonitor(router)
installNavigationMotion(router)
installRoutePrefetch(router)
app.mount('#app')
initializePlatform(router)
// 两次动画帧确保 Vue 已提交首帧，原生启动页再退场。
requestAnimationFrame(() => requestAnimationFrame(notifyNativePageReady))
