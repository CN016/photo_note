/**
 * 画布文字、图片水印和锚点导出使用的文档字体栈。
 *
 * 全站界面常规文字由 SwiftUI 主题使用系统字体（--font-ui）；这里的字体栈只服务
 * 文档内容测量与导出，避免图片预览和成片采用不同字形。优先选择可免费商用的
 * Noto Sans SC、思源黑体，再回退到操作系统自带中文字体，不打包商业字体。
 */
export const UI_FONT_STACK = '"Noto Sans SC", "Source Han Sans SC", "Source Han Sans CN", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif'
