package love.imcn016.photo;

import static org.junit.Assert.*;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.*;
import org.junit.runner.RunWith;
import org.json.JSONObject;
import javax.net.ssl.*;
import javax.security.auth.x500.X500Principal;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.*;

/** 仅在隔离模拟器上用即时测试密钥和本机TLS服务器验收，不访问真实用户文件或生产发布源。 */
@RunWith(AndroidJUnit4.class)
public class WebUpdateInstrumentedTest {
    private Context isolated;
    private SSLServerSocket tls;
    private KeyStore keys;
    private PrivateKey privateKey;
    private X509Certificate certificate;
    private SSLSocketFactory previousFactory;
    private HostnameVerifier previousVerifier;
    private volatile byte[] feed;
    private volatile byte[] archive;
    private volatile byte[] authResponse;
    private volatile int authStatus = 200;
    private String base;
    private String alias;
    private volatile String lastApiPath = "";
    private volatile String lastApiBody = "";
    private volatile String lastApiAuthorization = "";
    private volatile String lastApiCookie = "";
    private volatile CountDownLatch slowArrived;
    private volatile CountDownLatch slowRelease;
    private final AtomicInteger feedRequests = new AtomicInteger();
    private final ExecutorService server = Executors.newCachedThreadPool();
    @Before public void prepare() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String prefix = "update-fixture-" + UUID.randomUUID();
        File directory = new File(app.getCacheDir(), prefix); assertTrue(directory.mkdir());
        isolated = new ContextWrapper(app) {
            @Override public File getFilesDir() { return directory; }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) { return app.getSharedPreferences(prefix + name, mode); }
        };
        alias = prefix;
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
        generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
            .setKeySize(2048).setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512).setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
            .setCertificateSubject(new X500Principal("CN=127.0.0.1")).build());
        generator.generateKeyPair(); keys = KeyStore.getInstance("AndroidKeyStore"); keys.load(null);
        privateKey = (PrivateKey)keys.getKey(alias, null); certificate = (X509Certificate)keys.getCertificate(alias);
        KeyManagerFactory managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()); managers.init(keys, null);
        KeyManager[] keyManagers = { new X509ExtendedKeyManager() {
            public String[] getClientAliases(String type, java.security.Principal[] issuers) { return new String[]{alias}; }
            public String chooseClientAlias(String[] types, java.security.Principal[] issuers, Socket socket) { return alias; }
            public String[] getServerAliases(String type, java.security.Principal[] issuers) { return new String[]{alias}; }
            public String chooseServerAlias(String type, java.security.Principal[] issuers, Socket socket) { return type.equals("RSA") ? alias : null; }
            public X509Certificate[] getCertificateChain(String selected) { return new X509Certificate[]{certificate}; }
            public PrivateKey getPrivateKey(String selected) { return privateKey; }
        }};
        SSLContext listenerContext = SSLContext.getInstance("TLS"); listenerContext.init(keyManagers, null, null);
        tls = (SSLServerSocket)listenerContext.getServerSocketFactory().createServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        tls.setEnabledProtocols(new String[]{"TLSv1.2"});
        tls.setEnabledCipherSuites(new String[]{"TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256"});
        base = "https://127.0.0.1:" + tls.getLocalPort();
        TrustManager[] trust = { new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[]{certificate}; }
            public void checkClientTrusted(X509Certificate[] chain, String type) throws java.security.cert.CertificateException { checkServerTrusted(chain,type); }
            public void checkServerTrusted(X509Certificate[] chain, String type) throws java.security.cert.CertificateException {
                if (chain.length != 1 || !chain[0].equals(certificate)) throw new java.security.cert.CertificateException("fixture_only");
            }
        }};
        SSLContext client = SSLContext.getInstance("TLS"); client.init(null, trust, null);
        previousFactory = HttpsURLConnection.getDefaultSSLSocketFactory(); previousVerifier = HttpsURLConnection.getDefaultHostnameVerifier();
        HttpsURLConnection.setDefaultSSLSocketFactory(client.getSocketFactory());
        HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> host.equals("127.0.0.1"));
        server.execute(() -> {
            while (!tls.isClosed()) try { Socket socket = tls.accept(); server.execute(() -> respond(socket)); } catch (IOException stopped) { break; }
        });
        release(2, false, false);
        HttpsURLConnection probe = (HttpsURLConnection)new URL(base+"/latest.json").openConnection();
        assertEquals("测试TLS服务器必须先建立可信连接",200,probe.getResponseCode()); probe.disconnect();
    }
    @After public void cleanup() throws Exception {
        if (previousFactory != null) HttpsURLConnection.setDefaultSSLSocketFactory(previousFactory);
        if (previousVerifier != null) HttpsURLConnection.setDefaultHostnameVerifier(previousVerifier);
        if (tls != null) tls.close(); server.shutdownNow();
        if (keys != null && alias != null) keys.deleteEntry(alias);
    }
    private void respond(Socket socket) {
        try (socket) {
            socket.setSoTimeout(5000);
            BufferedReader input = new BufferedReader(new InputStreamReader(socket.getInputStream()));
            String request = input.readLine(); if (request == null) return;
            Map<String,String> requestHeaders = new HashMap<>();
            for (String line; (line = input.readLine()) != null && !line.isEmpty();) {
                int colon = line.indexOf(':'); if (colon > 0) requestHeaders.put(line.substring(0,colon).toLowerCase(Locale.ROOT),line.substring(colon+1).trim());
            }
            if (request.contains("/api/")) {
                int remaining = Integer.parseInt(requestHeaders.getOrDefault("content-length","0")); StringBuilder body = new StringBuilder();
                while (remaining-- > 0) { int value = input.read(); if (value < 0) throw new EOFException(); body.append((char)value); }
                lastApiPath = request; lastApiBody = body.toString();
                lastApiAuthorization = requestHeaders.getOrDefault("authorization",""); lastApiCookie = requestHeaders.getOrDefault("cookie","");
            }
            if (request.contains("/api/v1/slow ") && slowRelease != null) {
                try { slowArrived.countDown(); slowRelease.await(10, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
            }
            if (request.contains("/latest.json ")) feedRequests.incrementAndGet();
            boolean auth = request.contains("/api/v1/auth/");
            byte[] bytes = auth && authResponse != null ? authResponse : request.contains("/latest.json ") ? feed : request.contains("/bundle.zip ") ? archive : "{\"ok\":true}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            OutputStream output = socket.getOutputStream();
            output.write(("HTTP/1.1 " + (auth ? authStatus : 200) + " Response\r\nContent-Type: application/json\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\n\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII)); output.write(bytes); output.flush();
        } catch (Exception error) { android.util.Log.e("UpdateFixtureTLS", "fixture_server", error); }
    }
    private JSONObject config() throws Exception {
        return new JSONObject().put("enabled",true).put("release",1).put("version","fixture-1").put("shellCode",4).put("url",base+"/latest.json").put("apiOrigin",base+"/backendApi").put("publicKey",Base64.encodeToString(certificate.getPublicKey().getEncoded(),Base64.NO_WRAP));
    }
    /** APK 检查复用真实 TLS 夹具，验证小时节流、缓存恢复、无新版和异常大清单。 */
    @Test public void apkHourlyCheckOverTls() throws Exception {
        var checker = new ApkUpdateChecker(isolated, new JSONObject().put("feedUrl", base+"/latest.json").put("downloadUrl", base+"/download/"));
        long current = isolated.getPackageManager().getPackageInfo(isolated.getPackageName(),0).getLongVersionCode();
        long now = 10000000;
        JSONObject latest = new JSONObject().put("schema",1).put("versionCode",current+1).put("version","9.0.0").put("channel","debug");
        feed = latest.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        checker.checkAt(now,null); assertEquals(current+1,checker.pending(now).code());
        checker.prompted(checker.pending(now),now); assertNull(checker.pending(now+1000));
        feed = latest.put("versionCode",current+2).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        checker.checkAt(now+1000,null); assertNull(checker.pending(now+1000));
        checker.checkAt(now+ApkUpdateChecker.INTERVAL_MS,null); assertEquals(current+2,checker.pending(now+ApkUpdateChecker.INTERVAL_MS).code());
        // 构造新检查器仍保留候选版本；异常清单不能覆盖最后确认的升级信息。
        checker = new ApkUpdateChecker(isolated,new JSONObject().put("feedUrl",base+"/latest.json").put("downloadUrl",base+"/download/"));
        feed = new byte[65537]; checker.checkAt(now+2*ApkUpdateChecker.INTERVAL_MS,null);
        assertEquals(current+2,checker.pending(now+2*ApkUpdateChecker.INTERVAL_MS).code());
        feed = latest.put("versionCode",current).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        checker.checkAt(now+3*ApkUpdateChecker.INTERVAL_MS,null); assertNull(checker.pending(now+3*ApkUpdateChecker.INTERVAL_MS));
    }
    /** 系统弹性窗口内也要检查，随后前台恢复不能紧接着重复请求。 */
    @Test public void apkBackgroundFlexDoesNotSkipAnEntireHour() throws Exception {
        var checker = new ApkUpdateChecker(isolated,new JSONObject().put("feedUrl",base+"/latest.json").put("downloadUrl",base+"/download/"));
        long current = isolated.getPackageManager().getPackageInfo(isolated.getPackageName(),0).getLongVersionCode(), now=20000000;
        JSONObject latest = new JSONObject().put("schema",1).put("versionCode",current+1).put("version","9.0.0").put("channel","debug");
        feed=latest.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);checker.checkAt(now,null);
        feed=latest.put("versionCode",current+2).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        checker.checkAt(now+ApkUpdateChecker.INTERVAL_MS-ApkUpdateJobService.FLEX_MS,null,true);
        assertEquals(current+2,checker.pending(now+ApkUpdateChecker.INTERVAL_MS).code());
        feed=latest.put("versionCode",current+3).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        checker.checkAt(now+ApkUpdateChecker.INTERVAL_MS,null);
        assertEquals(current+2,checker.pending(now+ApkUpdateChecker.INTERVAL_MS).code());
    }
    private static String hash(byte[] bytes) throws Exception {
        StringBuilder out = new StringBuilder(); for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) out.append(String.format(Locale.ROOT,"%02x",b&255)); return out.toString();
    }
    private void release(long number, boolean badHash, boolean traversal) throws Exception {
        byte[] html = ("<!doctype html><html><head></head><body>fixture-" + number + "</body></html>").getBytes(java.nio.charset.StandardCharsets.UTF_8);
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        String name = traversal ? "../escape.html" : "index.html";
        try (ZipOutputStream zip = new ZipOutputStream(buffer)) { zip.putNextEntry(new ZipEntry(name)); zip.write(html); zip.closeEntry(); }
        archive = buffer.toByteArray();
        JSONObject files = new JSONObject().put(name,hash(html));
        if (traversal) files.put("index.html",hash(html));
        JSONObject release = new JSONObject().put("schema",1).put("release",number).put("version","fixture-"+number).put("minShellCode",4).put("bridgeVersion",1).put("apiOrigin",base+"/backendApi").put("url",base+"/bundle.zip").put("bytes",archive.length).put("sha256",badHash?"bad":hash(archive)).put("files",files);
        byte[] payload = release.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Signature signature = Signature.getInstance("SHA256withRSA"); signature.initSign(privateKey); signature.update(payload);
        feed = new JSONObject().put("payload",Base64.encodeToString(payload,Base64.NO_WRAP)).put("signature",Base64.encodeToString(signature.sign(),Base64.NO_WRAP)).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }
    private String page(WebBundleUpdater updater) throws Exception { try (InputStream input = updater.open("index.html")) { return new String(BundleIO.read(input),java.nio.charset.StandardCharsets.UTF_8); } }
    /** 本地启动只读取已安装包，不能等待网络。 */
    @Test public void localPreparationDoesNotFetchRemoteFeed() throws Exception {
        int before = feedRequests.get();
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config());
        updater.prepareLocal();
        assertEquals(before,feedRequests.get());
        updater.confirm();
    }

    /** 后台下载版本不能打断当前页面，下次本地启动才无网络切换。 */
    @Test public void downloadedBundleAppliesOnNextLocalStart() throws Exception {
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config());
        updater.prepare((phase, percent) -> {});
        updater.confirm();
        assertTrue(page(updater).contains("fixture-2"));

        release(3,false,false);
        updater.refreshRemote();
        assertTrue("后台下载后当前页面保持稳定版本",page(updater).contains("fixture-2"));

        updater = new WebBundleUpdater(isolated,config());
        updater.prepareLocal();
        assertTrue("下次本地启动提升 ready 包",page(updater).contains("fixture-3"));
        assertTrue(updater.hasCandidate());
        updater.confirm();
    }

    /** 每次冷启动重新请求清单，同次启动使用最新版；无新版仍检查但不产生候选。 */
    @Test public void everyColdStartFetchesAndAppliesLatest() throws Exception {
        int before = feedRequests.get();
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config());
        updater.prepare((p,n) -> {});
        assertEquals(before + 1,feedRequests.get());
        assertTrue(page(updater).contains("fixture-2")); updater.confirm();
        release(3,false,false);
        updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n) -> {});
        assertEquals(before + 2,feedRequests.get());
        assertTrue(page(updater).contains("fixture-3")); updater.confirm();
        updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n) -> {});
        assertEquals(before + 3,feedRequests.get());
        assertTrue(page(updater).contains("fixture-3")); assertFalse(updater.hasCandidate());
    }

    /** 旧壳遗留 ready 包可直接启动；新清单损坏时也不得丢弃该已验证候选。 */
    @Test public void coldStartRetainsReadyWhenRemoteFails() throws Exception {
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config());
        updater.prepare((p,n) -> {}); updater.confirm();
        release(3,false,false); updater.refreshRemote();
        feed = "invalid-envelope".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n) -> {});
        assertTrue(page(updater).contains("fixture-3")); assertTrue(updater.hasCandidate());
        updater.confirm();
        updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n) -> {});
        assertTrue(page(updater).contains("fixture-3")); assertFalse(updater.hasCandidate());
    }

    @Test public void signedInstallTamperRestartAndRollback() throws Exception {
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config());
        List<String> phases = new ArrayList<>(); updater.prepare((phase, percent) -> phases.add(phase));
        assertTrue("签名包应真实下载并进入候选",page(updater).contains("fixture-2"));
        assertTrue(phases.contains("downloading")); assertTrue(phases.contains("verifying"));
        updater.confirm();
        release(3,true,false); updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n)->{});
        assertTrue("篡改包保留稳定版本",page(updater).contains("fixture-2"));
        release(3,false,false); updater.prepare((p,n)->{}); assertTrue(page(updater).contains("fixture-3"));
        updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n)->{});
        assertTrue("未确认版本在重启后回退",page(updater).contains("fixture-2"));
        release(4,false,true); updater.prepare((p,n)->{}); assertTrue(page(updater).contains("fixture-2"));
        assertFalse(new File(isolated.getFilesDir(),"escape.html").exists());
        release(5,false,false); updater.prepare((p,n)->{}); assertTrue(page(updater).contains("fixture-5"));
        assertTrue(updater.rollback()); assertTrue(page(updater).contains("fixture-2"));
        // 改签名本身同样必须失败，不能仅凭HTTPS接受包。
        JSONObject envelope = new JSONObject(new String(feed,java.nio.charset.StandardCharsets.UTF_8)); envelope.put("signature",Base64.encodeToString(new byte[256],Base64.NO_WRAP)); feed = envelope.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        updater.prepare((p,n)->{}); assertTrue(page(updater).contains("fixture-2"));
    }
    @Test public void localServerRejectsUnauthenticatedAndStreamsPinnedApi() throws Exception {
        WebBundleUpdater updater = new WebBundleUpdater(isolated,config()); updater.prepare((p,n)->{}); updater.confirm();
        try (LocalWebServer local = new LocalWebServer(isolated,updater)) {
            assertFalse(local.trusted(local.origin()+".attacker.example"));
            HttpURLConnection unauthorized = (HttpURLConnection)new URL(local.origin()+"/").openConnection();
            assertEquals(403,unauthorized.getResponseCode()); unauthorized.disconnect();
            String token = local.startHeaders().get("X-Photo-Nini-Bootstrap");
            HttpURLConnection bootstrap = (HttpURLConnection)new URL(local.startUrl()).openConnection();
            bootstrap.setInstanceFollowRedirects(false); bootstrap.setRequestProperty("X-Photo-Nini-Bootstrap",token);
            assertEquals(302,bootstrap.getResponseCode()); assertTrue(bootstrap.getHeaderField("Set-Cookie").contains("HttpOnly")); bootstrap.disconnect();
            HttpURLConnection page = (HttpURLConnection)new URL(local.origin()+"/").openConnection(); page.setRequestProperty("Cookie","photo_nini_local="+token);
            assertEquals(200,page.getResponseCode()); assertTrue(new String(BundleIO.read(page.getInputStream()),java.nio.charset.StandardCharsets.UTF_8).contains("/__native.js")); page.disconnect();
            HttpURLConnection missing = (HttpURLConnection)new URL(local.origin()+"/missing.js").openConnection(); missing.setRequestProperty("Cookie","photo_nini_local="+token); missing.setRequestProperty("Accept","text/html"); assertEquals(404,missing.getResponseCode()); missing.disconnect();
            HttpURLConnection api = (HttpURLConnection)new URL(local.origin()+"/api/v1/test").openConnection(); api.setRequestProperty("Cookie","photo_nini_local="+token);
            assertEquals(200,api.getResponseCode()); assertTrue(new String(BundleIO.read(api.getInputStream()),java.nio.charset.StandardCharsets.UTF_8).contains("ok")); api.disconnect();
            // 验证流式上传、鉴权头和既有反向代理前缀；本机凭据绝不能发往上游。
            HttpURLConnection post = (HttpURLConnection)new URL(local.origin()+"/api/v1/test").openConnection();
            post.setRequestMethod("POST"); post.setDoOutput(true); post.setFixedLengthStreamingMode(12);
            post.setRequestProperty("Cookie","photo_nini_local="+token); post.setRequestProperty("Authorization","Bearer fixture-token");
            try (OutputStream body = post.getOutputStream()) { body.write("fixture-body".getBytes(java.nio.charset.StandardCharsets.US_ASCII)); }
            assertEquals(200,post.getResponseCode()); post.disconnect();
            assertTrue(lastApiPath.contains("/backendApi/api/v1/test")); assertEquals("fixture-body",lastApiBody);
            assertEquals("Bearer fixture-token",lastApiAuthorization); assertEquals("",lastApiCookie);
            HttpURLConnection cross = (HttpURLConnection)new URL(local.origin()+"/api/v1/test").openConnection(); cross.setRequestProperty("Cookie","photo_nini_local="+token); cross.setRequestProperty("Origin","https://attacker.invalid"); assertEquals(403,cross.getResponseCode()); cross.disconnect();
        }
    }
    /** 旧壳固定 4 线程时，慢图片请求会占满本机代理并饿死列表/控制接口；新线程池必须保留响应通道。 */
    @Test public void localServerKeepsControlRequestsResponsiveDuringSlowTransfers() throws Exception {
        WebBundleUpdater updater = new WebBundleUpdater(isolated, config()); updater.prepare((p,n)->{}); updater.confirm();
        try (LocalWebServer local = new LocalWebServer(isolated, updater)) {
            String cookie = "photo_nini_local=" + local.startHeaders().get("X-Photo-Nini-Bootstrap");
            int slowCount = 8;
            slowArrived = new CountDownLatch(slowCount); slowRelease = new CountDownLatch(1);
            ExecutorService clients = Executors.newCachedThreadPool();
            List<Future<Integer>> slow = new ArrayList<>();
            for (int index = 0; index < slowCount; index++) slow.add(clients.submit(() -> requestStatus(local.origin() + "/api/v1/slow", cookie)));
            try {
                assertTrue("慢请求应并发进入上游，而不是被 4 个代理线程阻塞", slowArrived.await(8, TimeUnit.SECONDS));
                Future<Integer> fast = clients.submit(() -> requestStatus(local.origin() + "/api/v1/test", cookie));
                assertEquals("慢请求未结束时列表等控制接口仍应响应", 200, fast.get(5, TimeUnit.SECONDS).intValue());
            } finally {
                slowRelease.countDown();
                for (Future<Integer> item : slow) item.get(10, TimeUnit.SECONDS);
                clients.shutdownNow();
                slowRelease = null;
            }
        }
    }
    private int requestStatus(String target, String cookie) throws Exception {
        HttpURLConnection connection = (HttpURLConnection)new URL(target).openConnection();
        connection.setConnectTimeout(5000); connection.setReadTimeout(20000);
        connection.setRequestProperty("Cookie", cookie);
        try { return connection.getResponseCode(); } finally { connection.disconnect(); }
    }
    /** 在网页收到登录结果之前，HTTP代理必须完成加密落盘；网络故障和旧401不能清除新会话。 */
    @Test public void proxyPersistsBeforeResponseAndLogoutWins() throws Exception {
        WebBundleUpdater updater=new WebBundleUpdater(isolated,config()); updater.prepare((p,n)->{}); updater.confirm();
        JSONObject tokens=new JSONObject().put("access_token","synthetic-access").put("refresh_token","synthetic-refresh").put("session_id","synthetic-session").put("orgid",17).put("session_version",2);
        authResponse=new JSONObject().put("data",new JSONObject().put("tokens",tokens)).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        try(LocalWebServer local=new LocalWebServer(isolated,updater)) {
            String cookie="photo_nini_local="+local.startHeaders().get("X-Photo-Nini-Bootstrap");
            assertEquals(200,authRequest(local,cookie,"login","{}"));
            SessionVault reopened=new SessionVault(isolated,base+"/backendApi"); assertTrue(reopened.bootstrap().contains("synthetic-refresh"));
            tokens.put("refresh_token","rotated-refresh"); authResponse=new JSONObject().put("data",new JSONObject().put("tokens",tokens)).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            assertEquals(200,authRequest(local,cookie,"refresh","{\"refresh_token\":\"synthetic-refresh\"}")); assertTrue(reopened.bootstrap().contains("rotated-refresh"));
            authStatus=503;authResponse="{}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            assertEquals(503,authRequest(local,cookie,"refresh","{\"refresh_token\":\"rotated-refresh\"}"));assertTrue(reopened.bootstrap().contains("rotated-refresh"));
            authStatus=403;assertEquals(403,authRequest(local,cookie,"refresh","{\"refresh_token\":\"rotated-refresh\"}"));assertTrue(reopened.bootstrap().contains("rotated-refresh"));
            authStatus=401;assertEquals(401,authRequest(local,cookie,"refresh","{\"refresh_token\":\"synthetic-refresh\"}"));assertTrue(reopened.bootstrap().contains("rotated-refresh"));
            authStatus=200; assertEquals(200,authRequest(local,cookie,"logout","{}"));assertFalse(reopened.bootstrap().contains("rotated-refresh"));
        }
    }
    private int authRequest(LocalWebServer local,String cookie,String endpoint,String body) throws Exception {
        HttpURLConnection connection=(HttpURLConnection)new URL(local.origin()+"/api/v1/auth/"+endpoint).openConnection();
        connection.setRequestMethod("POST");connection.setDoOutput(true);connection.setRequestProperty("Cookie",cookie);connection.setRequestProperty("Content-Type","application/json");byte[] bytes=body.getBytes(java.nio.charset.StandardCharsets.UTF_8);connection.setFixedLengthStreamingMode(bytes.length);
        try(OutputStream output=connection.getOutputStream()){output.write(bytes);}int status=connection.getResponseCode();connection.disconnect();return status;
    }

}
