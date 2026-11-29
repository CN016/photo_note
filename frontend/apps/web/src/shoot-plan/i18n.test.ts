import { describe, expect, it } from 'vitest'
import shootPlanZh from '../i18n/shoot-plan.zh-CN.json'
import shootPlanEn from '../i18n/shoot-plan.en-US.json'
import publicQuestionnaireZh from '../i18n/public-questionnaire.zh-CN.json'
import publicQuestionnaireEn from '../i18n/public-questionnaire.en-US.json'

/** 递归收集点分键，确保中英文页面文案键集合完全一致。 */
function keys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object' ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`])
}

describe('shoot plan i18n', () => {
  it('拍摄策划页中英文键一致', () => {
    expect(keys(shootPlanZh).sort()).toEqual(keys(shootPlanEn).sort())
  })

  it('公开问卷页中英文键一致', () => {
    expect(keys(publicQuestionnaireZh).sort()).toEqual(keys(publicQuestionnaireEn).sort())
  })
})
