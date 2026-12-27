import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 详情专用覆盖必须晚于全站玻璃层加载，否则 glass.css 的 !important 会再次覆盖图片舞台与 Dock。
describe('灵感图详情样式加载顺序', () => {
  it('inspiration-detail.css 位于 glass.css 之后', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8')
    const glass = source.indexOf("import './glass.css'")
    const detail = source.indexOf("import './inspiration-detail.css'")
    expect(glass).toBeGreaterThanOrEqual(0)
    expect(detail).toBeGreaterThan(glass)
  })

  it('只读详情画布按图片真实比例自适应，不再固定为 4:5', () => {
    const page = readFileSync(resolve(process.cwd(), 'src/views/EditorPage.vue'), 'utf8')
    expect(page).toContain("'--detail-image-ratio': String(width / height)")
    expect(page).toContain('aspectRatio: `${width} / ${height}`')
    expect(page).toContain(':style="detailStageStyle"')
    expect(page).toContain('width: min(100%, calc(min(calc(100dvh - 110px), 920px) * var(--detail-image-ratio, 0.8)))')
    expect(page).not.toContain('aspect-ratio: 4 / 5;')
  })
})
