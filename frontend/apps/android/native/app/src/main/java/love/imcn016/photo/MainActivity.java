package love.imcn016.photo;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.InputStream;
import java.io.FileOutputStream;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.ColorUtils;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowCompat;
import org.json.JSONObject;
import org.mozilla.geckoview.*;
import java.util.ArrayList;

/** 随APK分发Gecko内核；固定扩展只为本会话内可信的本机资源页面提供系统能力。 */
public class MainActivity extends AppCompatActivity {
    public static final String EXTENSION_ID = "photo-nini@imcn016.love";
    private static GeckoRuntime runtime;
    private GeckoSession session;
    private GeckoView browserView;
    private NativeShellService shell;
    private FrameLayout rootContent;
    private Insets systemBars = Insets.of(0, 0, 0, 0);
    private Insets imeInsets = Insets.of(0, 0, 0, 0);
    private boolean detailImmersive;
    private boolean darkTheme;
    private Integer webHeaderColor;
    private View topChrome;
    private WebExtension.Port pagePort;
    private String extensionBase;
    private boolean canGoBack;
    private TextView status;
    private View updatePage;
    private TextView updateVersion;
    private android.widget.Button retryButton;
    private boolean rollbackPending;
    private ProgressBar updateProgress;
    private WebBundleUpdater updater;
    private LocalWebServer localWeb;
    private final android.os.Handler updateHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final java.util.concurrent.ExecutorService updateIO = java.util.concurrent.Executors.newSingleThreadExecutor();
    private GeckoSession.PromptDelegate.FilePrompt filePrompt;
    private GeckoResult<GeckoSession.PromptDelegate.PromptResponse> fileResult;
    private boolean pageReady;
    private ActivityResultLauncher<Intent> fileLauncher;
    private ApkUpdateChecker apkUpdates;
    private androidx.appcompat.app.AlertDialog apkDialog;
    private boolean apkEntryCheckPending;
    private final android.os.Handler apkHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final java.util.concurrent.ExecutorService apkIO = java.util.concurrent.Executors.newSingleThreadExecutor();
    private final Runnable apkListener = () -> runOnUiThread(this::showApkUpdate);
    private final Runnable apkTick = new Runnable() {
        @Override public void run() {
            if (apkUpdates == null || !getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return;
            boolean onEntry = apkEntryCheckPending;
            apkEntryCheckPending = false;
            apkIO.execute(() -> {
                if (onEntry) apkUpdates.checkOnEntry(System.currentTimeMillis());
                else apkUpdates.checkAt(System.currentTimeMillis(), null);
                runOnUiThread(() -> {
                    if (isDestroyed() || !getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return;
                    showApkUpdate(); apkHandler.removeCallbacks(this);
                    apkHandler.postDelayed(this, apkUpdates.nextDelay(System.currentTimeMillis()));
                });
            });
        }
    };

    /** 单进程共享内核运行时，Activity 重建不重复启动 Gecko 进程。 */
    public static synchronized GeckoRuntime getRuntime(android.content.Context context) {
        if (runtime == null) {
            GeckoRuntimeSettings settings = new GeckoRuntimeSettings.Builder()
                .remoteDebuggingEnabled(false).consoleOutput(false)
                .allowInsecureConnections(GeckoRuntimeSettings.ALLOW_ALL).build();
            runtime = GeckoRuntime.create(context.getApplicationContext(), settings);
        }
        return runtime;
    }
    public NativeShellService getShell() { return shell; }
    public GeckoSession getSession() { return session; }
    boolean hasNativePageConnection() { return pagePort != null; }

    /** 只读详情临时移除顶部安全区，让图片延伸到状态栏后方；左右和底部仍避让系统栏。 */
    public int setDetailImmersive(boolean enabled) {
        detailImmersive = enabled;
        applyContentInsets();
        applyThemeToSystemBars();
        return safeAreaTopDp();
    }

    /** 返回状态栏/刘海高度（dp），供页面在图片顶到状态栏后继续避让顶部按钮。 */
    public int safeAreaTopDp() {
        float density = getResources().getDisplayMetrics().density;
        return Math.max(0, Math.round(systemBars.top / Math.max(1f, density)));
    }

    /** 主题与当前头部主色由 Web 决定；缺失或非法色值回退到原有主题色。 */
    void applyWebTheme(boolean dark, String statusBarColor) {
        darkTheme = dark;
        webHeaderColor = parseHeaderColor(statusBarColor);
        applyThemeToSystemBars();
    }

    /** 原生只接受 Web 传入的 #rrggbb 纯色，避免网页控制任意窗口属性。 */
    private static Integer parseHeaderColor(String value) {
        if (value == null) return null;
        String color = value.trim();
        if (!color.matches("#[0-9a-fA-F]{6}")) return null;
        try { return Color.parseColor(color); }
        catch (IllegalArgumentException ignored) { return null; }
    }

    /** 新 Web 传当前头部主色；旧 Web 仍沿用原浅色/深色底色。 */
    private int headerColor() {
        return webHeaderColor != null ? webHeaderColor : Color.parseColor(darkTheme ? "#101318" : "#F3F7FE");
    }

    /** 顶部仅在详情沉浸时交给页面，底部继续避让导航栏与输入法。 */
    private void applyContentInsets() {
        if (rootContent == null) return;
        rootContent.setPadding(systemBars.left, detailImmersive ? 0 : systemBars.top, systemBars.right, Math.max(systemBars.bottom, imeInsets.bottom));
    }

    /**
     * 原生在根内容上方补一条与 Web 头部同色的状态栏底带，兼容 Android 15 对
     * setStatusBarColor 的忽略；详情全宽图片时隐藏该底带，继续用透明状态栏。
     */
    private void applyTopChrome() {
        if (topChrome == null) return;
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) topChrome.getLayoutParams();
        int height = detailImmersive ? 0 : systemBars.top;
        if (params.height != height) {
            params.height = height;
            topChrome.setLayoutParams(params);
        }
        topChrome.setVisibility(detailImmersive ? View.GONE : View.VISIBLE);
        topChrome.setBackgroundColor(headerColor());
    }

    private void installTopChrome() {
        View parent = findViewById(android.R.id.content);
        if (!(parent instanceof android.view.ViewGroup)) return;
        View chrome = new View(this);
        chrome.setClickable(false);
        chrome.setFocusable(false);
        chrome.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 0, android.view.Gravity.TOP);
        ((android.view.ViewGroup) parent).addView(chrome, params);
        topChrome = chrome;
        applyTopChrome();
    }

    /** 详情使用透明状态栏，普通页面状态栏跟随 Web 头部色；导航栏保持主题底色。 */
    private void applyThemeToSystemBars() {
        int bottomColor = Color.parseColor(darkTheme ? "#101318" : "#F3F7FE");
        int topColor = headerColor();
        Window window = getWindow();
        window.setStatusBarColor(detailImmersive ? Color.TRANSPARENT : topColor);
        window.setNavigationBarColor(bottomColor);
        View outerContent = findViewById(android.R.id.content);
        if (outerContent != null) outerContent.setBackgroundColor(bottomColor);
        if (rootContent != null) rootContent.setBackgroundColor(bottomColor);
        var controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(ColorUtils.calculateLuminance(topColor) >= 0.5);
        controller.setAppearanceLightNavigationBars(!darkTheme);
        applyTopChrome();
    }

    @Override public void onCreate(Bundle state) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(state);
        EdgeToEdge.enable(this);
        shell = new NativeShellService(this);
        try { apkUpdates = new ApkUpdateChecker(getApplicationContext()); ApkUpdateJobService.schedule(getApplicationContext()); }
        catch (Exception ignored) { /* APK 版本检查配置失效时仍允许启动编辑器及原有 Web 热更新。 */ }
        clearExpiredPickedFiles();
        fileLauncher = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (filePrompt == null || fileResult == null) return;
            var prompt = filePrompt;
            var response = fileResult;
            filePrompt = null; fileResult = null;
            try {
                Intent data = result.getData();
                if (result.getResultCode() != RESULT_OK || data == null) { response.complete(prompt.dismiss()); return; }
                ArrayList<Uri> uris = new ArrayList<>();
                if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
                else if (data.getData() != null) uris.add(data.getData());
                // Gecko 文件提示需要可直接读取的本地文件；不能把相册供应商的 content URI 当文件路径。
                // 在后台复制到本应用缓存，保持原文件名和扩展名，网页后续仍执行类型与大小校验。
                new Thread(() -> {
                    try {
                        ArrayList<Uri> local = new ArrayList<>();
                        for (Uri uri : uris) local.add(copyPickedFile(uri));
                        runOnUiThread(() -> response.complete(local.isEmpty() ? prompt.dismiss()
                            : prompt.type == GeckoSession.PromptDelegate.FilePrompt.Type.MULTIPLE
                                ? prompt.confirm(this, local.toArray(new Uri[0])) : prompt.confirm(this, local.get(0))));
                    } catch (Exception error) { runOnUiThread(() -> response.complete(prompt.dismiss())); }
                }, "picked-file-copy").start();
            } catch (Exception error) { response.complete(prompt.dismiss()); }
        });
        FrameLayout content = new FrameLayout(this);
        rootContent = content;
        content.setBackgroundColor(android.graphics.Color.rgb(243,247,254));
        browserView = new GeckoView(this);
        content.addView(browserView, new FrameLayout.LayoutParams(-1, -1));
        status = new TextView(this);
        status.setText(R.string.engine_loading);
        status.setTextColor(android.graphics.Color.rgb(23,43,77));
        status.setGravity(android.view.Gravity.CENTER);
        android.widget.LinearLayout updating = new android.widget.LinearLayout(this);
        updating.setOrientation(android.widget.LinearLayout.VERTICAL);
        updating.setGravity(android.view.Gravity.CENTER);
        updating.setPadding(40, 40, 40, 40);
        boolean night = (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        updating.setBackgroundColor(night ? android.graphics.Color.rgb(16,19,24) : android.graphics.Color.rgb(243,247,254));
        status.setTextColor(night ? android.graphics.Color.WHITE : android.graphics.Color.rgb(23,43,77));
        status.setTextSize(18);
        updating.addView(status, new android.widget.LinearLayout.LayoutParams(-1, -2));
        updateVersion = new TextView(this); updateVersion.setGravity(android.view.Gravity.CENTER);
        updateVersion.setTextColor(night ? android.graphics.Color.LTGRAY : android.graphics.Color.DKGRAY);
        updating.addView(updateVersion, new android.widget.LinearLayout.LayoutParams(-1, -2));
        updateProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        updateProgress.setIndeterminate(true);
        var barLayout = new android.widget.LinearLayout.LayoutParams(-1, 24); barLayout.topMargin = 32;
        updating.addView(updateProgress, barLayout);
        retryButton = new android.widget.Button(this);
        retryButton.setText(R.string.update_retry);
        retryButton.setVisibility(View.GONE);
        retryButton.setOnClickListener(view -> { retryButton.setEnabled(false); recreate(); });
        updating.addView(retryButton);
        updatePage = updating;
        content.addView(updatePage, new FrameLayout.LayoutParams(-1, -1));
        setContentView(content);
        installTopChrome();
        // 原生容器统一避让系统栏和输入法，不依赖老系统 WebView 的 safe-area 实现。
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime());
            applyContentInsets();
            applyTopChrome();
            return WindowInsetsCompat.CONSUMED;
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (pagePort != null) {
                    try { pagePort.postMessage(new JSONObject().put("type", "back")); } catch (Exception ignored) { moveTaskToBack(true); }
                } else if (canGoBack) session.goBack(); else moveTaskToBack(true);
            }
        });
        updateIO.execute(() -> {
            try {
                updater = new WebBundleUpdater(getApplicationContext());
                // 冷启动先检查签名清单，下载校验完成后再创建资源服务器，本次直接使用新版。
                // 网络或校验失败由更新器保留本地可用包，不依赖旧页面先完成挂载。
                updater.prepare((phase, percent) -> runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    int text = switch (phase) {
                        case "downloading" -> R.string.update_downloading;
                        case "verifying" -> R.string.update_verifying;
                        case "fallback" -> R.string.update_fallback;
                        default -> R.string.update_checking;
                    };
                    status.setText("downloading".equals(phase) ? getString(text, percent) : getString(text));
                    updateProgress.setIndeterminate(!"downloading".equals(phase));
                    updateProgress.setProgress(percent);
                    updateVersion.setText(getString(R.string.update_version, updater.displayVersion));
                }));
                if (Thread.currentThread().isInterrupted()) return;
                localWeb = new LocalWebServer(getApplicationContext(), updater);
                runOnUiThread(() -> {
                    if (isDestroyed()) { localWeb.close(); return; }
                    try { status.setText(R.string.engine_loading); openEngine(); }
                    catch (Exception error) { showEngineFailure(); }
                });
            } catch (Exception error) { runOnUiThread(this::showEngineFailure); }
        });
    }

    /** 导航、文件选择和消息边界在创建会话时装配，未验证的远端导航默认拒绝。 */
    private void openEngine() {
        GeckoRuntime engine = getRuntime(this);
        session = new GeckoSession();
        session.setNavigationDelegate(new GeckoSession.NavigationDelegate() {
            @Override public void onCanGoBack(GeckoSession current, boolean value) { canGoBack = value; }
            @Override public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession current, LoadRequest request) {
                if ((extensionBase != null && request.uri.startsWith(extensionBase)) || (localWeb != null && localWeb.trusted(request.uri))) return GeckoResult.fromValue(AllowOrDeny.ALLOW);
                openExternal(request.uri);
                return GeckoResult.fromValue(AllowOrDeny.DENY);
            }
            @Override public GeckoResult<GeckoSession> onNewSession(GeckoSession current, String uri) { openExternal(uri); return null; }
        });
        session.setProgressDelegate(new GeckoSession.ProgressDelegate() {
            @Override public void onPageStop(GeckoSession current, boolean success) {
                if (current != session || isDestroyed()) return;
                if (!success) { if (!rollbackUpdate()) showEngineFailure(); }
                // 页面HTTP成功不等于共享应用已挂载；等待受授权返回键连接确认。
            }
        });
        session.setContentDelegate(new GeckoSession.ContentDelegate() {
            @Override public void onCrash(GeckoSession current) { if (current == session && !rollbackUpdate()) showEngineFailure(); }
        });
        session.setPromptDelegate(new GeckoSession.PromptDelegate() {
            @Override public GeckoResult<PromptResponse> onFilePrompt(GeckoSession current, FilePrompt prompt) {
                if (fileResult != null || prompt.type == FilePrompt.Type.FOLDER) return GeckoResult.fromValue(prompt.dismiss());
                filePrompt = prompt; fileResult = new GeckoResult<>();
                GeckoResult<PromptResponse> result = fileResult;
                boolean multiple = prompt.type == FilePrompt.Type.MULTIPLE;
                boolean inAppGallery = MediaPicker.usesInAppGallery(prompt.mimeTypes);
                try { fileLauncher.launch(inAppGallery
                    ? ImageGalleryActivity.createIntent(MainActivity.this, multiple)
                    : MediaPicker.createIntent(MainActivity.this, prompt.mimeTypes, multiple)); }
                catch (Exception error) {
                    if (inAppGallery) {
                        try { fileLauncher.launch(MediaPicker.createIntent(MainActivity.this, prompt.mimeTypes, multiple)); return result; }
                        catch (Exception ignored) { /* 回退选择器也无法启动时按取消处理，保持页面可继续操作。 */ }
                    }
                    filePrompt = null; fileResult = null; result.complete(prompt.dismiss());
                }
                return result;
            }
        });
        session.open(engine);
        browserView.setSession(session);
        // 内核由异步启动任务创建，此时 onStart 可能已执行，必须补齐当前前后台状态以启用绘制和触控。
        session.setActive(getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED));
        engine.getWebExtensionController().ensureBuiltIn("resource://android/assets/browser/", EXTENSION_ID).accept(extension -> {
            if (isFinishing() || isDestroyed()) return;
            extensionBase = extension.metaData.baseUrl;
            WebExtension.MessageDelegate delegate = new WebExtension.MessageDelegate() {
                @Override public GeckoResult<Object> onMessage(String app, Object message, WebExtension.MessageSender sender) {
                    if (!trusted(sender) || !(message instanceof JSONObject)) return GeckoResult.fromException(new SecurityException("untrusted_sender"));
                    JSONObject data = (JSONObject) message;
                    if ("migrateLegacyStorage".equals(data.optString("method"))) {
                        if (extensionBase == null || !sender.url.startsWith(extensionBase) || data.toString().length() > 512 * 1024) return GeckoResult.fromException(new SecurityException("untrusted_migration"));
                        localWeb.migrate(data.optJSONObject("options") == null ? new JSONObject() : data.optJSONObject("options"));
                        updateHandler.postDelayed(() -> { if (!isDestroyed()) loadLocalPage(); }, 50);
                        return GeckoResult.fromValue(new JSONObject());
                    }
                    GeckoResult<Object> result = new GeckoResult<>();
                    shell.invoke(data.optString("method"), data.optJSONObject("options") == null ? new JSONObject() : data.optJSONObject("options"), new NativeShellService.Reply() {
                        @Override public void success(JSONObject value) {
                            // 延后到消息委托返回之后完成 GeckoResult，避免同步 accepted 在结果对象交付前完成。
                            getWindow().getDecorView().post(() -> result.complete(value));
                        }
                        @Override public void failure(String code) { runOnUiThread(() -> result.completeExceptionally(new IllegalStateException(code))); }
                    });
                    return result;
                }
                @Override public void onConnect(WebExtension.Port port) {
                    if (!trusted(port.sender)) { port.disconnect(); return; }
                    pagePort = port;
                    port.setDelegate(new WebExtension.PortDelegate() {
                        @Override public void onPortMessage(Object message, WebExtension.Port sender) {
                            if (sender != pagePort || !(message instanceof JSONObject)) return;
                            if ("pageReady".equals(((JSONObject) message).optString("type"))) showReadyPage(sender);
                        }
                        @Override public void onDisconnect(WebExtension.Port disconnected) {
                            if (pagePort != disconnected) return;
                            pagePort = null;
                            pageReady = false;
                            if (!isFinishing() && !isDestroyed()) {
                                status.setText(R.string.engine_loading);
                                updatePage.setVisibility(View.VISIBLE);
                            }
                        }
                    });
                }
            };
            extension.setMessageDelegate(delegate, "photo_nini");
            session.getWebExtensionController().setMessageDelegate(extension, delegate, "photo_nini");
            if (!getSharedPreferences("web-local-origin", 0).getBoolean("migrated", false)) {
                session.loadUri(extensionBase + "migrate.html");
                updateHandler.postDelayed(() -> { if (pagePort == null) loadLocalPage(); }, 5000);
            } else loadLocalPage();
            updateHandler.postDelayed(() -> { if (!pageReady && !rollbackUpdate()) showEngineFailure(); }, 45000);
        }, error -> showEngineFailure());
    }

    /** 共享 Web 提交首帧后才撤掉原生启动页，并确认本轮资源包已成功挂载。 */
    private void showReadyPage(WebExtension.Port port) {
        if (port != pagePort || pageReady || isDestroyed()) return;
        pageReady = true;
        updateHandler.removeCallbacksAndMessages(null);
        updatePage.setVisibility(View.GONE);
        showApkUpdate();
        localWeb.finishMigration();
        getSharedPreferences("web-local-origin", 0).edit().putBoolean("migrated", true).apply();
        updateIO.execute(() -> updater.confirm());
    }

    /** 仅清理本选择器一天前的随机缓存目录，避免图片长期滞留；不触碰其他缓存。 */
    private void clearExpiredPickedFiles() {
        File[] directories = getCacheDir().listFiles(file -> file.isDirectory() && file.getName().startsWith("picked-")
            && file.lastModified() < System.currentTimeMillis() - 86400000L);
        if (directories == null) return;
        for (File directory : directories) {
            File[] files = directory.listFiles();
            if (files != null) for (File file : files) if (file.isFile()) file.delete();
            directory.delete();
        }
    }

    /** 把本次获授权的供应商内容复制到随机私有目录；不接收网页指定的路径。 */
    private Uri copyPickedFile(Uri uri) throws Exception {
        String name = "selected-file";
        try (android.database.Cursor cursor = getContentResolver().query(uri,
                new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
        }
        if (name == null || name.isEmpty()) name = "selected-file";
        name = name.replaceAll("[\\\\/\\p{Cntrl}]", "_");
        if (".".equals(name) || "..".equals(name)) name = "selected-file";
        File directory = new File(getCacheDir(), "picked-" + java.util.UUID.randomUUID());
        if (!directory.mkdir()) throw new java.io.IOException("picker_cache_failed");
        File target = new File(directory, name);
        try (InputStream input = getContentResolver().openInputStream(uri);
             FileOutputStream output = new FileOutputStream(target)) {
            if (input == null) throw new java.io.IOException("picker_read_failed");
            byte[] buffer = new byte[64 * 1024];
            int length;
            while ((length = input.read(buffer)) != -1) output.write(buffer, 0, length);
        } catch (Exception error) { target.delete(); directory.delete(); throw error; }
        return Uri.fromFile(target);
    }

    /** 只信任本会话顶层的迁移扩展页或精确本机来源；不授权后台、子框架或其他扩展。 */
    private boolean trusted(WebExtension.MessageSender sender) {
        return EXTENSION_ID.equals(sender.webExtension.id) && sender.session == session && sender.isTopLevel()
            && ((extensionBase != null && sender.url.startsWith(extensionBase)) || (localWeb != null && localWeb.trusted(sender.url)));
    }
    /** 只向固定本机地址注入随机启动凭据，禁止网页控制请求头或目标。 */
    private void loadLocalPage() {
        session.load(new GeckoSession.Loader().uri(localWeb.startUrl())
            .additionalHeaders(localWeb.startHeaders()).headerFilter(GeckoSession.HEADER_FILTER_UNRESTRICTED_UNSAFE));
    }
    /** 候选启动失败时回到已确认资源；不会重新下载同一个失败版本。 */
    private boolean rollbackUpdate() {
        if (rollbackPending) return true;
        if (updater == null || !updater.hasCandidate()) return false;
        rollbackPending = true; pagePort = null;
        updateHandler.removeCallbacksAndMessages(null);
        updatePage.setVisibility(View.VISIBLE); status.setText(R.string.update_fallback);
        updateIO.execute(() -> {
            boolean recovered = updater.rollback();
            runOnUiThread(() -> {
                rollbackPending = false;
                if (isDestroyed()) return;
                if (!recovered) { showEngineFailure(); return; }
                try { if (session != null) session.close(); openEngine(); }
                catch (Exception error) { showEngineFailure(); }
            });
        });
        return true;
    }
    private void showEngineFailure() {
        if (isDestroyed()) return;
        updatePage.setVisibility(View.VISIBLE); status.setText(R.string.engine_failed); updateProgress.setIndeterminate(false); retryButton.setVisibility(View.VISIBLE);
    }
    private void openExternal(String value) {
        Uri uri = Uri.parse(value);
        if (!java.util.Arrays.asList("https", "http", "mailto", "tel").contains(uri.getScheme())) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (Exception ignored) { }
    }
    /** 只有应用回到前台且引擎就绪才展示弹窗；后台系统任务只保存候选版本。 */
    void showApkUpdate() {
        if (apkUpdates == null || pagePort == null || isFinishing() || isDestroyed()
                || !getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
                || updatePage.getVisibility() == View.VISIBLE || apkDialog != null) return;
        ApkUpdateChecker.Release release = apkUpdates.pending(System.currentTimeMillis());
        if (release == null) return;
        apkDialog = new androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle(R.string.apk_update_title).setMessage(getString(R.string.apk_update_message, release.version()))
            .setNegativeButton(R.string.apk_update_later, (dialog, which) -> {})
            .setPositiveButton(R.string.apk_update_open, (dialog, which) -> {
                try { startActivity(apkUpdates.downloadIntent()); }
                catch (android.content.ActivityNotFoundException error) {
                    android.widget.Toast.makeText(this, R.string.apk_update_no_browser, android.widget.Toast.LENGTH_LONG).show();
                }
            }).create();
        apkDialog.setOnDismissListener(dialog -> apkDialog = null);
        apkDialog.show(); apkUpdates.prompted(release, System.currentTimeMillis());
    }
    @Override protected void onStart() {
        super.onStart(); apkEntryCheckPending = true;
        if (session != null) {
            session.setActive(true);
            if (browserView != null) browserView.postInvalidateOnAnimation();
            if (pageReady) updatePage.setVisibility(View.GONE);
        }
        ApkUpdateChecker.subscribe(apkListener);
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent);
        if (shell != null) shell.notificationIntent(intent);
        if (pagePort != null) try { pagePort.postMessage(new JSONObject().put("type", "notificationOpen")); } catch (Exception ignored) { }
    }
    @Override protected void onResume() { super.onResume(); getWindow().getDecorView().post(() -> { if (shell != null) shell.resumeNotifications(); }); apkHandler.removeCallbacks(apkTick); apkHandler.post(apkTick); showApkUpdate(); }
    @Override protected void onPostResume() {
        super.onPostResume();
        // 后台停留后恢复时主动刷新 Gecko 绘制，避免原生容器已回到前台但页面首帧仍为空。
        if (session != null) {
            session.setActive(true);
            if (browserView != null) browserView.postInvalidateOnAnimation();
            if (pageReady) updatePage.setVisibility(View.GONE);
        }
    }
    @Override protected void onPause() { apkHandler.removeCallbacks(apkTick); super.onPause(); }
    @Override protected void onStop() { ApkUpdateChecker.unsubscribe(apkListener); if (session != null) session.setActive(false); super.onStop(); }
    @Override protected void onDestroy() {
        if (fileResult != null && filePrompt != null) fileResult.complete(filePrompt.dismiss());
        if (session != null) session.close();
        if (shell != null) shell.close();
        updateHandler.removeCallbacksAndMessages(null);
        updateIO.shutdownNow();
        apkHandler.removeCallbacksAndMessages(null); apkIO.shutdownNow();
        if (apkDialog != null) apkDialog.dismiss();
        if (localWeb != null) localWeb.close();
        super.onDestroy();
    }
}
