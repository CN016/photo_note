import type { PaletteColor } from '../../../../packages/image-processing/src'

/** 色环扇区只包含绘制所需的纯数据，组件不重新计算颜色或像素。 */
export interface ColorRingSegment {
  key: string
  hex: string
  label: string
  percentage: number
  start: number
  dash: number
}

/** 按累计占比计算圆环虚线段；留出 1.4 单位间隙，极小占比仍保留可见宽度。 */
export function buildColorRingSegments(
  palette: PaletteColor[],
  otherPercentage: number,
  otherLabel: string,
  circumference: number,
): ColorRingSegment[] {
  let offset = 0
  const colors = palette.map((color, index) => ({ key: `${color.hex}-${index}`, hex: color.hex, label: color.hex, percentage: color.percentage }))
  if (otherPercentage > 0) colors.push({ key: 'other', hex: '', label: otherLabel, percentage: otherPercentage })
  return colors.map(color => {
    const start = offset
    offset += color.percentage
    return { ...color, start, dash: Math.max(0.8, (color.percentage / 100) * circumference - 1.4) }
  })
}
