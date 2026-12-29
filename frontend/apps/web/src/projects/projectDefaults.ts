import { galleryChinaDay } from '../galleryCalendar'
import { formatProjectDay } from './projectCalendar'

/**
 * 新建拍摄策划的默认标题：按北京时间取当前年月日，年份始终来自系统时间。
 * 文案随当前 locale 格式化；用户仍可在创建表单内改成自定义名称。
 */
export function defaultProjectTitle(locale: string, now: Date = new Date()): string {
  return formatProjectDay(galleryChinaDay(now), locale)
}
