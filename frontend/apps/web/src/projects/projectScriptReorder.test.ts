import { describe, expect, it } from 'vitest'
import { extractProjectImages } from '../scripts/projectImages'
import { swapProjectImageNodes } from './projectScriptReorder'

const doc = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: '标题' }] },
    { type: 'inspirationImage', attrs: { src: 'inspiration://a', width: 100, layout: 'original' } },
    { type: 'paragraph', content: [{ type: 'text', text: '中间文字' }] },
    { type: 'projectAttachment', attrs: { storekey: 'local_1.png', fileName: '图二.png', contentType: 'image/png', fileSize: 1 } },
    { type: 'projectAttachment', attrs: { storekey: 'local_pdf', fileName: '文档.pdf', contentType: 'application/pdf', fileSize: 1 } },
  ],
}

describe('拍摄模式照片换位', () => {
  it('交换正文中的两个图片节点，保持段落与其他附件结构不变', () => {
    const next = swapProjectImageNodes(doc, [1], [3])
    expect(next).not.toBeNull()
    expect(extractProjectImages(next)).toMatchObject([
      { kind: 'attachment', storekey: 'local_1.png', nodePath: [1] },
      { kind: 'inspiration', inspirationId: 'a', nodePath: [3] },
    ])
    expect((next!.content as Array<{ type: string }>)[0]!.type).toBe('paragraph')
    expect((next!.content as Array<{ type: string }>)[2]!.type).toBe('paragraph')
    expect((next!.content as Array<{ type: string }>)[4]!.type).toBe('projectAttachment')
    expect(extractProjectImages(doc).map(item => item.kind)).toEqual(['inspiration', 'attachment'])
  })

  it('保留图片节点上的完成标记，且不修改原始文档引用', () => {
    const marked = JSON.parse(JSON.stringify(doc)) as typeof doc
    ;(marked.content[1] as { attrs: Record<string, unknown> }).attrs.shotCompleted = true
    const next = swapProjectImageNodes(marked, [1], [3])
    expect(extractProjectImages(next)[1]!.shotCompleted).toBe(true)
    expect(extractProjectImages(marked)[0]!.shotCompleted).toBe(true)
    expect(next).not.toBe(marked)
  })

  it('相同路径、越界路径或非图片节点返回空，不产生半完成交换', () => {
    expect(swapProjectImageNodes(doc, [1], [1])).toBeNull()
    expect(swapProjectImageNodes(doc, [1], [9])).toBeNull()
    expect(swapProjectImageNodes(doc, [0], [1])).toBeNull()
    expect(swapProjectImageNodes(doc, [1], [4])).toBeNull()
    expect(swapProjectImageNodes(null, [1], [3])).toBeNull()
  })
})
