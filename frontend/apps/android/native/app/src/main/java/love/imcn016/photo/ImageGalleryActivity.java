package love.imcn016.photo;

import android.Manifest;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.LruCache;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * 应用内图片相册与单图预览。纯图片文件请求由 MainActivity 转到这里，
 * 不再进入系统 Photo Picker；只读 MediaStore 元数据与用户点选的照片，
 * 返回 content URI 后仍由 MainActivity 复制到私有缓存并交给 Gecko 上传。
 */
public class ImageGalleryActivity extends AppCompatActivity {
    private static final String EXTRA_MULTIPLE = "multiple";
    private static final String STATE_SELECTED = "selected";
    private static final String STATE_PREVIEW = "preview";
    private static final String STATE_INDEX = "preview_index";
    private static final String STATE_GRID = "grid_position";
    private static final int COLUMNS = 4;
    private static final int COLOR_BACKGROUND = Color.rgb(243, 247, 254);
    private static final int COLOR_TEXT = Color.rgb(23, 43, 77);
    private static final int COLOR_MUTED = Color.rgb(117, 130, 150);
    private static final int COLOR_PRIMARY = Color.rgb(36, 91, 255);
    private static final int COLOR_PLACEHOLDER = Color.rgb(230, 234, 240);

    private boolean multiple;
    private final ImageSelection selection = new ImageSelection();
    private final List<GalleryImage> images = new ArrayList<>();
    private boolean loadingImages;
    private boolean loadedOnce;
    private boolean lastFullAccess;
    private int restoreGridPosition;
    private int previewIndex = -1;
    private boolean previewVisible;
    private int previewToken;
    private Future<?> previewTask;
    private int swipeSlop;
    private int swipeThreshold;

    private FrameLayout root;
    private LinearLayout galleryPage;
    private LinearLayout permissionPage;
    private LinearLayout previewPage;
    private LinearLayout galleryTopBar;
    private LinearLayout previewTopBar;
    private LinearLayout previewBottomBar;
    private TextView partialBanner;
    private TextView emptyView;
    private TextView previewCounter;
    private TextView previewMessage;
    private GridView grid;
    private ImageView previewImage;
    private ProgressBar previewProgress;
    private Button doneButton;
    private Button previewDoneButton;
    private Button previousButton;
    private Button nextButton;
    private Button selectButton;
    private ImageAdapter adapter;
    private LruCache<String, Bitmap> thumbnailCache;
    private final Set<String> loadingThumbnails = Collections.synchronizedSet(new HashSet<>());
    private ExecutorService mediaExecutor;
    private ExecutorService thumbnailExecutor;
    private ExecutorService previewExecutor;
    private ActivityResultLauncher<String[]> permissionLauncher;

    /** 创建只接收单/多选标记的 Intent，调用方仍须是应用内可信文件提示。 */
    static Intent createIntent(Context context, boolean multiple) {
        return new Intent(context, ImageGalleryActivity.class).putExtra(EXTRA_MULTIPLE, multiple);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        EdgeToEdge.enable(this);
        multiple = getIntent().getBooleanExtra(EXTRA_MULTIPLE, false);
        if (state != null) {
            selection.restore(state.getStringArrayList(STATE_SELECTED));
            previewVisible = state.getBoolean(STATE_PREVIEW, false);
            previewIndex = state.getInt(STATE_INDEX, -1);
            restoreGridPosition = state.getInt(STATE_GRID, 0);
        }
        swipeSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        swipeThreshold = dp(56);
        mediaExecutor = Executors.newSingleThreadExecutor();
        thumbnailExecutor = Executors.newFixedThreadPool(4);
        previewExecutor = Executors.newSingleThreadExecutor();
        int cacheKb = (int) Math.min(Runtime.getRuntime().maxMemory() / 8, 64L * 1024 * 1024) / 1024;
        thumbnailCache = new LruCache<String, Bitmap>(Math.max(4 * 1024, cacheKb)) {
            @Override protected int sizeOf(String key, Bitmap value) { return value.getByteCount() / 1024; }
        };
        permissionLauncher = registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), result -> {
            if (hasAnyAccess()) checkPermissionAndLoad();
            else showPermissionPage();
        });
        buildUi();
        setContentView(root);
        configureWindow();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (previewVisible) closePreview();
                else finish();
            }
        });
        if (hasAnyAccess()) checkPermissionAndLoad();
        else {
            showPermissionPage();
            // 首次进入只主动请求一次；用户拒绝后停留在说明页，由按钮再次触发，避免循环弹窗。
            if (state == null) requestMediaPermissions();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (root == null || previewVisible) return;
        if (hasAnyAccess()) checkPermissionAndLoad();
    }

    @Override protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putStringArrayList(STATE_SELECTED, new ArrayList<>(selection.snapshot()));
        outState.putBoolean(STATE_PREVIEW, previewVisible);
        outState.putInt(STATE_INDEX, previewIndex);
        outState.putInt(STATE_GRID, grid == null ? 0 : grid.getFirstVisiblePosition());
    }

    @Override protected void onDestroy() {
        previewToken += 1;
        if (previewTask != null) previewTask.cancel(true);
        if (mediaExecutor != null) mediaExecutor.shutdownNow();
        if (thumbnailExecutor != null) thumbnailExecutor.shutdownNow();
        if (previewExecutor != null) previewExecutor.shutdownNow();
        if (thumbnailCache != null) thumbnailCache.evictAll();
        super.onDestroy();
    }

    private void configureWindow() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        applySystemBars(false);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            applyInsets(insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()));
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(root);
    }

    private void applyInsets(Insets bars) {
        root.setPadding(bars.left, 0, bars.right, 0);
        galleryTopBar.setPadding(dp(8), bars.top, dp(8), 0);
        grid.setPadding(0, 0, 0, bars.bottom);
        previewTopBar.setPadding(dp(8), bars.top, dp(8), 0);
        previewBottomBar.setPadding(dp(8), 0, dp(8), bars.bottom);
        permissionPage.setPadding(dp(24), bars.top + dp(24), dp(24), bars.bottom + dp(24));
    }

    private void applySystemBars(boolean darkBackground) {
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setAppearanceLightStatusBars(!darkBackground);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
            .setAppearanceLightNavigationBars(!darkBackground);
    }

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(COLOR_BACKGROUND);
        buildGalleryPage();
        buildPermissionPage();
        buildPreviewPage();
    }

    private void buildGalleryPage() {
        galleryPage = new LinearLayout(this);
        galleryPage.setOrientation(LinearLayout.VERTICAL);
        galleryPage.setBackgroundColor(COLOR_BACKGROUND);
        galleryTopBar = new LinearLayout(this);
        galleryTopBar.setOrientation(LinearLayout.HORIZONTAL);
        galleryTopBar.setGravity(Gravity.CENTER_VERTICAL);
        galleryTopBar.setMinimumHeight(dp(56));

        Button cancel = textButton(getString(R.string.gallery_picker_cancel), COLOR_TEXT, COLOR_MUTED);
        cancel.setOnClickListener(view -> finish());
        galleryTopBar.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        TextView title = new TextView(this);
        title.setText(R.string.gallery_picker_title);
        title.setTextColor(COLOR_TEXT);
        title.setTextSize(17);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        galleryTopBar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        doneButton = textButton(getString(R.string.gallery_picker_done, 0), COLOR_PRIMARY, COLOR_MUTED);
        doneButton.setEnabled(false);
        doneButton.setVisibility(multiple ? View.VISIBLE : View.GONE);
        doneButton.setOnClickListener(view -> finishSelection());
        galleryTopBar.addView(doneButton, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        galleryPage.addView(galleryTopBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        partialBanner = new TextView(this);
        partialBanner.setText(R.string.gallery_picker_partial_access);
        partialBanner.setTextColor(Color.rgb(122, 84, 16));
        partialBanner.setTextSize(13);
        partialBanner.setBackgroundColor(Color.rgb(255, 244, 214));
        partialBanner.setPadding(dp(14), dp(10), dp(14), dp(10));
        partialBanner.setVisibility(View.GONE);
        partialBanner.setOnClickListener(view -> requestMediaPermissions());
        galleryPage.addView(partialBanner, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout gridContainer = new FrameLayout(this);
        grid = new GridView(this);
        grid.setNumColumns(COLUMNS);
        grid.setHorizontalSpacing(dp(2));
        grid.setVerticalSpacing(dp(2));
        grid.setStretchMode(GridView.STRETCH_COLUMN_WIDTH);
        grid.setClipToPadding(false);
        grid.setVerticalScrollBarEnabled(false);
        adapter = new ImageAdapter();
        grid.setAdapter(adapter);
        grid.setOnItemClickListener((parent, view, position, id) -> showPreview(position));
        gridContainer.addView(grid, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        emptyView = new TextView(this);
        emptyView.setText(R.string.gallery_picker_loading);
        emptyView.setTextColor(COLOR_MUTED);
        emptyView.setTextSize(14);
        emptyView.setGravity(Gravity.CENTER);
        emptyView.setVisibility(View.GONE);
        gridContainer.addView(emptyView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        galleryPage.addView(gridContainer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        root.addView(galleryPage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void buildPermissionPage() {
        permissionPage = new LinearLayout(this);
        permissionPage.setOrientation(LinearLayout.VERTICAL);
        permissionPage.setGravity(Gravity.CENTER);
        permissionPage.setBackgroundColor(COLOR_BACKGROUND);
        permissionPage.setVisibility(View.GONE);
        TextView title = new TextView(this);
        title.setText(R.string.gallery_picker_permission_title);
        title.setTextColor(COLOR_TEXT);
        title.setTextSize(20);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        permissionPage.addView(title, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView message = new TextView(this);
        message.setText(R.string.gallery_picker_permission_message);
        message.setTextColor(COLOR_MUTED);
        message.setTextSize(15);
        message.setGravity(Gravity.CENTER);
        message.setLineSpacing(0, 1.2f);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(12);
        permissionPage.addView(message, messageParams);

        Button allow = actionButton(getString(R.string.gallery_picker_permission_allow));
        allow.setOnClickListener(view -> requestMediaPermissions());
        LinearLayout.LayoutParams allowParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        allowParams.topMargin = dp(24);
        allowParams.gravity = Gravity.CENTER_HORIZONTAL;
        permissionPage.addView(allow, allowParams);
        Button settings = textButton(getString(R.string.gallery_picker_permission_settings), COLOR_PRIMARY, COLOR_MUTED);
        settings.setOnClickListener(view -> openAppSettings());
        LinearLayout.LayoutParams settingsParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        settingsParams.topMargin = dp(4);
        settingsParams.gravity = Gravity.CENTER_HORIZONTAL;
        permissionPage.addView(settings, settingsParams);
        Button cancel = textButton(getString(R.string.gallery_picker_cancel), COLOR_TEXT, COLOR_MUTED);
        cancel.setOnClickListener(view -> finish());
        LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        cancelParams.gravity = Gravity.CENTER_HORIZONTAL;
        permissionPage.addView(cancel, cancelParams);
        root.addView(permissionPage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void buildPreviewPage() {
        previewPage = new LinearLayout(this);
        previewPage.setOrientation(LinearLayout.VERTICAL);
        previewPage.setBackgroundColor(Color.BLACK);
        previewPage.setVisibility(View.GONE);
        previewTopBar = new LinearLayout(this);
        previewTopBar.setOrientation(LinearLayout.HORIZONTAL);
        previewTopBar.setGravity(Gravity.CENTER_VERTICAL);
        previewTopBar.setMinimumHeight(dp(56));
        Button back = textButton(getString(R.string.gallery_picker_preview_back), Color.WHITE, COLOR_MUTED);
        back.setOnClickListener(view -> closePreview());
        previewTopBar.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        previewCounter = new TextView(this);
        previewCounter.setTextColor(Color.WHITE);
        previewCounter.setTextSize(14);
        previewCounter.setGravity(Gravity.CENTER);
        previewTopBar.addView(previewCounter, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        previewDoneButton = textButton(getString(R.string.gallery_picker_done, 0), Color.WHITE, COLOR_MUTED);
        previewDoneButton.setEnabled(false);
        previewDoneButton.setVisibility(multiple ? View.VISIBLE : View.GONE);
        previewDoneButton.setOnClickListener(view -> finishSelection());
        previewTopBar.addView(previewDoneButton, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)));
        previewPage.addView(previewTopBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        SwipeFrameLayout stage = new SwipeFrameLayout(this);
        stage.setBackgroundColor(Color.BLACK);
        previewImage = new ImageView(this);
        previewImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        previewImage.setBackgroundColor(Color.BLACK);
        stage.addView(previewImage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        previewProgress = new ProgressBar(this);
        stage.addView(previewProgress, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        previewMessage = new TextView(this);
        previewMessage.setText(R.string.gallery_picker_load_failed);
        previewMessage.setTextColor(Color.WHITE);
        previewMessage.setTextSize(15);
        previewMessage.setGravity(Gravity.CENTER);
        previewMessage.setVisibility(View.GONE);
        stage.addView(previewMessage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        stage.setOnTouchListener(new View.OnTouchListener() {
            private float downX;
            private float downY;
            private boolean horizontal;

            @Override public boolean onTouch(View view, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = event.getX(); downY = event.getY(); horizontal = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float moveX = event.getX() - downX;
                        float moveY = event.getY() - downY;
                        if (!horizontal && Math.abs(moveX) > swipeSlop && Math.abs(moveX) > Math.abs(moveY)) horizontal = true;
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (horizontal) {
                            int target = ImageGalleryGesture.targetIndex(previewIndex, images.size(),
                                event.getX() - downX, event.getY() - downY, swipeThreshold);
                            if (target != previewIndex && target >= 0 && target < images.size()) showPreview(target);
                        } else {
                            // 没有点击动作时也保留标准点击反馈；左右切换另有按钮可访问，不依赖手势。
                            view.performClick();
                        }
                        horizontal = false;
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        horizontal = false;
                        return true;
                    default:
                        return true;
                }
            }
        });
        previewPage.addView(stage, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        previewBottomBar = new LinearLayout(this);
        previewBottomBar.setOrientation(LinearLayout.HORIZONTAL);
        previewBottomBar.setGravity(Gravity.CENTER_VERTICAL);
        previousButton = textButton(getString(R.string.gallery_picker_previous), Color.WHITE, COLOR_MUTED);
        previousButton.setOnClickListener(view -> movePreview(-1));
        previewBottomBar.addView(previousButton, new LinearLayout.LayoutParams(0, dp(52), 1f));
        selectButton = actionButton(getString(R.string.gallery_picker_select));
        selectButton.setOnClickListener(view -> selectCurrentPreview());
        previewBottomBar.addView(selectButton, new LinearLayout.LayoutParams(0, dp(48), 1.4f));
        nextButton = textButton(getString(R.string.gallery_picker_next), Color.WHITE, COLOR_MUTED);
        nextButton.setOnClickListener(view -> movePreview(1));
        previewBottomBar.addView(nextButton, new LinearLayout.LayoutParams(0, dp(52), 1f));
        previewPage.addView(previewBottomBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(previewPage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private Button textButton(String label, int normalColor, int disabledColor) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setTextColor(enabledColors(normalColor, disabledColor));
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setMinWidth(dp(60));
        button.setMinimumWidth(dp(60));
        button.setPadding(dp(10), 0, dp(10), 0);
        TypedValue background = new TypedValue();
        if (getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, background, true)) {
            button.setBackgroundResource(background.resourceId);
        } else button.setBackgroundColor(Color.TRANSPARENT);
        return button;
    }

    private Button actionButton(String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(15);
        button.setTextColor(Color.WHITE);
        button.setBackgroundTintList(ColorStateList.valueOf(COLOR_PRIMARY));
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setMinWidth(dp(96));
        button.setMinimumWidth(dp(96));
        button.setPadding(dp(14), 0, dp(14), 0);
        return button;
    }

    private ColorStateList enabledColors(int normalColor, int disabledColor) {
        return new ColorStateList(
            new int[][] { { -android.R.attr.state_enabled }, { android.R.attr.state_enabled } },
            new int[] { disabledColor, normalColor });
    }

    private String[] requiredPermissions() {
        if (Build.VERSION.SDK_INT >= 34) {
            return new String[] { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED };
        }
        if (Build.VERSION.SDK_INT >= 33) return new String[] { Manifest.permission.READ_MEDIA_IMAGES };
        return new String[] { Manifest.permission.READ_EXTERNAL_STORAGE };
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasFullAccess() {
        return granted(Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    private boolean hasPartialAccess() {
        return Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
    }

    private boolean hasAnyAccess() {
        return hasFullAccess() || hasPartialAccess();
    }

    private void requestMediaPermissions() {
        permissionLauncher.launch(requiredPermissions());
    }

    private void openAppSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
        } catch (Exception ignored) { /* 系统设置不可用时保留说明页与取消按钮。 */ }
    }

    private void showPermissionPage() {
        previewVisible = false;
        previewIndex = -1;
        galleryPage.setVisibility(View.GONE);
        previewPage.setVisibility(View.GONE);
        permissionPage.setVisibility(View.VISIBLE);
        root.setBackgroundColor(COLOR_BACKGROUND);
        applySystemBars(false);
    }

    private void showGalleryPage() {
        galleryPage.setVisibility(View.VISIBLE);
        permissionPage.setVisibility(View.GONE);
        previewPage.setVisibility(View.GONE);
        root.setBackgroundColor(COLOR_BACKGROUND);
        applySystemBars(false);
    }

    private void checkPermissionAndLoad() {
        if (!hasAnyAccess()) {
            showPermissionPage();
            return;
        }
        showGalleryPage();
        boolean full = hasFullAccess();
        partialBanner.setVisibility(full ? View.GONE : View.VISIBLE);
        if (loadedOnce && lastFullAccess == full) return;
        loadedOnce = true;
        lastFullAccess = full;
        loadImages();
    }

    private void loadImages() {
        if (loadingImages) return;
        loadingImages = true;
        updateEmptyView();
        mediaExecutor.execute(() -> {
            ArrayList<GalleryImage> loaded = new ArrayList<>();
            boolean denied = false;
            try (Cursor cursor = getContentResolver().query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    new String[] { MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.MIME_TYPE },
                    MediaStore.Images.Media.SIZE + " > 0", null, MediaStore.Images.Media.DATE_ADDED + " DESC")) {
                if (cursor != null) {
                    int idColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID);
                    int nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME);
                    int mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE);
                    while (cursor.moveToNext()) {
                        long id = cursor.getLong(idColumn);
                        String name = cursor.getString(nameColumn);
                        if (name == null || name.isEmpty()) name = "IMG_" + id + ".jpg";
                        String mime = cursor.getString(mimeColumn);
                        loaded.add(new GalleryImage(
                            android.content.ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id), name, mime));
                    }
                }
            } catch (SecurityException error) { denied = true; }
            catch (Exception ignored) { /* 查询失败时保留空列表，页面仍可取消或重试授权。 */ }
            final boolean accessDenied = denied;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                loadingImages = false;
                if (accessDenied) { loadedOnce = false; showPermissionPage(); return; }
                images.clear();
                images.addAll(loaded);
                adapter.notifyDataSetChanged();
                updateEmptyView();
                if (previewVisible && previewIndex >= 0 && previewIndex < images.size()) showPreview(previewIndex);
                else {
                    previewVisible = false;
                    previewIndex = -1;
                    if (restoreGridPosition > 0) { grid.setSelection(restoreGridPosition); restoreGridPosition = 0; }
                }
            });
        });
    }

    private void updateEmptyView() {
        if (emptyView == null) return;
        if (loadingImages) {
            emptyView.setText(R.string.gallery_picker_loading);
            emptyView.setVisibility(View.VISIBLE);
        } else if (images.isEmpty()) {
            emptyView.setText(R.string.gallery_picker_empty);
            emptyView.setVisibility(View.VISIBLE);
        } else emptyView.setVisibility(View.GONE);
    }

    private void updateSelectionUi() {
        int count = selection.size();
        String done = getString(R.string.gallery_picker_done, count);
        if (doneButton != null) { doneButton.setText(done); doneButton.setEnabled(multiple && count > 0); }
        if (previewDoneButton != null) {
            previewDoneButton.setText(done);
            previewDoneButton.setVisibility(multiple ? View.VISIBLE : View.GONE);
            previewDoneButton.setEnabled(count > 0);
        }
        if (previewVisible) refreshPreviewSelectionLabel();
    }

    private void refreshPreviewSelectionLabel() {
        if (selectButton == null || previewIndex < 0 || previewIndex >= images.size()) return;
        String key = images.get(previewIndex).uri.toString();
        selectButton.setText(multiple && selection.isSelected(key)
            ? R.string.gallery_picker_deselect : R.string.gallery_picker_select);
    }

    private void showPreview(int index) {
        if (index < 0 || index >= images.size()) return;
        previewIndex = index;
        previewVisible = true;
        galleryPage.setVisibility(View.GONE);
        permissionPage.setVisibility(View.GONE);
        previewPage.setVisibility(View.VISIBLE);
        root.setBackgroundColor(Color.BLACK);
        applySystemBars(true);
        updatePreview();
        updateSelectionUi();
    }

    private void closePreview() {
        if (!previewVisible) return;
        previewVisible = false;
        previewIndex = -1;
        previewToken += 1;
        if (previewTask != null) previewTask.cancel(true);
        previewProgress.setVisibility(View.GONE);
        previewMessage.setVisibility(View.GONE);
        previewImage.setImageDrawable(null);
        previewImage.setContentDescription(null);
        previewPage.setVisibility(View.GONE);
        galleryPage.setVisibility(View.VISIBLE);
        root.setBackgroundColor(COLOR_BACKGROUND);
        applySystemBars(false);
        grid.invalidateViews();
        updateSelectionUi();
    }

    private void movePreview(int step) {
        int target = previewIndex + step;
        if (target >= 0 && target < images.size()) showPreview(target);
    }

    private void updatePreview() {
        if (previewIndex < 0 || previewIndex >= images.size()) return;
        GalleryImage image = images.get(previewIndex);
        previewCounter.setText(getString(R.string.gallery_picker_counter, previewIndex + 1, images.size()));
        previewImage.setContentDescription(getString(R.string.gallery_picker_preview_description,
            previewIndex + 1, images.size(), image.name));
        previousButton.setEnabled(previewIndex > 0);
        nextButton.setEnabled(previewIndex < images.size() - 1);
        refreshPreviewSelectionLabel();
        loadPreviewBitmap(image);
    }

    private void loadPreviewBitmap(GalleryImage image) {
        previewToken += 1;
        final int token = previewToken;
        if (previewTask != null) previewTask.cancel(true);
        previewImage.setImageDrawable(null);
        previewMessage.setVisibility(View.GONE);
        previewProgress.setVisibility(View.VISIBLE);
        previewTask = previewExecutor.submit(() -> {
            Bitmap bitmap = null;
            try { bitmap = decodeScaled(image.uri, 2048); } catch (Exception ignored) { /* 在界面线程显示无法读取提示。 */ }
            final Bitmap result = bitmap;
            runOnUiThread(() -> {
                if (token != previewToken || !previewVisible || isDestroyed()) return;
                previewProgress.setVisibility(View.GONE);
                if (result == null) {
                    previewImage.setImageDrawable(null);
                    previewMessage.setVisibility(View.VISIBLE);
                    return;
                }
                previewImage.setImageBitmap(result);
                previewMessage.setVisibility(View.GONE);
            });
        });
    }

    private void selectCurrentPreview() {
        if (previewIndex < 0 || previewIndex >= images.size()) return;
        String key = images.get(previewIndex).uri.toString();
        if (multiple) {
            selection.toggle(key);
            updateSelectionUi();
        } else {
            selection.add(key);
            finishSelection();
        }
    }

    private void finishSelection() {
        if (selection.size() == 0) return;
        ArrayList<String> chosen = new ArrayList<>(selection.snapshot());
        Uri first = Uri.parse(chosen.get(0));
        Intent data = new Intent();
        if (!multiple) {
            data.setData(first);
        } else {
            ClipData clip = ClipData.newUri(getContentResolver(), "selected-images", first);
            for (int index = 1; index < chosen.size(); index += 1) clip.addItem(new ClipData.Item(Uri.parse(chosen.get(index))));
            data.setClipData(clip);
            data.setData(first);
        }
        setResult(RESULT_OK, data);
        finish();
    }

    private Bitmap decodeScaled(Uri uri, int maxEdge) throws IOException {
        ImageDecoder.Source source = ImageDecoder.createSource(getContentResolver(), uri);
        return ImageDecoder.decodeBitmap(source, (decoder, info, ignored) -> {
            Size size = info.getSize();
            int longest = Math.max(size.getWidth(), size.getHeight());
            if (longest > maxEdge && longest > 0) {
                float scale = (float) maxEdge / longest;
                decoder.setTargetSize(Math.max(1, Math.round(size.getWidth() * scale)), Math.max(1, Math.round(size.getHeight() * scale)));
            }
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
    }

    private Bitmap loadThumbnail(GalleryImage image) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            return getContentResolver().loadThumbnail(image.uri, new Size(320, 320), null);
        }
        return decodeScaled(image.uri, 320);
    }

    private void submitThumbnail(GalleryImage image, ImageView target) {
        String key = image.uri.toString();
        if (!loadingThumbnails.add(key)) return;
        thumbnailExecutor.execute(() -> {
            Bitmap bitmap = null;
            try { bitmap = loadThumbnail(image); } catch (Exception ignored) { /* 单张缩略图失败只保留占位，不影响其它照片。 */ }
            loadingThumbnails.remove(key);
            if (bitmap != null) {
                thumbnailCache.put(key, bitmap);
                final Bitmap result = bitmap;
                runOnUiThread(() -> {
                    if (key.equals(target.getTag())) target.setImageBitmap(result);
                });
            }
        });
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** 相册列表的轻量元数据；URI 只在用户点选后用于读取，不保存绝对文件路径。 */
    private static final class GalleryImage {
        final Uri uri;
        final String name;
        final String mime;

        GalleryImage(Uri uri, String name, String mime) {
            this.uri = uri;
            this.name = name;
            this.mime = mime;
        }
    }

    /** 预览舞台使用独立子类满足可访问性检查，触摸手势不拦截返回与选择按钮。 */
    private static final class SwipeFrameLayout extends FrameLayout {
        SwipeFrameLayout(Context context) {
            super(context);
        }

        @Override public boolean performClick() {
            return super.performClick();
        }
    }

    private static final class ImageHolder {
        final ImageView image;
        final CheckBox check;

        ImageHolder(ImageView image, CheckBox check) {
            this.image = image;
            this.check = check;
        }
    }

    /** GridView 适配器：缩略图在后台按 320px 解码，复用时按 URI 标记丢弃迟到结果。 */
    private final class ImageAdapter extends BaseAdapter {
        @Override public int getCount() { return images.size(); }
        @Override public GalleryImage getItem(int position) { return images.get(position); }
        @Override public long getItemId(int position) { return position; }

        @Override public View getView(int position, View convertView, ViewGroup parent) {
            ImageHolder holder;
            if (convertView == null) {
                FrameLayout cell = new FrameLayout(ImageGalleryActivity.this);
                cell.setBackgroundColor(COLOR_PLACEHOLDER);
                int spacing = dp(2);
                int cellSize = Math.max(dp(72), (getResources().getDisplayMetrics().widthPixels - spacing * (COLUMNS - 1)) / COLUMNS);
                cell.setLayoutParams(new AbsListView.LayoutParams(cellSize, cellSize));
                ImageView image = new ImageView(ImageGalleryActivity.this);
                image.setScaleType(ImageView.ScaleType.CENTER_CROP);
                cell.addView(image, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                CheckBox check = new CheckBox(ImageGalleryActivity.this);
                check.setButtonTintList(ColorStateList.valueOf(COLOR_PRIMARY));
                GradientDrawable circle = new GradientDrawable();
                circle.setShape(GradientDrawable.OVAL);
                circle.setColor(Color.argb(232, 255, 255, 255));
                check.setBackground(circle);
                check.setPadding(dp(8), dp(8), dp(8), dp(8));
                FrameLayout.LayoutParams checkParams = new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.TOP | Gravity.END);
                checkParams.setMargins(dp(4), dp(4), dp(4), 0);
                cell.addView(check, checkParams);
                holder = new ImageHolder(image, check);
                cell.setTag(holder);
                convertView = cell;
            } else holder = (ImageHolder) convertView.getTag();

            GalleryImage image = images.get(position);
            String key = image.uri.toString();
            holder.image.setTag(key);
            holder.image.setContentDescription(getString(R.string.gallery_picker_image_description, position + 1, image.name));
            Bitmap cached = thumbnailCache.get(key);
            if (cached != null) holder.image.setImageBitmap(cached);
            else {
                holder.image.setImageDrawable(null);
                if (!thumbnailExecutor.isShutdown()) submitThumbnail(image, holder.image);
            }
            if (multiple) {
                holder.check.setVisibility(View.VISIBLE);
                holder.check.setOnCheckedChangeListener(null);
                holder.check.setChecked(selection.isSelected(key));
                holder.check.setContentDescription(getString(R.string.gallery_picker_checkbox_description, image.name));
                holder.check.setOnCheckedChangeListener((button, checked) -> {
                    if (checked) selection.add(key); else selection.remove(key);
                    updateSelectionUi();
                });
            } else holder.check.setVisibility(View.GONE);
            convertView.setOnClickListener(view -> {
                int current = grid.getPositionForView(view);
                if (current >= 0 && current < images.size()) showPreview(current);
            });
            return convertView;
        }
    }
}
