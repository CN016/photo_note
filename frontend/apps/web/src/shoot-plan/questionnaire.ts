import type { ShootPlanContent, ShootPlanQuestionnaire, ShootPlanStyle } from '../api/types'

/** 与后端保持一致的风格枚举；显示文案由页面按语言翻译。 */
export const SHOOT_PLAN_STYLES: ShootPlanStyle[] = ['documentary', 'fresh', 'atmospheric', 'ancient', 'relaxed', 'film']

/** 客户重点记录使用中文数据值，便于规则和 AI 直接理解；界面仍按当前语言显示。 */
export const SHOOT_PLAN_FOCUS_PRESETS = ['宝宝跑动', '牵手', '拥抱', '全家合照', '细节抓拍', '道具互动']

/** 景别固定顺序，页面编辑和导出都按远景到特写排列。 */
export const SHOOT_PLAN_SHOT_KEYS = ['wide', 'full', 'medium', 'close', 'detail'] as const
export type ShootPlanShotKey = typeof SHOOT_PLAN_SHOT_KEYS[number]

/** 创建空问卷，数组字段必须非空数组，避免 Element Plus 绑定 null。 */
export function emptyShootPlanQuestionnaire(): ShootPlanQuestionnaire {
  return { people: '', people_count: 0, baby_age: '', baby_gender: '', location: '', time: '', styles: [], dislikes: '', focus: [], props: '', notes: '' }
}

/** 创建五档景别的空策划，供尚未生成或后端字段缺失时使用。 */
export function emptyShootPlanContent(): ShootPlanContent {
  return {
    summary: '',
    shot_sizes: SHOOT_PLAN_SHOT_KEYS.map(key => ({ key, count: 0, note: '' })),
    compositions: [],
    lighting: { direction: '', mood: '', tips: [] },
    actions: [],
  }
}

/** 补齐后端可能返回 null 的数组字段，避免模板对 undefined 调 forEach。 */
export function normalizeShootPlanQuestionnaire(value?: Partial<ShootPlanQuestionnaire> | null): ShootPlanQuestionnaire {
  return {
    ...emptyShootPlanQuestionnaire(),
    ...(value || {}),
    styles: Array.isArray(value?.styles) ? [...value.styles] : [],
    focus: Array.isArray(value?.focus) ? [...value.focus] : [],
  }
}

/** 按固定五档顺序补齐景别，未知项忽略，保证编辑器和导出结构稳定。 */
export function normalizeShootPlanContent(value?: Partial<ShootPlanContent> | null): ShootPlanContent {
  const byKey = new Map<string, { count: number; note: string }>()
  for (const item of value?.shot_sizes || []) {
    if (SHOOT_PLAN_SHOT_KEYS.includes(item.key)) byKey.set(item.key, { count: Number(item.count) || 0, note: item.note || '' })
  }
  return {
    summary: value?.summary || '',
    shot_sizes: SHOOT_PLAN_SHOT_KEYS.map(key => ({ key, count: byKey.get(key)?.count ?? 0, note: byKey.get(key)?.note ?? '' })),
    compositions: Array.isArray(value?.compositions) ? value.compositions.map(item => ({ name: item.name || '', note: item.note || '' })) : [],
    lighting: { direction: value?.lighting?.direction || '', mood: value?.lighting?.mood || '', tips: Array.isArray(value?.lighting?.tips) ? [...value.lighting.tips] : [] },
    actions: Array.isArray(value?.actions) ? value.actions.map(item => ({ group: item.group || '', ideas: Array.isArray(item.ideas) ? [...item.ideas] : [] })) : [],
  }
}

/** 景别总张数用于页面摘要，不作为后端校验依据。 */
export function shootPlanShotTotal(value: ShootPlanContent): number {
  return value.shot_sizes.reduce((total, item) => total + (Number(item.count) || 0), 0)
}
