declare module 'virtual:windows-downloads' {
  /** 构建未启用 Windows 测试版时为空，页面继续按正式发布配置展示。 */
  const release: {
    version: string
    variants: [{ abi: 'x64'; filename: string; url: string; checksumUrl: string; bytes: number; sha256: string }]
  } | null
  export default release
}
