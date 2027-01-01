package love.imcn016.photo;

import static org.junit.Assert.*;

import java.util.Arrays;
import org.junit.Test;

/** 应用内相册选择逻辑的纯单元测试，无需设备或模拟器。 */
public class ImageSelectionTest {
    @Test public void togglesWithoutDuplicatesAndKeepsSelectionOrder() {
        var selection = new ImageSelection();
        assertTrue(selection.toggle("content://photos/2"));
        assertTrue(selection.toggle("content://photos/1"));
        assertFalse(selection.toggle("content://photos/2"));
        assertEquals(1, selection.size());
        assertTrue(selection.toggle("content://photos/2"));
        assertEquals(Arrays.asList("content://photos/1", "content://photos/2"), selection.snapshot());
        assertFalse(selection.toggle(""));
    }

    @Test public void restoresOnlyValidEntriesAndIgnoresNulls() {
        var selection = new ImageSelection();
        selection.restore(Arrays.asList("content://photos/3", "", null, "content://photos/1"));
        assertEquals(Arrays.asList("content://photos/3", "content://photos/1"), selection.snapshot());
        selection.remove("content://photos/3");
        assertFalse(selection.isSelected("content://photos/3"));
        assertEquals(1, selection.size());
    }

    @Test public void horizontalSwipeSelectsAdjacentPhotoAndStopsAtBounds() {
        assertEquals(1, ImageGalleryGesture.targetIndex(0, 3, -80f, 10f, 56f));
        assertEquals(0, ImageGalleryGesture.targetIndex(1, 3, 80f, -10f, 56f));
        assertEquals(1, ImageGalleryGesture.targetIndex(1, 3, 20f, 0f, 56f));
        assertEquals(1, ImageGalleryGesture.targetIndex(1, 3, -80f, 90f, 56f));
        assertEquals(0, ImageGalleryGesture.targetIndex(0, 3, 80f, 0f, 56f));
        assertEquals(2, ImageGalleryGesture.targetIndex(2, 3, -80f, 0f, 56f));
    }
}
