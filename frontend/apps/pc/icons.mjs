/** 从业务 Web 已锁定版本的 Element Plus 渲染桌面图标；品牌母版直接复用安卓资源。 */
import { createRequire } from 'node:module'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
const require = createRequire(new URL('../web/package.json', import.meta.url))
const { h } = require('vue')
const { renderToString } = require('vue/server-renderer')
const icons = require('@element-plus/icons-vue')
const root = new URL('./fallback/icons/', import.meta.url)
await mkdir(root, { recursive: true })
for (const name of ['ArrowLeft', 'RefreshRight', 'FolderOpened', 'Minus', 'FullScreen', 'CopyDocument', 'Close', 'Connection']) {
  await writeFile(new URL(name + '.svg', root), await renderToString(h(icons[name])))
}
await copyFile(new URL('../android/assets/lightnote-icon.svg', import.meta.url), new URL('LightNote.svg', root))
const notice = await readFile(new URL('../web/node_modules/@element-plus/icons-vue/LICENSE', import.meta.url), 'utf8')
await writeFile(new URL('../THIRD_PARTY_NOTICES.txt', root), 'Element Plus Icons · https://github.com/element-plus/element-plus-icons\n\n' + notice)
