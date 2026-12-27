/** 访问码只进 HTTPS 请求头。Android 代理仅转发标准授权头，UTF-8 编码也避免中文被浏览器拒绝。
 * 此处仅编码传输，服务端仍需校验分享令牌、访问码和下载权限。 */
export function deliveryCodeHeaders(code: string): Record<string, string> {
  if (!code) return {}
  const encoded = btoa(Array.from(new TextEncoder().encode(code), byte => String.fromCharCode(byte)).join(''))
  return { Authorization: `DeliveryCode ${encoded}` }
}
