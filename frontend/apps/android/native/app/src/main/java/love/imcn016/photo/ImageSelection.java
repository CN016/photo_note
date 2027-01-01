package love.imcn016.photo;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;

/** 保持用户点选顺序的图片选择集合；只保存相册 URI，不持有原始图片或临时文件。 */
final class ImageSelection {
    private final LinkedHashSet<String> selected = new LinkedHashSet<>();

    /** 切换选中状态，返回切换后的结果；同一条目重复切换不会产生重复项。 */
    boolean toggle(String value) {
        if (value == null || value.isEmpty()) return false;
        if (!selected.remove(value)) selected.add(value);
        return selected.contains(value);
    }

    void add(String value) {
        if (value != null && !value.isEmpty()) selected.add(value);
    }

    void remove(String value) {
        selected.remove(value);
    }

    boolean isSelected(String value) {
        return selected.contains(value);
    }

    int size() {
        return selected.size();
    }

    /** 返回与界面点选顺序一致的同列表副本，供结果 Intent 和状态恢复使用。 */
    List<String> snapshot() {
        return new ArrayList<>(selected);
    }

    /** 配置变更后恢复选择；只接受非空字符串，保持原有选中顺序。 */
    void restore(Collection<String> values) {
        selected.clear();
        if (values == null) return;
        for (String value : values) add(value);
    }
}
