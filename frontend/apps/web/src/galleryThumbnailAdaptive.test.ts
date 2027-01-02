import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('灵感库大图格自适应原图', () => {
  it('图库缩略图按显示像素判断，超过缩略图分辨率时改用原图', () => {
    const page = source('./views/GalleryPage.vue')
    const thumbnail = source('./components/InspirationThumbnail.vue')
    expect(page).toContain('<InspirationThumbnail :record="item" detail-transition adaptive-resolution />')
    expect(thumbnail).toContain('adaptiveResolution?: boolean')
    expect(thumbnail).toContain('thumbnailNeedsOriginalResolution(')
    expect(thumbnail).toContain('displayNeedsOriginal')
    expect(thumbnail).toContain('loadDetailImage(key, fileVersion)')
    expect(thumbnail).toContain('class="thumbnail-image thumbnail-highres"')
    expect(thumbnail).toContain('.thumbnail-highres.ready { opacity: 1; }')
  })

  it('原图只在接近视口时请求，离开视口释放并在卸载时清理对象地址', () => {
    const thumbnail = source('./components/InspirationThumbnail.vue')
    expect(thumbnail).toContain('resolutionObserver = new IntersectionObserver(entries => {')
    expect(thumbnail).toContain("rootMargin: '320px 0px'")
    expect(thumbnail).toContain('if (!near) { releaseHighResolution(); return }')
    expect(thumbnail).toContain('if (needsOriginal) void loadHighResolution()')
    expect(thumbnail).toContain('if (props.adaptiveResolution && isNearViewport.value && displayNeedsOriginal.value) void loadHighResolution()')
    expect(thumbnail).toContain("if (version !== highResVersion || !element.value) return")
    expect(thumbnail).toContain('releaseHighResolution()\n  resizeObserver?.disconnect()')
    expect(thumbnail).toContain('URL.revokeObjectURL(highResUrl.value)')
  })

  it('浏览器不能直接解码原图时改用 1800px 兼容预览，失败则保留缩略图', () => {
    const thumbnail = source('./components/InspirationThumbnail.vue')
    expect(thumbnail).toContain('@error="highResImageFailed"')
    expect(thumbnail).toContain("const { previewObjectUrl } = await import('../../../../packages/image-processing/src')")
    expect(thumbnail).toContain('const url = await previewObjectUrl(blob, 1800)')
    expect(thumbnail).toContain('highResFailed = true')
    expect(thumbnail).toContain('v-if="failed && !previewUrl && !detailUrl && !highResUrl"')
  })
})
