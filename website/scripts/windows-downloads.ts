import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/** 官网测试包只取本批桌面产物。测试版始终独立于正式版发布开关，失败时禁止构建出空链接。 */
export function windowsDownloads(env: Record<string, string>): Plugin {
  const enabled = env.VITE_WINDOWS_BUNDLED_DOWNLOADS === 'true'
  const base = env.VITE_WINDOWS_ASSET_BASE || '/releases/windows'
  if (enabled && !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(base)) throw new Error('Windows 下载必须使用官网同源路径')
  const files = new Map<string, { data: Buffer; mime: string }>()
  let metadata: object | null = null
  function prepare() {
    if (!enabled || metadata) return
    const pc = fileURLToPath(new URL('../../frontend/apps/pc/', import.meta.url))
    const { version } = JSON.parse(readFileSync(join(pc, 'tauri.conf.json'), 'utf8'))
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Windows 版本号无效')
    const filename = `lightnote-${version}-windows-x64-unsigned.exe`
    const path = join(pc, 'artifacts', filename)
    const binary = readFileSync(path)
    const sha256 = createHash('sha256').update(binary).digest('hex')
    if (binary.toString('ascii', 0, 2) !== 'MZ' || sha256 !== readFileSync(path + '.sha256', 'utf8').trim().split(/\s+/)[0].toLowerCase()) {
      throw new Error('Windows 安装器格式或校验值错误，请重新构建 PC 客户端')
    }
    const url = `${base}/${filename}`
    const checksumUrl = url + '.sha256'
    metadata = { schema: 1, version, channel: 'unsigned-test', variants: [{ abi: 'x64', filename, bytes: binary.length, sha256, url, checksumUrl }] }
    files.set(url, { data: binary, mime: 'application/octet-stream' })
    files.set(checksumUrl, { data: Buffer.from(`${sha256}  ${filename}\n`), mime: 'text/plain' })
    files.set(base + '/release.json', { data: Buffer.from(JSON.stringify(metadata, null, 2)), mime: 'application/json' })
  }
  return {
    name: 'verified-windows-downloads',
    buildStart: prepare,
    resolveId(id) { if (id === 'virtual:windows-downloads') return '\0windows-downloads' },
    load(id) {
      if (id !== '\0windows-downloads') return
      prepare()
      return 'export default ' + JSON.stringify(metadata)
    },
    generateBundle() {
      for (const [url, file] of files) this.emitFile({ type: 'asset', fileName: url.slice(1), source: file.data })
    },
    configureServer(server) {
      if (!enabled) return
      prepare()
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] || ''
        if (!path.startsWith(base + '/')) return next()
        const file = files.get(path)
        if (!file) { res.statusCode = 404; res.end(); return }
        res.setHeader('Content-Type', file.mime)
        res.setHeader('Content-Length', file.data.length)
        res.end(req.method === 'HEAD' ? undefined : file.data)
      })
    },
    configurePreviewServer(server) {
      if (!enabled) return
      // 预览直接读取 dist，缺包时不能把 SPA 首页当成安装器。
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] || ''
        if (!path.startsWith(base + '/')) return next()
        if (!/^lightnote-\d+\.\d+\.\d+-windows-x64-unsigned\.exe(?:\.sha256)?$/.test(path.slice(base.length + 1)) && path !== base + '/release.json') {
          res.statusCode = 404; res.end(); return
        }
        try {
          const data = readFileSync(join(server.config.root, server.config.build.outDir, path.slice(1)))
          res.setHeader('Content-Type', path.endsWith('.exe') ? 'application/octet-stream' : path.endsWith('.json') ? 'application/json' : 'text/plain')
          res.setHeader('Content-Length', data.length)
          res.end(req.method === 'HEAD' ? undefined : data)
        } catch { res.statusCode = 404; res.end() }
      })
    },
  }
}
