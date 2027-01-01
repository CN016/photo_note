/** 录音文件的统一载荷：正文只保存上传后的附件引用，二进制由受控文件接口保存。 */
export interface ProjectAudioRecording {
  blob: Blob
  fileName: string
  contentType: string
  durationMs: number
}

const AUDIO_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'] as const

/** 按浏览器支持顺序选择录音格式；优先体积更小的 Opus，旧版 Safari 使用 AAC/MP4。 */
export function chooseAudioRecordingMime(supported: (type: string) => boolean): string {
  return AUDIO_MIME_CANDIDATES.find(type => supported(type)) ?? ''
}

/** 附件数据类型只保留基础 MIME，避免把 codecs 参数写入节点后影响旧客户端识别。 */
export function audioAttachmentContentType(mimeType: string): string {
  return mimeType.toLowerCase().includes('mp4') ? 'audio/mp4' : 'audio/webm'
}

/** 录音文件名使用浏览器本地时间，便于用户在多端附件列表中辨认先后顺序。 */
export function recordingFileName(contentType: string, date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `recording-${stamp}.${contentType === 'audio/mp4' ? 'm4a' : 'webm'}`
}

/** 录音界面和正文播放卡片共用分秒格式，超过一小时时保留小时位。 */
export function formatRecordingDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(durationMs) ? durationMs : 0) / 1000))
  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return `${totalMinutes}:${String(seconds).padStart(2, '0')}`
  return `${Math.floor(totalMinutes / 60)}:${String(totalMinutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}
