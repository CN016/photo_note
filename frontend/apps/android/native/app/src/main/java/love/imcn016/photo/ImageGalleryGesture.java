package love.imcn016.photo;

/** 应用内照片预览的纯计算部分：把一次横向手势转换为相邻索引，便于无设备单元测试。 */
final class ImageGalleryGesture {
    private ImageGalleryGesture() {}

    /**
     * 横向位移达到阈值且明显大于纵向位移时切换上一张或下一张；返回边界内的索引。
     * 左滑（deltaX 为负）前进到下一张，右滑返回上一张；其它手势保持当前索引。
     */
    static int targetIndex(int index, int total, float deltaX, float deltaY, float threshold) {
        if (index < 0 || index >= total) return index;
        if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) return index;
        int target = index + (deltaX < 0 ? 1 : -1);
        if (target < 0 || target >= total) return index;
        return target;
    }
}
