import { describe, expect, it } from 'vitest'
import type { DeliveryPhoto } from '../api/delivery'
import { canSubmitCount, exportParts, noteText, publishedFinals, roundProofs, settingsForm } from './workflow'
import { planLocalCleanup, removeLocalFiles, scanLocalDirectory, type LocalDirectoryHandle } from './localCleanup'
import zh from '../i18n/delivery.zh-CN.json'
import en from '../i18n/delivery.en-US.json'
import publicZh from '../i18n/public-delivery.zh-CN.json'
import publicEn from '../i18n/public-delivery.en-US.json'

/** 全部是内存合成记录，不使用真实照片、目录与用户数据。 */
function photo(id:string, batch?:number, prior?:string):DeliveryPhoto{
  return {business_id:id,kind:batch===undefined?'proof':'final',task_id:'task',filename:id+'.jpg',bytes:200,group_name:'',preview_bytes:50,rating:1,source_id:null,published_batch:batch||0,previous_id:prior}
}

describe('交付流程规则',()=>{
 it('设置只提交严格字段，关闭口令时也不发送任务标识与分享状态',()=>{
  const input={...settingsForm(),business_id:'task',stage:'cull',shared:true,version:9,project_id:'project',allow_revision:true}
  expect(settingsForm(input)).toEqual({...settingsForm(),allow_revision:true})
  expect(settingsForm().allow_revision).toBe(false)
 })
 it('仅当前选片快照入选，过滤补传和精修',()=>{
  const all=[photo('A'),photo('B'),photo('C',1)]
  expect(roundProofs(all,{photo_ids:['A','C']})).toEqual([all[0]])
  expect(roundProofs(all)).toEqual([])
 })
 it('成片草稿不覆盖旧图，多轮返修仅保留已发布末版与独立成片',()=>{
  const first=photo('A',1),gift=photo('gift',1),draft=photo('B',0,'A')
  expect(publishedFinals([first,gift,draft])).toEqual([first,gift])
  const last=photo('C',3,'B')
  expect(publishedFinals([first,gift,{...draft,published_batch:2},last])).toEqual([gift,last])
 })
 it('必须选满、最多和无限模式按实际数量校验',()=>{
  expect(canSubmitCount({limit_mode:'exact',selection_limit:2},1)).toBe(false)
  expect(canSubmitCount({limit_mode:'exact',selection_limit:2},2)).toBe(true)
  expect(canSubmitCount({limit_mode:'max',selection_limit:3},4)).toBe(false)
  expect(canSubmitCount({limit_mode:'unlimited',selection_limit:0},3)).toBe(true)
 })
 it('分包按文件名自然序，超限在创建作业前失败',()=>{
  expect(exportParts([photo('10'),photo('2'),photo('1')],1500).map(part=>part.map(p=>p.filename))).toEqual([['1.jpg','2.jpg'],['10.jpg']])
  expect(()=>exportParts([photo('1')],710)).toThrow('single_file_too_large')
 })
 it('中文与非 BMP 字符按 Unicode 计数',()=>{
  expect(noteText('字'.repeat(1999)+'𠀀尾')).toEqual('字'.repeat(1999)+'𠀀')
 })
 it('摄影师与客户双语键一致',()=>{
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(publicZh).sort()).toEqual(Object.keys(publicEn).sort())
 })
 it('两张低星指向同一原件均不能自动删除',()=>{
  const a=photo('A')
  const plan=planLocalCleanup([a,{...a,business_id:'other'}],[{name:'A.jpg',path:'A.jpg',size:1}])
  expect(plan.matched).toBe(0)
  expect(plan.ambiguous).toBe(2)
 })
 it('扫描达到深度限制或读取失败必须报告；文件变动后拒绝删除',async()=>{
  let removed=false
  const root:LocalDirectoryHandle={kind:'directory',name:'root',getDirectoryHandle:async()=>root,removeEntry:async()=>{removed=true},async *values(){
   yield {kind:'file' as const,name:'X.jpg',getFile:async()=>{throw new Error('denied')}}
   yield root
  }}
  expect((await scanLocalDirectory(root,10,0)).truncated).toBe(true)
  const plan=planLocalCleanup([photo('A')],[{name:'A.jpg',path:'A.jpg',size:1,handle:{kind:'file',name:'A.jpg',getFile:async()=>new File(['new'],'A.jpg')}}])
  expect((await removeLocalFiles(root,plan,{deleteOriginals:true,deleteRaw:false})).failed).toEqual(['A.jpg'])
  expect(removed).toBe(false)
 })
})
