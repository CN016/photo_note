import { describe, expect, it } from 'vitest'
import { detailNoteLines } from './inspirationDetailCaption'

describe('灵感详情整图备注的紧凑展示行', () => {
  it('移除空行和行尾空白，避免备注里的空段落在详情底部撑出大片留白', () => {
    expect(detailNoteLines('引导：\n\n\n拍摄方法：\n   \n空镜、无人')).toEqual(['引导：', '拍摄方法：', '空镜、无人'])
  })

  it('保留每行前导空格、标点和原始文字顺序，不改写用户内容', () => {
    expect(detailNoteLines('  室内窗边  \n第二行，保留标点。\n\n第三行')).toEqual(['  室内窗边', '第二行，保留标点。', '第三行'])
  })

  it('兼容 CRLF、结尾空行和全空白备注', () => {
    expect(detailNoteLines('第一行\r\n\r\n第二行\r\n')).toEqual(['第一行', '第二行'])
    expect(detailNoteLines(' \n\t\n')).toEqual([])
    expect(detailNoteLines('')).toEqual([])
  })
})
