import type { ShootPlanContent, ShootPlanQuestionnaire, ShootPlanRecord, ShootPlanReference } from '../api/types'
import { SHOOT_PLAN_SHOT_KEYS, type ShootPlanShotKey } from './questionnaire'

/** 导出 HTML 需要的本地化文案；由页面传入，保持导出内容与当前界面语言一致。 */
export interface ShootPlanExportLabels {
  lang: string
  title: string
  project: string
  shooting: string
  generated: string
  generatedRules: string
  generatedAi: string
  summary: string
  shotSizes: string
  total: string
  composition: string
  lighting: string
  direction: string
  mood: string
  tips: string
  actions: string
  tags: string
  references: string
  noReferences: string
  questionnaire: string
  people: string
  styles: string
  props: string
  dislikes: string
  shotSize: Record<ShootPlanShotKey, string>
  exportedAt: string
}

/** 参考图导出项包含已读取的缩略图 data URL；读取失败时 dataUrl 为空只显示说明。 */
export interface ShootPlanExportImage {
  reference: ShootPlanReference
  dataUrl: string
}

// 所有用户内容都可能包含尖括号，导出前必须转义，避免把客户备注当成 HTML 执行。
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function paragraph(value: string): string {
  return escapeHtml(value).replaceAll('\n', '<br>')
}

// 标签颜色只用于导出文档内的视觉分组，不表达业务状态，也不依赖主题变量。
const tagColors: Record<string, string> = {
  scene: '#dbeafe',
  people: '#dcfce7',
  shot: '#fef3c7',
  style: '#f3e8ff',
  light: '#ffe4e6',
  prop: '#e2e8f0',
}

/** 生成可直接发给客户预览的自包含 HTML；不引用外部脚本、字体或图片地址。 */
export function buildShootPlanHtml(record: ShootPlanRecord, labels: ShootPlanExportLabels, images: ShootPlanExportImage[], shootMeta: string, generatedAt: string): string {
  const plan: ShootPlanContent = record.plan
  const questionnaire: ShootPlanQuestionnaire = record.questionnaire
  const styles = (questionnaire.styles || []).join(' / ')
  const people = [questionnaire.people, questionnaire.people_count > 0 ? `${questionnaire.people_count}` : ''].filter(Boolean).join(' · ')
  const references = images.length
    ? `<div class="references">${images.map(item => `
      <figure class="reference">
        ${item.dataUrl ? `<img src="${item.dataUrl}" alt="${escapeHtml(item.reference.file_name || '')}">` : '<div class="reference-placeholder"></div>'}
        <figcaption>${paragraph(item.reference.reason || '')}</figcaption>
      </figure>`).join('')}</div>`
    : `<p class="muted">${escapeHtml(labels.noReferences)}</p>`
  const generated = record.generated_by === 'ai' ? labels.generatedAi : labels.generatedRules
  return `<!doctype html>
<html lang="${escapeHtml(labels.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(record.title)} · ${escapeHtml(labels.title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 40px 20px 64px; background: #f6f5f2; color: #242422; font: 15px/1.75 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  main { width: min(960px, 100%); margin: 0 auto; background: #fff; border: 1px solid #e3e0da; border-radius: 16px; padding: 40px 48px; }
  h1 { margin: 0 0 8px; font-size: 28px; line-height: 1.35; }
  h2 { margin: 32px 0 12px; padding-bottom: 8px; border-bottom: 1px solid #eee9e1; font-size: 18px; }
  .meta { margin: 0; color: #6b675f; font-size: 13px; }
  .badge { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: 999px; background: #f1eee8; color: #6b675f; font-size: 12px; }
  .summary { margin: 20px 0 0; padding: 16px 18px; border-radius: 12px; background: #faf8f4; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 9px 8px; border-bottom: 1px solid #f0ece5; text-align: left; vertical-align: top; font-size: 14px; }
  th { color: #6b675f; font-weight: 500; }
  .count { width: 60px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .list { margin: 0; padding-left: 20px; }
  .list li { margin: 4px 0; }
  .tag { display: inline-block; margin: 0 6px 6px 0; padding: 2px 10px; border-radius: 999px; font-size: 12px; }
  .references { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 16px; }
  .reference { margin: 0; border: 1px solid #ece7df; border-radius: 10px; overflow: hidden; background: #faf8f4; }
  .reference img, .reference-placeholder { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #eeeae3; }
  .reference figcaption { padding: 8px 10px; font-size: 12px; color: #6b675f; }
  .muted { color: #8a857b; }
  footer { margin-top: 36px; padding-top: 14px; border-top: 1px solid #eee9e1; color: #8a857b; font-size: 12px; }
  @media print { body { padding: 0; background: #fff; } main { width: 100%; border: 0; border-radius: 0; padding: 12mm; } }
  @media (max-width: 640px) { body { padding: 16px 8px 32px; } main { padding: 22px 18px; border-radius: 12px; } h1 { font-size: 22px; } }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(record.title)}</h1>
  <p class="meta">${escapeHtml(shootMeta)}<span class="badge">${escapeHtml(labels.generated)}: ${escapeHtml(generated)}</span></p>
  <section class="summary"><strong>${escapeHtml(labels.summary)}</strong><p>${paragraph(plan.summary)}</p></section>
  <section><h2>${escapeHtml(labels.shotSizes)} <span class="muted">${escapeHtml(labels.total)} ${escapeHtml(String(plan.shot_sizes.reduce((sum, item) => sum + item.count, 0)))}</span></h2>
    <table><thead><tr><th>${escapeHtml(labels.shotSizes)}</th><th class="count">${escapeHtml(labels.total)}</th><th></th></tr></thead><tbody>
    ${SHOOT_PLAN_SHOT_KEYS.map(key => {
      const item = plan.shot_sizes.find(value => value.key === key)
      return item ? `<tr><td>${escapeHtml(labels.shotSize[key])}</td><td class="count">${item.count}</td><td>${paragraph(item.note)}</td></tr>` : ''
    }).join('')}
    </tbody></table>
  </section>
  <section><h2>${escapeHtml(labels.composition)}</h2><ul class="list">${plan.compositions.map(item => `<li><strong>${escapeHtml(item.name)}</strong>${item.note ? ` — ${paragraph(item.note)}` : ''}</li>`).join('') || `<li class="muted">—</li>`}</ul></section>
  <section><h2>${escapeHtml(labels.lighting)}</h2>
    <p><strong>${escapeHtml(labels.direction)}</strong> ${paragraph(plan.lighting.direction)}</p>
    <p><strong>${escapeHtml(labels.mood)}</strong> ${paragraph(plan.lighting.mood)}</p>
    <ul class="list">${plan.lighting.tips.map(tip => `<li>${paragraph(tip)}</li>`).join('')}</ul>
  </section>
  <section><h2>${escapeHtml(labels.actions)}</h2>${plan.actions.map(action => `<p><strong>${escapeHtml(action.group)}</strong></p><ul class="list">${action.ideas.map(idea => `<li>${paragraph(idea)}</li>`).join('')}</ul>`).join('')}</section>
  <section><h2>${escapeHtml(labels.questionnaire)}</h2>
    <p><strong>${escapeHtml(labels.people)}</strong> ${paragraph(people)}</p>
    <p><strong>${escapeHtml(labels.styles)}</strong> ${paragraph(styles)}</p>
    ${questionnaire.props ? `<p><strong>${escapeHtml(labels.props)}</strong> ${paragraph(questionnaire.props)}</p>` : ''}
    ${questionnaire.dislikes ? `<p><strong>${escapeHtml(labels.dislikes)}</strong> ${paragraph(questionnaire.dislikes)}</p>` : ''}
  </section>
  <section><h2>${escapeHtml(labels.tags)}</h2><p>${record.tags.map(tag => `<span class="tag" style="background:${tagColors[tag.category] || '#eeeae3'}">${escapeHtml(tag.name)}</span>`).join('')}</p></section>
  <section><h2>${escapeHtml(labels.references)}</h2>${references}</section>
  <footer>${escapeHtml(labels.exportedAt)} ${escapeHtml(generatedAt)}</footer>
</main>
</body>
</html>`
}

/** 读取 Blob 并转为 data URL，导出 HTML 可脱离鉴权地址独立打开。 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
