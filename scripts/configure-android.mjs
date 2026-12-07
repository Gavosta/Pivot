import fs from 'node:fs';
import path from 'node:path';

const runNumber = Number.parseInt(process.argv[2] || '1', 10) || 1;
const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const buildGradlePath = path.resolve('android/app/build.gradle');
const proguardRulesPath = path.resolve('android/app/proguard-rules.pro');
const javaPkgDir = path.resolve('android/app/src/main/java/com/pivot/explorateur');
const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
const syncPluginPath = path.join(javaPkgDir, 'PivotDeviceSyncPlugin.java');

const permissionTags = [
  '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_VISUAL_USER_SELECTED" />',
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />',
  '<uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />',
  '<uses-permission android:name="android.permission.NEARBY_WIFI_DEVICES" android:usesPermissionFlags="neverForLocation" />',
];

const blockedPermissions = [
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.QUERY_ALL_PACKAGES',
];

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  // Strip high-risk permissions flagged by Google Play Protect
  for (const blocked of blockedPermissions) {
    const permRegex = new RegExp(
      `\\s*<uses-permission[^>]*android:name="${blocked.replace(/\./g, '\\.')}"[^>]*\\/?>`,
      'g'
    );
    manifest = manifest.replace(permRegex, '');
  }

  // Ensure android:allowBackup="false" for security hardening
  if (manifest.includes('android:allowBackup="true"')) {
    manifest = manifest.replace('android:allowBackup="true"', 'android:allowBackup="false"');
  } else if (!manifest.includes('android:allowBackup=')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:allowBackup="false"'
    );
  }

  // Enable requestLegacyExternalStorage for Android 10 compatibility
  if (!manifest.includes('android:requestLegacyExternalStorage')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:requestLegacyExternalStorage="true"'
    );
  }

  // Allow local LAN HTTP (http://192.168.x.x:8765) for Wi-Fi device-to-device sharing
  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }

  for (const tag of permissionTags) {
    const nameMatch = tag.match(/android:name="([^"]+)"/);
    const permName = nameMatch ? nameMatch[1] : '';
    if (permName && !manifest.includes(`android:name="${permName}"`)) {
      manifest = manifest.replace(
        '<application',
        `    ${tag}\n\n    <application`
      );
    }
  }

  // Standard Android 11+ <queries> visibility for user-launchable apps (replaces QUERY_ALL_PACKAGES)
  if (!manifest.includes('android.intent.action.MAIN') || !manifest.includes('<queries>')) {
    const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.LAUNCHER" />
        </intent>
    </queries>`;
    if (!manifest.includes('<queries>')) {
      manifest = manifest.replace('<application', `${queriesBlock}\n\n    <application`);
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Configured AndroidManifest.xml with clean Scoped Storage & <queries> permissions.');
}

if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "1.0.${runNumber}"`);

  if (process.env.PIVOT_KEYSTORE_PATH && !gradle.includes('signingConfigs')) {
    gradle = gradle.replace(
      /buildTypes\s*\{/,
      `signingConfigs {
        release {
            storeFile file(System.getenv("PIVOT_KEYSTORE_PATH"))
            storePassword System.getenv("PIVOT_KEYSTORE_PASSWORD")
            keyAlias System.getenv("PIVOT_KEY_ALIAS")
            keyPassword System.getenv("PIVOT_KEY_PASSWORD")
        }
    }
    buildTypes {`
    );
    gradle = gradle.replace(
      /buildTypes\s*\{\s*release\s*\{/,
      `buildTypes {
        release {
            signingConfig signingConfigs.release`
    );
  }

  if (!gradle.includes('com.hierynomus:smbj')) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {\n    implementation 'com.hierynomus:smbj:0.13.0'\n    implementation 'com.rapid7.client:dcerpc:0.12.13'`
    );
  }

  if (!gradle.includes('packaging {') && !gradle.includes('packagingOptions {')) {
    gradle = gradle.replace(
      /buildTypes\s*\{/,
      `packaging {
        resources {
            excludes += ['META-INF/LICENSE*', 'META-INF/NOTICE*', 'META-INF/DEPENDENCIES', 'META-INF/*.SF', 'META-INF/*.DSA', 'META-INF/*.RSA']
        }
    }
    buildTypes {`
    );
  }

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle versionCode=${runNumber}, versionName=1.0.${runNumber}`);
}

if (fs.existsSync(proguardRulesPath)) {
  let rules = fs.readFileSync(proguardRulesPath, 'utf8');
  if (!rules.includes('ActivityCallback')) {
    rules += `\n# Keep Pivot native Capacitor plugin and callbacks\n-keep class com.pivot.explorateur.** { *; }\n-keepclassmembers class * extends com.getcapacitor.Plugin {\n    @com.getcapacitor.PluginMethod <methods>;\n    @com.getcapacitor.annotation.PermissionCallback <methods>;\n    @com.getcapacitor.annotation.ActivityCallback <methods>;\n}\n`;
  }
  if (!rules.includes('com.hierynomus')) {
    rules += `\n# Keep SMBJ + DCERPC + BouncyCastle native SMB client\n-keep class com.hierynomus.** { *; }\n-keep class com.rapid7.** { *; }\n-keep class org.bouncycastle.** { *; }\n-keep class net.engio.** { *; }\n-dontwarn com.hierynomus.**\n-dontwarn com.rapid7.**\n-dontwarn org.bouncycastle.**\n-dontwarn net.engio.**\n-dontwarn org.slf4j.**\n-dontwarn javax.naming.**\n-dontwarn java.lang.management.**\n`;
  }
  fs.writeFileSync(proguardRulesPath, rules, 'utf8');
  console.log('Configured proguard-rules.pro for PivotDeviceSyncPlugin & SMBJ.');
}

const pivotDeviceSyncPluginJava = `package com.pivot.explorateur;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.ContentObserver;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.ConnectivityManager;
import android.net.DhcpInfo;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.FileObserver;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.hierynomus.msdtyp.AccessMask;
import com.hierynomus.msfscc.FileAttributes;
import com.hierynomus.msfscc.fileinformation.FileIdBothDirectoryInformation;
import com.hierynomus.mssmb2.SMB2CreateDisposition;
import com.hierynomus.mssmb2.SMB2ShareAccess;
import com.hierynomus.security.bc.BCSecurityProvider;
import com.hierynomus.smbj.SMBClient;
import com.hierynomus.smbj.SmbConfig;
import com.hierynomus.smbj.auth.AuthenticationContext;
import com.hierynomus.smbj.connection.Connection;
import com.hierynomus.smbj.session.Session;
import com.hierynomus.smbj.share.DiskShare;
import com.hierynomus.smbj.share.Share;
import com.rapid7.client.dcerpc.mssrvs.ServerService;
import com.rapid7.client.dcerpc.mssrvs.dto.NetShareInfo0;
import com.rapid7.client.dcerpc.transport.RPCTransport;
import com.rapid7.client.dcerpc.transport.SMBTransportFactories;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "PivotDeviceSync",
    permissions = {
        @Permission(
            alias = "media",
            strings = {
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO
            }
        ),
        @Permission(
            alias = "storage",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        )
    }
)
public class PivotDeviceSyncPlugin extends Plugin {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ContentObserver mediaObserver;
    private final List<FileObserver> directoryObservers = new ArrayList<>();
    private final Set<String> observedSafTrees = new HashSet<>();
    private BroadcastReceiver packageReceiver;
    private volatile ServerSocket wifiShareSocket;
    private volatile boolean wifiShareRunning = false;
    private volatile int wifiSharePort = 8765;
    private volatile ExecutorService wifiShareExecutor;
    private NsdManager.RegistrationListener nsdRegListener;
    private final Map<String, JSObject> sharedFileIndex = new ConcurrentHashMap<>();
    private final Runnable notifyChangeRunnable = new Runnable() {
        @Override
        public void run() {
            JSObject payload = new JSObject();
            payload.put("granted", hasMediaOrStorageAccess());
            payload.put("timestamp", System.currentTimeMillis());
            notifyListeners("deviceFilesChanged", payload);
        }
    };

    @Override
    public void load() {
        super.load();
        try {
            mediaObserver = new ContentObserver(mainHandler) {
                @Override
                public void onChange(boolean selfChange) {
                    scheduleDeviceChangeNotification();
                }

                @Override
                public void onChange(boolean selfChange, Uri uri) {
                    scheduleDeviceChangeNotification();
                }
            };
            ContentResolver resolver = getContext().getContentResolver();
            resolver.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            resolver.registerContentObserver(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            resolver.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            if (Build.VERSION.SDK_INT >= 29) {
                resolver.registerContentObserver(MediaStore.Downloads.EXTERNAL_CONTENT_URI, true, mediaObserver);
            }
            resolver.registerContentObserver(MediaStore.Files.getContentUri("external"), true, mediaObserver);
            registerPersistedSafObservers();
        } catch (Exception ignored) {
        }

        registerDirectoryObservers();
        registerPackageChangeReceiver();
    }

    private void registerPersistedSafObservers() {
        if (mediaObserver == null) return;
        try {
            ContentResolver resolver = getContext().getContentResolver();
            List<UriPermission> persisted = resolver.getPersistedUriPermissions();
            for (UriPermission perm : persisted) {
                if (!perm.isReadPermission()) continue;
                Uri treeUri = perm.getUri();
                String key = treeUri.toString();
                if (observedSafTrees.contains(key)) continue;
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, rootDocId);
                resolver.registerContentObserver(childrenUri, true, mediaObserver);
                observedSafTrees.add(key);
            }
        } catch (Exception ignored) {
        }
    }

    private void registerDirectoryObservers() {
        stopDirectoryObservers();
        try {
            File root = Environment.getExternalStorageDirectory();
            if (root == null || !root.exists()) return;
            final int mask =
                FileObserver.CREATE
                    | FileObserver.CLOSE_WRITE
                    | FileObserver.MODIFY
                    | FileObserver.MOVED_TO
                    | FileObserver.MOVED_FROM
                    | FileObserver.DELETE
                    | FileObserver.DELETE_SELF;
            String[] dirs = new String[] { "Documents", "Download", "DCIM", "Pictures", "Movies", "Music" };
            for (String sub : dirs) {
                File dir = new File(root, sub);
                if (!dir.exists() || !dir.isDirectory()) continue;
                FileObserver observer = createDirectoryObserver(dir, mask);
                observer.startWatching();
                directoryObservers.add(observer);
            }
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private FileObserver createDirectoryObserver(File dir, int mask) {
        if (Build.VERSION.SDK_INT >= 29) {
            return new FileObserver(dir, mask) {
                @Override
                public void onEvent(int event, String path) {
                    if (path != null && path.startsWith(".")) return;
                    scheduleDeviceChangeNotification();
                }
            };
        }
        return new FileObserver(dir.getAbsolutePath(), mask) {
            @Override
            public void onEvent(int event, String path) {
                if (path != null && path.startsWith(".")) return;
                scheduleDeviceChangeNotification();
            }
        };
    }

    private void stopDirectoryObservers() {
        for (FileObserver obs : directoryObservers) {
            try {
                obs.stopWatching();
            } catch (Exception ignored) {
            }
        }
        directoryObservers.clear();
    }

    private void registerPackageChangeReceiver() {
        try {
            packageReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    scheduleDeviceChangeNotification();
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_PACKAGE_ADDED);
            filter.addAction(Intent.ACTION_PACKAGE_REMOVED);
            filter.addAction(Intent.ACTION_PACKAGE_REPLACED);
            filter.addDataScheme("package");
            ContextCompat.registerReceiver(
                getContext(),
                packageReceiver,
                filter,
                ContextCompat.RECEIVER_EXPORTED
            );
        } catch (Exception ignored) {
            packageReceiver = null;
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        registerPersistedSafObservers();
        scheduleDeviceChangeNotification();
    }

    @Override
    protected void handleOnDestroy() {
        stopWifiShareInternal();
        stopDirectoryObservers();
        mainHandler.removeCallbacks(notifyChangeRunnable);
        if (packageReceiver != null) {
            try {
                getContext().unregisterReceiver(packageReceiver);
            } catch (Exception ignored) {
            }
            packageReceiver = null;
        }
        if (mediaObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(mediaObserver);
            } catch (Exception ignored) {
            }
            mediaObserver = null;
        }
        observedSafTrees.clear();
        super.handleOnDestroy();
    }

    private void scheduleDeviceChangeNotification() {
        mainHandler.removeCallbacks(notifyChangeRunnable);
        mainHandler.postDelayed(notifyChangeRunnable, 550);
    }

    private boolean hasMediaOrStorageAccess() {
        if (Build.VERSION.SDK_INT >= 33) {
            boolean hasAny = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (!hasAny && Build.VERSION.SDK_INT >= 34) {
                hasAny = ContextCompat.checkSelfPermission(
                    getContext(),
                    Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
                ) == PackageManager.PERMISSION_GRANTED;
            }
            return hasAny;
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAllMediaAccess() {
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private int getPersistedSafTreesCount() {
        try {
            List<UriPermission> perms = getContext().getContentResolver().getPersistedUriPermissions();
            int count = 0;
            for (UriPermission perm : perms) {
                if (perm.isReadPermission()) count++;
            }
            return count;
        } catch (Exception ignored) {
            return 0;
        }
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        JSObject ret = new JSObject();
        boolean granted = hasMediaOrStorageAccess();
        boolean hasAllMedia = hasAllMediaAccess();
        int persistedTrees = getPersistedSafTreesCount();
        long totalBytes = 0L;
        long freeBytes = 0L;
        try {
            StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
            totalBytes = stat.getTotalBytes();
            freeBytes = stat.getAvailableBytes();
        } catch (Exception ignored) {
        }
        ret.put("granted", granted || persistedTrees > 0);
        ret.put("hasAllMedia", hasAllMedia);
        ret.put("allFilesAccess", hasAllMedia || persistedTrees > 0);
        ret.put("persistedTrees", persistedTrees);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("totalBytes", totalBytes);
        ret.put("freeBytes", freeBytes);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        if (hasAllMediaAccess()) {
            getStorageStatus(call);
            return;
        }

        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("media", call, "permissionsResultCallback");
        } else {
            requestPermissionForAlias("storage", call, "permissionsResultCallback");
        }
    }

    @PermissionCallback
    private void permissionsResultCallback(PluginCall call) {
        if (call == null) return;
        registerDirectoryObservers();
        scheduleDeviceChangeNotification();
        getStorageStatus(call);
    }

    @PluginMethod
    public void pickDeviceFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            ret.put("picked", false);
            ret.put("persistedTrees", getPersistedSafTreesCount());
            call.resolve(ret);
            return;
        }
        Uri treeUri = result.getData().getData();
        int takeFlags = result.getData().getFlags()
            & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (takeFlags == 0) {
            takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Exception ex) {
            try {
                getContext().getContentResolver().takePersistableUriPermission(
                    treeUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                );
            } catch (Exception ignored) {
            }
        }
        registerPersistedSafObservers();
        scheduleDeviceChangeNotification();
        ret.put("picked", true);
        ret.put("uri", treeUri.toString());
        ret.put("persistedTrees", getPersistedSafTreesCount());
        call.resolve(ret);
    }

    private String detectKind(String name, String mime) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf") || m.equals("application/pdf")) return "pdf";
        if (lower.endsWith(".docx") || lower.endsWith(".doc")
            || m.contains("wordprocessingml") || m.equals("application/msword")) return "word";
        if (lower.endsWith(".apk") || m.equals("application/vnd.android.package-archive")) return "apk";
        if (m.startsWith("image/") || lower.matches(".*\\\\.(png|jpe?g|webp|gif|bmp|heic|svg)$")) return "image";
        if (m.startsWith("video/") || lower.matches(".*\\\\.(mp4|mkv|webm|mov|avi|3gp|m4v)$")) return "video";
        if (m.startsWith("audio/") || lower.matches(".*\\\\.(mp3|wav|ogg|m4a|flac|aac)$")) return "audio";
        if (lower.matches(".*\\\\.(zip|rar|7z|tar|gz)$")) return "archive";
        if (lower.matches(".*\\\\.(txt|md|csv|json|xml|rtf|odt|ods|odp|xls|xlsx|ppt|pptx|log)$")
            || m.startsWith("text/")) return "document";
        return null;
    }

    private void queryMediaStore(
        Uri collection,
        String forcedKind,
        JSArray out,
        Set<String> seenKeys,
        int limit
    ) {
        ContentResolver resolver = getContext().getContentResolver();
        String[] projection = Build.VERSION.SDK_INT >= 29
            ? new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED
            }
            : new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED
            };
        String sortOrder = MediaStore.MediaColumns.DATE_MODIFIED + " DESC";
        try (Cursor cursor = resolver.query(collection, projection, null, null, sortOrder)) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
            int nameCol = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
            int relCol = Build.VERSION.SDK_INT >= 29
                ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                : -1;
            int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);

            while (cursor.moveToNext() && out.length() < limit) {
                String path = dataCol >= 0 ? cursor.getString(dataCol) : null;
                String relPath = relCol >= 0 ? cursor.getString(relCol) : null;
                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                if ((name == null || name.isEmpty()) && path != null) {
                    name = new File(path).getName();
                }
                if (name == null || name.isEmpty() || name.startsWith(".")) continue;

                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                String kind = forcedKind != null ? forcedKind : detectKind(name, mime);
                if (kind == null) continue;

                long id = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                long modSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                Uri itemUri = id > 0 ? ContentUris.withAppendedId(collection, id) : null;

                String parentFolder = "Stockage mobile";
                if (path != null && !path.isEmpty()) {
                    File parent = new File(path).getParentFile();
                    if (parent != null && parent.getName() != null && !parent.getName().isEmpty()) {
                        parentFolder = parent.getName();
                    }
                } else if (relPath != null && !relPath.isEmpty()) {
                    String cleanRel = relPath.replaceAll("/+$", "");
                    int lastSlash = cleanRel.lastIndexOf('/');
                    String seg = lastSlash >= 0 ? cleanRel.substring(lastSlash + 1) : cleanRel;
                    if (!seg.isEmpty()) {
                        parentFolder = seg;
                    }
                }

                String dedupKey = (path != null && !path.isEmpty())
                    ? path
                    : (itemUri != null ? itemUri.toString() : (collection.toString() + "/" + name + ":" + size));
                String softKey = "meta:" + parentFolder.toLowerCase(Locale.ROOT) + "/" + name.toLowerCase(Locale.ROOT) + ":" + size;
                if (seenKeys.contains(dedupKey) || seenKeys.contains(softKey)) continue;
                seenKeys.add(dedupKey);
                seenKeys.add(softKey);

                JSObject obj = new JSObject();
                obj.put("id", "device-" + dedupKey.hashCode() + "-" + name);
                obj.put("name", name);
                obj.put("path", path != null ? path : "");
                obj.put("uri", itemUri != null ? itemUri.toString() : "");
                obj.put("kind", kind);
                obj.put("size", size);
                obj.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                obj.put("modifiedAt", modSec > 0 ? modSec * 1000L : System.currentTimeMillis());
                obj.put("parentFolder", parentFolder);
                out.put(obj);
            }
        } catch (Exception ignored) {
            // Skip inaccessible MediaStore collection
        }
    }

    private void walkDirectory(File dir, JSArray out, Set<String> seenKeys, int depth, int limit) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 5 || out.length() >= limit) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (out.length() >= limit) break;
            String fname = child.getName();
            if (fname.startsWith(".")) continue;
            if (child.isDirectory()) {
                if (fname.equals("Android") && depth == 1) continue;
                walkDirectory(child, out, seenKeys, depth + 1, limit);
            } else if (child.isFile()) {
                String path = child.getAbsolutePath();
                String kind = detectKind(fname, "");
                if (kind == null) continue;
                long size = child.length();
                String parentName = dir.getName();
                String softKey = "meta:" + parentName.toLowerCase(Locale.ROOT) + "/" + fname.toLowerCase(Locale.ROOT) + ":" + size;
                if (seenKeys.contains(path) || seenKeys.contains(softKey)) continue;
                seenKeys.add(path);
                seenKeys.add(softKey);

                JSObject obj = new JSObject();
                obj.put("id", "device-" + path.hashCode() + "-" + fname);
                obj.put("name", fname);
                obj.put("path", path);
                obj.put("uri", Uri.fromFile(child).toString());
                obj.put("kind", kind);
                obj.put("size", size);
                obj.put("mimeType", guessMimeType(fname));
                obj.put("modifiedAt", child.lastModified());
                obj.put("parentFolder", parentName);
                out.put(obj);
            }
        }
    }

    private String extractFolderNameFromTreeId(String treeDocId) {
        if (treeDocId == null || treeDocId.isEmpty()) return "Dossier lié";
        int colon = treeDocId.lastIndexOf(':');
        String afterColon = colon >= 0 ? treeDocId.substring(colon + 1) : treeDocId;
        int slash = afterColon.lastIndexOf('/');
        String clean = slash >= 0 ? afterColon.substring(slash + 1) : afterColon;
        return clean.isEmpty() ? "Stockage lié" : clean;
    }

    private void walkSafTree(
        ContentResolver resolver,
        Uri treeUri,
        String parentDocumentId,
        String folderName,
        JSArray out,
        Set<String> seenKeys,
        int depth,
        int limit
    ) {
        if (depth > 5 || out.length() >= limit || parentDocumentId == null) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId);
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
            int nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
            int mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
            int sizeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
            int modCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);

            while (cursor.moveToNext() && out.length() < limit) {
                String docId = idCol >= 0 ? cursor.getString(idCol) : null;
                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                if (docId == null || name == null || name.isEmpty() || name.startsWith(".")) continue;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (name.equals("Android") && depth == 0) continue;
                    walkSafTree(resolver, treeUri, docId, name, out, seenKeys, depth + 1, limit);
                    continue;
                }

                String kind = detectKind(name, mime);
                if (kind == null) continue;

                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                long modifiedAt = modCol >= 0 ? cursor.getLong(modCol) : System.currentTimeMillis();
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                String dedupKey = docUri.toString();
                String softKey = "meta:" + folderName.toLowerCase(Locale.ROOT) + "/" + name.toLowerCase(Locale.ROOT) + ":" + size;
                if (seenKeys.contains(dedupKey) || seenKeys.contains(softKey)) continue;
                seenKeys.add(dedupKey);
                seenKeys.add(softKey);

                JSObject obj = new JSObject();
                obj.put("id", "device-" + dedupKey.hashCode() + "-" + name);
                obj.put("name", name);
                obj.put("path", "");
                obj.put("uri", docUri.toString());
                obj.put("kind", kind);
                obj.put("size", size);
                obj.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                obj.put("modifiedAt", modifiedAt > 0 ? modifiedAt : System.currentTimeMillis());
                obj.put("parentFolder", folderName);
                out.put(obj);
            }
        } catch (Exception ignored) {
            // Skip inaccessible SAF subtree
        }
    }

    @PluginMethod
    public void scanDeviceFiles(PluginCall call) {
        new Thread(() -> {
            JSArray files = new JSArray();
            Set<String> seenKeys = new HashSet<>();

            queryMediaStore(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenKeys, 2500);
            queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenKeys, files.length() + 600);
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenKeys, files.length() + 800);
            if (Build.VERSION.SDK_INT >= 29) {
                queryMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenKeys, files.length() + 800);
            }
            queryMediaStore(MediaStore.Files.getContentUri("external"), null, files, seenKeys, files.length() + 1200);

            int safLimit = files.length() + 1000;
            try {
                ContentResolver resolver = getContext().getContentResolver();
                List<UriPermission> persisted = resolver.getPersistedUriPermissions();
                for (UriPermission perm : persisted) {
                    if (files.length() >= safLimit) break;
                    if (!perm.isReadPermission()) continue;
                    Uri treeUri = perm.getUri();
                    String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                    String folderName = extractFolderNameFromTreeId(rootDocId);
                    walkSafTree(resolver, treeUri, rootDocId, folderName, files, seenKeys, 0, safLimit);
                }
            } catch (Exception ignored) {
            }

            File root = Environment.getExternalStorageDirectory();
            if (root != null && root.exists()) {
                int walkLimit = files.length() + 1000;
                String[] dirs = new String[] { "DCIM", "Pictures", "Download", "Documents", "Movies", "Music" };
                for (String sub : dirs) {
                    walkDirectory(new File(root, sub), files, seenKeys, 1, walkLimit);
                }
            }

            JSObject res = new JSObject();
            res.put("files", files);
            res.put("total", files.length());
            res.put("allFilesAccess", hasAllMediaAccess() || getPersistedSafTreesCount() > 0);
            call.resolve(res);
        }).start();
    }

    @PluginMethod
    public void listInstalledApps(PluginCall call) {
        new Thread(() -> {
            JSArray apps = new JSArray();
            PackageManager pm = getContext().getPackageManager();
            Set<String> seenPackages = new HashSet<>();
            try {
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> resolved = pm.queryIntentActivities(mainIntent, 0);
                for (ResolveInfo ri : resolved) {
                    if (ri.activityInfo == null || ri.activityInfo.packageName == null) continue;
                    String pkg = ri.activityInfo.packageName;
                    if (seenPackages.contains(pkg)) continue;
                    seenPackages.add(pkg);

                    ApplicationInfo info = ri.activityInfo.applicationInfo;
                    boolean isSystem = info != null && (info.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    String label = ri.loadLabel(pm) != null ? String.valueOf(ri.loadLabel(pm)) : pkg;
                    String versionName = "";
                    long versionCode = 0;
                    long lastUpdate = 0;
                    try {
                        PackageInfo pi = pm.getPackageInfo(pkg, 0);
                        versionName = pi.versionName != null ? pi.versionName : "";
                        versionCode = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                        lastUpdate = pi.lastUpdateTime;
                    } catch (Exception ignored) {
                    }

                    long apkSize = 0;
                    if (info != null && info.sourceDir != null) {
                        File apkFile = new File(info.sourceDir);
                        if (apkFile.exists()) apkSize = apkFile.length();
                    }

                    JSObject appObj = new JSObject();
                    appObj.put("packageName", pkg);
                    appObj.put("name", label);
                    appObj.put("versionName", versionName);
                    appObj.put("versionCode", versionCode);
                    appObj.put("size", apkSize);
                    appObj.put("isSystem", isSystem);
                    appObj.put("lastUpdateTime", lastUpdate);
                    appObj.put("canLaunch", true);
                    apps.put(appObj);
                }
            } catch (Exception ex) {
                call.reject("Impossible de lister les applications : " + ex.getMessage());
                return;
            }
            JSObject res = new JSObject();
            res.put("apps", apps);
            call.resolve(res);
        }).start();
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("packageName");
        if (pkg == null || pkg.isEmpty()) {
            call.reject("packageName requis");
            return;
        }
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (intent == null) {
            call.reject("Application non ouvrable directement.");
            return;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void uninstallApp(PluginCall call) {
        String pkg = call.getString("packageName");
        if (pkg == null || pkg.isEmpty()) {
            call.reject("packageName requis");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void readDeviceFile(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        new Thread(() -> {
            try {
                InputStream is = null;
                if (uriStr != null && !uriStr.isEmpty() && uriStr.startsWith("content://")) {
                    try {
                        is = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
                    } catch (Exception ignored) {
                    }
                }
                if (is == null && path != null && !path.isEmpty()) {
                    File f = new File(path);
                    if (f.exists() && f.canRead()) {
                        is = new FileInputStream(f);
                    }
                }
                if (is == null && uriStr != null && !uriStr.isEmpty()) {
                    is = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
                }
                if (is == null) {
                    call.reject("Fichier inaccessible sur l'appareil.");
                    return;
                }
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                int n;
                long total = 0;
                while ((n = is.read(chunk)) != -1) {
                    total += n;
                    if (total > 40L * 1024L * 1024L) {
                        is.close();
                        call.reject("Fichier trop volumineux pour lecture en mémoire (> 40 Mo).");
                        return;
                    }
                    buffer.write(chunk, 0, n);
                }
                is.close();
                String b64 = Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP);
                JSObject res = new JSObject();
                res.put("dataBase64", b64);
                res.put("size", total);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur lecture fichier mobile : " + ex.getMessage());
            }
        }).start();
    }

    private String guessMimeType(String filename) {
        if (filename == null) return "application/octet-stream";
        String lower = filename.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (lower.endsWith(".doc")) return "application/msword";
        String ext = MimeTypeMap.getFileExtensionFromUrl(lower);
        if (ext != null && !ext.isEmpty()) {
            String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (mime != null) return mime;
        }
        return "application/octet-stream";
    }

    @PluginMethod
    public void writeDeviceFile(PluginCall call) {
        String existingPath = call.getString("path");
        String folder = call.getString("folder", "Documents/Pivot");
        String name = call.getString("name");
        String dataBase64 = call.getString("dataBase64");
        if ((name == null || name.isEmpty()) && (existingPath == null || existingPath.isEmpty())) {
            call.reject("name ou path requis");
            return;
        }
        if (dataBase64 == null) {
            call.reject("dataBase64 requis");
            return;
        }
        new Thread(() -> {
            byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
            try {
                File target;
                if (existingPath != null && !existingPath.isEmpty()) {
                    target = new File(existingPath);
                    File parent = target.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }
                } else {
                    File root = Environment.getExternalStorageDirectory();
                    File dir = new File(root, folder);
                    if (!dir.exists()) {
                        dir.mkdirs();
                    }
                    target = new File(dir, name);
                }
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    fos.write(bytes);
                }
                MediaScannerConnection.scanFile(
                    getContext(),
                    new String[] { target.getAbsolutePath() },
                    null,
                    null
                );
                JSObject res = new JSObject();
                res.put("path", target.getAbsolutePath());
                res.put("uri", Uri.fromFile(target).toString());
                res.put("size", target.length());
                res.put("modifiedAt", target.lastModified());
                call.resolve(res);
                return;
            } catch (Exception directEx) {
                // Scoped Storage fallback on Android 10+ (no MANAGE_EXTERNAL_STORAGE required)
                if (Build.VERSION.SDK_INT >= 29) {
                    try {
                        String fileName = (name != null && !name.isEmpty())
                            ? name
                            : new File(existingPath).getName();
                        ContentResolver resolver = getContext().getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                        values.put(MediaStore.MediaColumns.MIME_TYPE, guessMimeType(fileName));
                        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOCUMENTS + "/Pivot");
                        Uri collection = MediaStore.Files.getContentUri("external");
                        Uri inserted = resolver.insert(collection, values);
                        if (inserted != null) {
                            try (OutputStream os = resolver.openOutputStream(inserted)) {
                                if (os != null) {
                                    os.write(bytes);
                                }
                            }
                            JSObject res = new JSObject();
                            res.put("path", "");
                            res.put("uri", inserted.toString());
                            res.put("size", bytes.length);
                            res.put("modifiedAt", System.currentTimeMillis());
                            call.resolve(res);
                            return;
                        }
                    } catch (Exception mediaEx) {
                        call.reject("Erreur écriture Scoped Storage : " + mediaEx.getMessage());
                        return;
                    }
                }
                call.reject("Erreur écriture sur le mobile : " + directEx.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void deleteDeviceFile(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        new Thread(() -> {
            boolean deleted = false;
            if (path != null && !path.isEmpty()) {
                File f = new File(path);
                if (f.exists()) {
                    deleted = f.delete();
                }
            }
            if (!deleted && uriStr != null && !uriStr.isEmpty() && uriStr.startsWith("content://")) {
                Uri parsedUri = Uri.parse(uriStr);
                try {
                    if (DocumentsContract.isDocumentUri(getContext(), parsedUri)) {
                        deleted = DocumentsContract.deleteDocument(getContext().getContentResolver(), parsedUri);
                    }
                    if (!deleted) {
                        int count = getContext().getContentResolver().delete(parsedUri, null, null);
                        deleted = count > 0;
                    }
                } catch (SecurityException secEx) {
                    if (Build.VERSION.SDK_INT >= 30 && getActivity() != null) {
                        try {
                            PendingIntent pi = MediaStore.createDeleteRequest(
                                getContext().getContentResolver(),
                                Collections.singletonList(parsedUri)
                            );
                            getActivity().startIntentSenderForResult(
                                pi.getIntentSender(),
                                9401,
                                null,
                                0,
                                0,
                                0
                            );
                            deleted = true;
                        } catch (Exception ignored) {
                        }
                    } else if (Build.VERSION.SDK_INT >= 29 && secEx instanceof RecoverableSecurityException && getActivity() != null) {
                        try {
                            PendingIntent pi = ((RecoverableSecurityException) secEx)
                                .getUserAction()
                                .getActionIntent();
                            getActivity().startIntentSenderForResult(
                                pi.getIntentSender(),
                                9401,
                                null,
                                0,
                                0,
                                0
                            );
                            deleted = true;
                        } catch (Exception ignored) {
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            if (path != null && !path.isEmpty()) {
                MediaScannerConnection.scanFile(getContext(), new String[] { path }, null, null);
            }
            JSObject res = new JSObject();
            res.put("deleted", deleted);
            call.resolve(res);
        }).start();
    }

    private File resolveSafeStorageDir(String relPath) throws Exception {
        File root = Environment.getExternalStorageDirectory();
        if (root == null) {
            throw new Exception("Stockage interne indisponible.");
        }
        String clean = relPath == null ? "" : relPath.replace('\\\\', '/').trim();
        while (clean.startsWith("/")) clean = clean.substring(1);
        while (clean.endsWith("/")) clean = clean.substring(0, clean.length() - 1);
        File target = clean.isEmpty() ? root : new File(root, clean);
        String rootCanon = root.getCanonicalPath();
        String targetCanon = target.getCanonicalPath();
        if (!targetCanon.equals(rootCanon) && !targetCanon.startsWith(rootCanon + File.separator)) {
            throw new Exception("Chemin hors stockage autorisé.");
        }
        return target;
    }

    @PluginMethod
    public void listDeviceDirectories(PluginCall call) {
        String relPath = call.getString("path", "");
        new Thread(() -> {
            try {
                File root = Environment.getExternalStorageDirectory();
                File dir = resolveSafeStorageDir(relPath);
                if (!dir.exists() || !dir.isDirectory()) {
                    call.reject("Dossier introuvable sur l'appareil.");
                    return;
                }
                String rootCanon = root.getCanonicalPath();
                String dirCanon = dir.getCanonicalPath();
                String currentRel = dirCanon.equals(rootCanon)
                    ? ""
                    : dirCanon.substring(rootCanon.length() + 1).replace('\\\\', '/');

                File[] children = dir.listFiles();
                List<File> subDirs = new ArrayList<>();
                if (children != null) {
                    for (File child : children) {
                        String name = child.getName();
                        if (name == null || name.isEmpty() || name.startsWith(".")) continue;
                        if (child.isDirectory()) {
                            subDirs.add(child);
                        }
                    }
                }
                Collections.sort(subDirs, new Comparator<File>() {
                    @Override
                    public int compare(File a, File b) {
                        return a.getName().compareToIgnoreCase(b.getName());
                    }
                });

                JSArray directories = new JSArray();
                for (File sub : subDirs) {
                    int dirCount = 0;
                    int fileCount = 0;
                    File[] grand = sub.listFiles();
                    if (grand != null) {
                        for (File g : grand) {
                            String gn = g.getName();
                            if (gn == null || gn.startsWith(".")) continue;
                            if (g.isDirectory()) dirCount++;
                            else if (g.isFile()) fileCount++;
                        }
                    }
                    String subRel = currentRel.isEmpty() ? sub.getName() : (currentRel + "/" + sub.getName());
                    JSObject item = new JSObject();
                    item.put("name", sub.getName());
                    item.put("path", subRel);
                    item.put("dirCount", dirCount);
                    item.put("fileCount", fileCount);
                    directories.put(item);
                }

                JSObject res = new JSObject();
                res.put("currentPath", currentRel);
                res.put("displayName", currentRel.isEmpty() ? "Stockage interne" : dir.getName());
                res.put("canCreate", dir.canWrite());
                res.put("directories", directories);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur lecture dossiers : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void createDeviceDirectory(PluginCall call) {
        String parentPath = call.getString("parentPath", "");
        String rawName = call.getString("name", "");
        if (rawName == null || rawName.trim().isEmpty()) {
            call.reject("Nom de dossier requis.");
            return;
        }
        String cleanName = rawName.trim().replaceAll("[\\\\\\\\/:*?\\\"<>|]", "_");
        if (cleanName.startsWith(".")) {
            cleanName = "_" + cleanName.substring(1);
        }
        final String finalName = cleanName;
        new Thread(() -> {
            try {
                File parent = resolveSafeStorageDir(parentPath);
                if (!parent.exists() && !parent.mkdirs()) {
                    call.reject("Impossible d'accéder au dossier parent.");
                    return;
                }
                File created = new File(parent, finalName);
                if (!created.exists() && !created.mkdirs()) {
                    call.reject("Création du dossier refusée par Android dans cet emplacement.");
                    return;
                }
                File root = Environment.getExternalStorageDirectory();
                String rootCanon = root.getCanonicalPath();
                String createdCanon = created.getCanonicalPath();
                String rel = createdCanon.equals(rootCanon)
                    ? ""
                    : createdCanon.substring(rootCanon.length() + 1).replace('\\\\', '/');
                JSObject res = new JSObject();
                res.put("name", created.getName());
                res.put("path", rel);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur création dossier : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void moveOrCopyDeviceFile(PluginCall call) {
        String sourcePath = call.getString("sourcePath");
        String sourceUri = call.getString("sourceUri");
        String targetDirPath = call.getString("targetDirPath", "");
        String fileName = call.getString("fileName", "");
        String mode = call.getString("mode", "copy");
        String dataBase64 = call.getString("dataBase64");

        if (fileName == null || fileName.trim().isEmpty()) {
            call.reject("fileName requis");
            return;
        }
        final String safeName = new File(fileName.trim()).getName();
        final boolean isMove = "move".equalsIgnoreCase(mode);

        new Thread(() -> {
            try {
                File targetDir = resolveSafeStorageDir(targetDirPath);
                if (!targetDir.exists()) {
                    targetDir.mkdirs();
                }
                File destFile = new File(targetDir, safeName);
                File srcFile = (sourcePath != null && !sourcePath.isEmpty()) ? new File(sourcePath) : null;

                boolean moved = false;
                boolean written = false;

                if (srcFile != null && srcFile.exists() && srcFile.getCanonicalPath().equals(destFile.getCanonicalPath())) {
                    JSObject same = new JSObject();
                    same.put("path", destFile.getAbsolutePath());
                    same.put("uri", Uri.fromFile(destFile).toString());
                    same.put("size", destFile.length());
                    same.put("modifiedAt", destFile.lastModified());
                    same.put("moved", true);
                    call.resolve(same);
                    return;
                }

                if (destFile.exists()) {
                    int dot = safeName.lastIndexOf('.');
                    String stem = dot > 0 ? safeName.substring(0, dot) : safeName;
                    String ext = dot > 0 ? safeName.substring(dot) : "";
                    destFile = new File(targetDir, stem + "_" + (System.currentTimeMillis() % 10000) + ext);
                }

                if (isMove && srcFile != null && srcFile.exists()) {
                    try {
                        if (srcFile.renameTo(destFile)) {
                            moved = true;
                            written = true;
                        }
                    } catch (Exception ignored) {
                    }
                }

                if (!written) {
                    byte[] payload = null;
                    if (dataBase64 != null && !dataBase64.isEmpty()) {
                        payload = Base64.decode(dataBase64, Base64.DEFAULT);
                    } else if (sourceUri != null && sourceUri.startsWith("content://")) {
                        try (InputStream is = getContext().getContentResolver().openInputStream(Uri.parse(sourceUri))) {
                            if (is != null) {
                                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                                byte[] chunk = new byte[16384];
                                int n;
                                while ((n = is.read(chunk)) != -1) {
                                    buf.write(chunk, 0, n);
                                }
                                payload = buf.toByteArray();
                            }
                        } catch (Exception ignored) {
                        }
                    } else if (srcFile != null && srcFile.exists() && srcFile.canRead()) {
                        try (InputStream is = new FileInputStream(srcFile)) {
                            ByteArrayOutputStream buf = new ByteArrayOutputStream();
                            byte[] chunk = new byte[16384];
                            int n;
                            while ((n = is.read(chunk)) != -1) {
                                buf.write(chunk, 0, n);
                            }
                            payload = buf.toByteArray();
                        }
                    }

                    if (payload == null) {
                        call.reject("Impossible de lire le fichier source.");
                        return;
                    }

                    try {
                        try (FileOutputStream fos = new FileOutputStream(destFile)) {
                            fos.write(payload);
                        }
                        written = true;
                    } catch (Exception directEx) {
                        if (Build.VERSION.SDK_INT >= 29) {
                            String relClean = targetDirPath == null ? "" : targetDirPath.replace('\\\\', '/').replaceAll("^/+|/+$", "");
                            String relMedia = relClean.isEmpty() ? (Environment.DIRECTORY_DOCUMENTS + "/Pivot") : relClean;
                            ContentResolver resolver = getContext().getContentResolver();
                            ContentValues values = new ContentValues();
                            values.put(MediaStore.MediaColumns.DISPLAY_NAME, destFile.getName());
                            values.put(MediaStore.MediaColumns.MIME_TYPE, guessMimeType(destFile.getName()));
                            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relMedia);
                            Uri inserted = resolver.insert(MediaStore.Files.getContentUri("external"), values);
                            if (inserted != null) {
                                try (OutputStream os = resolver.openOutputStream(inserted)) {
                                    if (os != null) os.write(payload);
                                }
                                if (isMove && srcFile != null && srcFile.exists()) {
                                    moved = srcFile.delete();
                                } else if (isMove && sourceUri != null && sourceUri.startsWith("content://")) {
                                    try {
                                        moved = resolver.delete(Uri.parse(sourceUri), null, null) > 0;
                                    } catch (Exception ignored) {
                                    }
                                }
                                scheduleDeviceChangeNotification();
                                JSObject res = new JSObject();
                                res.put("path", "");
                                res.put("uri", inserted.toString());
                                res.put("size", payload.length);
                                res.put("modifiedAt", System.currentTimeMillis());
                                res.put("moved", moved);
                                call.resolve(res);
                                return;
                            }
                        }
                        throw directEx;
                    }

                    if (isMove) {
                        if (srcFile != null && srcFile.exists()) {
                            moved = srcFile.delete();
                        }
                        if (!moved && sourceUri != null && sourceUri.startsWith("content://")) {
                            try {
                                moved = getContext().getContentResolver().delete(Uri.parse(sourceUri), null, null) > 0;
                            } catch (Exception ignored) {
                            }
                        }
                    }
                }

                List<String> scanPaths = new ArrayList<>();
                scanPaths.add(destFile.getAbsolutePath());
                if (srcFile != null) scanPaths.add(srcFile.getAbsolutePath());
                MediaScannerConnection.scanFile(getContext(), scanPaths.toArray(new String[0]), null, null);
                scheduleDeviceChangeNotification();

                JSObject res = new JSObject();
                res.put("path", destFile.getAbsolutePath());
                res.put("uri", Uri.fromFile(destFile).toString());
                res.put("size", destFile.length());
                res.put("modifiedAt", destFile.lastModified());
                res.put("moved", moved || !isMove);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur transfert mobile : " + ex.getMessage());
            }
        }).start();
    }

    private void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursive(child);
            }
        }
        target.delete();
    }

    @PluginMethod
    public void installOtaBundle(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String rawTag = call.getString("tag", "latest");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL du paquet OTA requise.");
            return;
        }
        final String safeTag = (rawTag == null || rawTag.trim().isEmpty())
            ? ("ota-" + System.currentTimeMillis())
            : rawTag.trim().replaceAll("[^a-zA-Z0-9._-]", "_");

        new Thread(() -> {
            try {
                String currentUrl = rawUrl.trim();
                HttpURLConnection conn = null;
                for (int hop = 0; hop < 6; hop++) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "Pivot-Android-Updater/1.0");
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) {
                            throw new Exception("Redirection OTA vide.");
                        }
                        currentUrl = new URL(url, loc).toString();
                        continue;
                    }
                    if (code < 200 || code >= 300) {
                        conn.disconnect();
                        throw new Exception("Échec du téléchargement OTA (HTTP " + code + ").");
                    }
                    break;
                }

                if (conn == null) {
                    throw new Exception("Connexion OTA impossible.");
                }

                File otaRoot = new File(getContext().getFilesDir(), "ota-bundles");
                if (!otaRoot.exists()) otaRoot.mkdirs();
                File bundleDir = new File(otaRoot, safeTag);
                if (bundleDir.exists()) {
                    deleteRecursive(bundleDir);
                }
                bundleDir.mkdirs();
                String bundleCanon = bundleDir.getCanonicalPath();

                byte[] buf = new byte[16384];
                try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(conn.getInputStream()))) {
                    ZipEntry entry;
                    while ((entry = zis.getNextEntry()) != null) {
                        if (entry.isDirectory()) {
                            zis.closeEntry();
                            continue;
                        }
                        String name = entry.getName();
                        if (name == null) {
                            zis.closeEntry();
                            continue;
                        }
                        name = name.replace('\\\\', '/').trim();
                        while (name.startsWith("./") || name.startsWith("/")) {
                            name = name.startsWith("./") ? name.substring(2) : name.substring(1);
                        }
                        if (name.isEmpty() || name.contains("..")) {
                            zis.closeEntry();
                            continue;
                        }
                        File outFile = new File(bundleDir, name);
                        String outCanon = outFile.getCanonicalPath();
                        if (!outCanon.startsWith(bundleCanon + File.separator)) {
                            zis.closeEntry();
                            continue;
                        }
                        File parent = outFile.getParentFile();
                        if (parent != null && !parent.exists()) {
                            parent.mkdirs();
                        }
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            int n;
                            while ((n = zis.read(buf)) != -1) {
                                fos.write(buf, 0, n);
                            }
                        }
                        zis.closeEntry();
                    }
                } finally {
                    conn.disconnect();
                }

                File indexHtml = new File(bundleDir, "index.html");
                if (!indexHtml.exists()) {
                    throw new Exception("Paquet OTA invalide : index.html introuvable.");
                }

                String version = "";
                String buildId = "";
                String releaseTag = "";
                File versionJson = new File(bundleDir, "version.json");
                if (versionJson.exists()) {
                    try (FileInputStream fis = new FileInputStream(versionJson)) {
                        ByteArrayOutputStream vbuf = new ByteArrayOutputStream();
                        int n;
                        while ((n = fis.read(buf)) != -1) {
                            vbuf.write(buf, 0, n);
                        }
                        JSONObject meta = new JSONObject(vbuf.toString(StandardCharsets.UTF_8.name()));
                        version = meta.optString("version", "");
                        buildId = meta.optString("buildId", "");
                        releaseTag = meta.optString("releaseTag", "");
                    } catch (Exception ignored) {
                    }
                }

                // Clean up older OTA folders to keep internal storage tidy
                File[] existingBundles = otaRoot.listFiles();
                if (existingBundles != null) {
                    for (File oldDir : existingBundles) {
                        if (!oldDir.getName().equals(safeTag)) {
                            deleteRecursive(oldDir);
                        }
                    }
                }

                final String finalBundlePath = bundleDir.getAbsolutePath();
                SharedPreferences prefs = getContext().getSharedPreferences(
                    com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME,
                    Activity.MODE_PRIVATE
                );
                prefs.edit().putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, finalBundlePath).commit();

                JSObject res = new JSObject();
                res.put("installed", true);
                res.put("bundlePath", finalBundlePath);
                res.put("version", version);
                res.put("buildId", buildId);
                res.put("releaseTag", releaseTag);
                call.resolve(res);

                mainHandler.postDelayed(() -> {
                    try {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().clearCache(true);
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        if (getBridge() != null) {
                            getBridge().setServerBasePath(finalBundlePath);
                        }
                    } catch (Exception ignored) {
                    }
                }, 150);
            } catch (Exception ex) {
                call.reject("Erreur installation OTA : " + ex.getMessage());
            }
        }).start();
    }

    // =========================================================================
    // Wi-Fi Local Share Server, mDNS/TCP LAN Discovery & Native FTP Client
    // =========================================================================

    private boolean isPrivateLanIpv4(String ip) {
        if (ip == null || ip.isEmpty()) return false;
        if (ip.startsWith("192.168.") || ip.startsWith("10.")) return true;
        if (ip.startsWith("172.")) {
            try {
                String[] parts = ip.split("\\\\.");
                if (parts.length == 4) {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                }
            } catch (Exception ignored) {}
        }
        return false;
    }

    private String formatIntIpv4(int ipInt) {
        if (ipInt == 0) return null;
        return (ipInt & 0xff) + "." + ((ipInt >> 8) & 0xff) + "." + ((ipInt >> 16) & 0xff) + "." + ((ipInt >> 24) & 0xff);
    }

    private String getDeviceLocalIpv4() {
        try {
            // 1. Inspect active network LinkProperties (most reliable on Android 10-15)
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network active = cm.getActiveNetwork();
                if (active != null) {
                    LinkProperties lp = cm.getLinkProperties(active);
                    if (lp != null) {
                        for (LinkAddress la : lp.getLinkAddresses()) {
                            InetAddress addr = la.getAddress();
                            if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                                String ip = addr.getHostAddress();
                                if (isPrivateLanIpv4(ip)) return ip;
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }

        try {
            // 2. Fallback to WifiManager connection info IPv4
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                WifiInfo wifiInfo = wm.getConnectionInfo();
                if (wifiInfo != null) {
                    String ip = formatIntIpv4(wifiInfo.getIpAddress());
                    if (isPrivateLanIpv4(ip)) return ip;
                }
            }
        } catch (Exception ignored) {
        }

        try {
            // 3. Fallback to NetworkInterface enumeration (supports Wi-Fi, Hotspot swlan0/ap0, Ethernet)
            String fallback = null;
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                String ifaceName = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress() || addr.isLinkLocalAddress()) {
                        continue;
                    }
                    String ip = addr.getHostAddress();
                    if (ip == null) continue;
                    if (ifaceName.startsWith("wlan") || ifaceName.startsWith("swlan")
                        || ifaceName.startsWith("eth") || ifaceName.startsWith("ap")) {
                        if (isPrivateLanIpv4(ip)) {
                            return ip;
                        }
                    }
                    if (fallback == null && isPrivateLanIpv4(ip)) {
                        fallback = ip;
                    }
                }
            }
            return fallback;
        } catch (Exception ignored) {
            return null;
        }
    }

    private String getDeviceDisplayLabel() {
        String model = Build.MODEL != null ? Build.MODEL.trim() : "Android";
        String brand = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
        if (!brand.isEmpty() && !model.toLowerCase(Locale.ROOT).startsWith(brand.toLowerCase(Locale.ROOT))) {
            return "Pivot (" + brand + " " + model + ")";
        }
        return "Pivot (" + model + ")";
    }

    private void refreshSharedFileIndex() {
        JSArray files = new JSArray();
        Set<String> seenKeys = new HashSet<>();
        queryMediaStore(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenKeys, 600);
        queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenKeys, files.length() + 300);
        queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenKeys, files.length() + 300);
        if (Build.VERSION.SDK_INT >= 29) {
            queryMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenKeys, files.length() + 400);
        }
        queryMediaStore(MediaStore.Files.getContentUri("external"), null, files, seenKeys, files.length() + 500);
        try {
            ContentResolver resolver = getContext().getContentResolver();
            List<UriPermission> persisted = resolver.getPersistedUriPermissions();
            int safMax = files.length() + 400;
            for (UriPermission perm : persisted) {
                if (files.length() >= safMax) break;
                if (!perm.isReadPermission()) continue;
                Uri treeUri = perm.getUri();
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                walkSafTree(resolver, treeUri, rootDocId, extractFolderNameFromTreeId(rootDocId), files, seenKeys, 0, safMax);
            }
        } catch (Exception ignored) {
        }
        File root = Environment.getExternalStorageDirectory();
        if (root != null && root.exists()) {
            int dirMax = files.length() + 400;
            String[] dirs = new String[] { "Documents", "Download", "DCIM", "Pictures", "Movies", "Music" };
            for (String sub : dirs) {
                walkDirectory(new File(root, sub), files, seenKeys, 1, dirMax);
            }
        }
        sharedFileIndex.clear();
        for (int i = 0; i < files.length(); i++) {
            try {
                JSObject obj = new JSObject(files.getJSONObject(i).toString());
                String id = obj.getString("id");
                if (id != null && !id.isEmpty()) {
                    sharedFileIndex.put(id, obj);
                }
            } catch (Exception ignored) {
            }
        }
    }

    private void writeHttpResponse(OutputStream out, int status, String statusText, String contentType, byte[] body) throws Exception {
        String headers = "HTTP/1.1 " + status + " " + statusText + "\\r\\n"
            + "Content-Type: " + contentType + "\\r\\n"
            + "Content-Length: " + body.length + "\\r\\n"
            + "Access-Control-Allow-Origin: *\\r\\n"
            + "Access-Control-Allow-Methods: GET, POST, PUT, OPTIONS\\r\\n"
            + "Access-Control-Allow-Headers: Content-Type, X-File-Name\\r\\n"
            + "Server: Pivot-WiFi-Share/1.0\\r\\n"
            + "X-Pivot-Device: " + getDeviceDisplayLabel() + "\\r\\n"
            + "Connection: close\\r\\n\\r\\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private void handleWifiShareClient(Socket client) {
        try {
            client.setSoTimeout(15000);
            BufferedInputStream bis = new BufferedInputStream(client.getInputStream());
            OutputStream out = client.getOutputStream();

            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int b;
            int prev3 = 0, prev2 = 0, prev1 = 0;
            while ((b = bis.read()) != -1) {
                headerBuf.write(b);
                if (prev3 == '\\r' && prev2 == '\\n' && prev1 == '\\r' && b == '\\n') {
                    break;
                }
                prev3 = prev2;
                prev2 = prev1;
                prev1 = b;
                if (headerBuf.size() > 32768) break;
            }

            String headerStr = headerBuf.toString(StandardCharsets.UTF_8.name());
            String[] lines = headerStr.split("\\r?\\n");
            if (lines.length == 0) {
                client.close();
                return;
            }
            String[] reqLine = lines[0].split(" ");
            String method = reqLine.length > 0 ? reqLine[0].toUpperCase(Locale.ROOT) : "GET";
            String rawTarget = reqLine.length > 1 ? reqLine[1] : "/";

            if (method.equals("OPTIONS")) {
                writeHttpResponse(out, 204, "No Content", "text/plain", new byte[0]);
                client.close();
                return;
            }

            long contentLength = 0;
            String acceptHeader = "";
            String xFileName = null;
            for (int i = 1; i < lines.length; i++) {
                int idx = lines[i].indexOf(':');
                if (idx <= 0) continue;
                String k = lines[i].substring(0, idx).trim().toLowerCase(Locale.ROOT);
                String v = lines[i].substring(idx + 1).trim();
                if (k.equals("content-length")) {
                    try { contentLength = Long.parseLong(v); } catch (Exception ignored) {}
                } else if (k.equals("accept")) {
                    acceptHeader = v.toLowerCase(Locale.ROOT);
                } else if (k.equals("x-file-name")) {
                    xFileName = URLDecoder.decode(v, "UTF-8");
                }
            }

            String reqPath = rawTarget;
            String queryStr = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                reqPath = rawTarget.substring(0, qIdx);
                queryStr = rawTarget.substring(qIdx + 1);
            }

            if (method.equals("POST") || method.equals("PUT")) {
                if (contentLength > 60L * 1024L * 1024L) {
                    writeHttpResponse(out, 413, "Payload Too Large", "text/plain", "Max 60 MB".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                String fileName = xFileName;
                if ((fileName == null || fileName.isEmpty()) && !queryStr.isEmpty()) {
                    for (String param : queryStr.split("&")) {
                        if (param.startsWith("name=")) {
                            fileName = URLDecoder.decode(param.substring(5), "UTF-8");
                        }
                    }
                }
                if ((fileName == null || fileName.isEmpty()) && reqPath.length() > 1 && !reqPath.equals("/upload")) {
                    fileName = URLDecoder.decode(reqPath.substring(reqPath.lastIndexOf('/') + 1), "UTF-8");
                }
                if (fileName == null || fileName.isEmpty()) {
                    fileName = "transfert-" + System.currentTimeMillis() + ".bin";
                }
                fileName = new File(fileName).getName();

                ByteArrayOutputStream bodyBuf = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                long remaining = contentLength;
                while (remaining > 0) {
                    int toRead = (int) Math.min(chunk.length, remaining);
                    int n = bis.read(chunk, 0, toRead);
                    if (n == -1) break;
                    bodyBuf.write(chunk, 0, n);
                    remaining -= n;
                }
                byte[] receivedBytes = bodyBuf.toByteArray();
                saveReceivedWifiBytes(fileName, receivedBytes);
                scheduleDeviceChangeNotification();
                JSObject ok = new JSObject();
                ok.put("saved", true);
                ok.put("name", fileName);
                ok.put("size", receivedBytes.length);
                writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", ok.toString().getBytes(StandardCharsets.UTF_8));
                client.close();
                return;
            }

            if (sharedFileIndex.isEmpty()) {
                refreshSharedFileIndex();
            }

            if (reqPath.startsWith("/file/")) {
                String encodedId = reqPath.substring(6);
                String id = URLDecoder.decode(encodedId, "UTF-8");
                JSObject meta = sharedFileIndex.get(id);
                if (meta == null) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                String path = meta.optString("path", "");
                String uriStr = meta.optString("uri", "");
                String mime = meta.optString("mimeType", "application/octet-stream");
                InputStream fis = null;
                if (uriStr != null && uriStr.startsWith("content://")) {
                    try { fis = getContext().getContentResolver().openInputStream(Uri.parse(uriStr)); } catch (Exception ignored) {}
                }
                if (fis == null && path != null && !path.isEmpty()) {
                    File f = new File(path);
                    if (f.exists() && f.canRead()) fis = new FileInputStream(f);
                }
                if (fis == null) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Unreadable".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                ByteArrayOutputStream fbuf = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                int n;
                long total = 0;
                while ((n = fis.read(chunk)) != -1) {
                    total += n;
                    if (total > 50L * 1024L * 1024L) break;
                    fbuf.write(chunk, 0, n);
                }
                fis.close();
                writeHttpResponse(out, 200, "OK", mime, fbuf.toByteArray());
                client.close();
                return;
            }

            String ip = getDeviceLocalIpv4();
            String baseUrl = "http://" + (ip != null ? ip : "127.0.0.1") + ":" + wifiSharePort;
            boolean wantsJson = acceptHeader.contains("application/json") || queryStr.contains("format=json") || reqPath.startsWith("/folder/");

            if (reqPath.equals("/") || reqPath.equals("/index.html")) {
                if (wantsJson) {
                    JSArray dirs = new JSArray();
                    String[][] cats = new String[][] {
                        { "Photos", "Photos" },
                        { "Videos", "Videos" },
                        { "Audio", "Audio" },
                        { "Documents", "Documents" }
                    };
                    for (String[] c : cats) {
                        JSObject item = new JSObject();
                        item.put("name", c[0]);
                        item.put("url", baseUrl + "/folder/" + c[1] + "/");
                        item.put("isDirectory", true);
                        dirs.put(item);
                    }
                    writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", dirs.toString().getBytes(StandardCharsets.UTF_8));
                } else {
                    StringBuilder html = new StringBuilder();
                    html.append("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>")
                        .append(getDeviceDisplayLabel())
                        .append("</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#0f172a}a{color:#0284c7;text-decoration:none}li{padding:10px 0;border-bottom:1px solid #e2e8f0}</style></head><body>");
                    html.append("<h2>").append(getDeviceDisplayLabel()).append("</h2>");
                    html.append("<ul>");
                    html.append("<li><a href='/folder/Photos/'>Photos/</a></li>");
                    html.append("<li><a href='/folder/Videos/'>Videos/</a></li>");
                    html.append("<li><a href='/folder/Audio/'>Audio/</a></li>");
                    html.append("<li><a href='/folder/Documents/'>Documents/</a></li>");
                    html.append("</ul></body></html>");
                    writeHttpResponse(out, 200, "OK", "text/html; charset=utf-8", html.toString().getBytes(StandardCharsets.UTF_8));
                }
                client.close();
                return;
            }

            if (reqPath.startsWith("/folder/")) {
                refreshSharedFileIndex();
                String cat = reqPath.substring(8).replaceAll("/+$", "").toLowerCase(Locale.ROOT);
                JSArray outList = new JSArray();
                StringBuilder html = new StringBuilder("<!doctype html><html><head><meta charset='utf-8'><title>Pivot</title></head><body><ul>");
                for (JSObject item : sharedFileIndex.values()) {
                    String kind = item.optString("kind", "");
                    boolean match =
                        (cat.equals("photos") && kind.equals("image")) ||
                        (cat.equals("videos") && kind.equals("video")) ||
                        (cat.equals("audio") && kind.equals("audio")) ||
                        (cat.equals("documents") && (kind.equals("pdf") || kind.equals("word") || kind.equals("document") || kind.equals("archive")));
                    if (!match) continue;
                    String id = item.optString("id", "");
                    String name = item.optString("name", "fichier");
                    long size = item.optLong("size", 0L);
                    String fileUrl = baseUrl + "/file/" + URLEncoder.encode(id, "UTF-8");
                    JSObject row = new JSObject();
                    row.put("name", name);
                    row.put("url", fileUrl);
                    row.put("isDirectory", false);
                    row.put("size", size);
                    outList.put(row);
                    html.append("<li><a href='").append(fileUrl).append("'>").append(name).append("</a></li>");
                }
                html.append("</ul></body></html>");
                if (acceptHeader.contains("application/json") || queryStr.contains("format=json") || !acceptHeader.contains("text/html")) {
                    writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", outList.toString().getBytes(StandardCharsets.UTF_8));
                } else {
                    writeHttpResponse(out, 200, "OK", "text/html; charset=utf-8", html.toString().getBytes(StandardCharsets.UTF_8));
                }
                client.close();
                return;
            }

            writeHttpResponse(out, 404, "Not Found", "text/plain", "Not Found".getBytes(StandardCharsets.UTF_8));
            client.close();
        } catch (Exception ignored) {
            try { client.close(); } catch (Exception ignored2) {}
        }
    }

    private void saveReceivedWifiBytes(String fileName, byte[] bytes) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, guessMimeType(fileName));
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Pivot");
            Uri inserted = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (inserted != null) {
                try (OutputStream os = resolver.openOutputStream(inserted)) {
                    if (os != null) os.write(bytes);
                }
                return;
            }
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Pivot");
        if (!dir.exists()) dir.mkdirs();
        File target = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(target)) {
            fos.write(bytes);
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { target.getAbsolutePath() }, null, null);
    }

    private void unregisterNsdService() {
        if (nsdRegListener != null) {
            try {
                NsdManager nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
                if (nsd != null) nsd.unregisterService(nsdRegListener);
            } catch (Exception ignored) {
            }
            nsdRegListener = null;
        }
    }

    private void stopWifiShareInternal() {
        wifiShareRunning = false;
        unregisterNsdService();
        if (wifiShareSocket != null) {
            try { wifiShareSocket.close(); } catch (Exception ignored) {}
            wifiShareSocket = null;
        }
        if (wifiShareExecutor != null) {
            wifiShareExecutor.shutdownNow();
            wifiShareExecutor = null;
        }
    }

    private JSObject buildWifiShareStatusObject() {
        JSObject ret = new JSObject();
        String ip = getDeviceLocalIpv4();
        ret.put("running", wifiShareRunning);
        ret.put("ip", ip);
        ret.put("port", wifiSharePort);
        ret.put("url", (wifiShareRunning && ip != null) ? ("http://" + ip + ":" + wifiSharePort) : null);
        ret.put("deviceName", getDeviceDisplayLabel());
        ret.put("sharedCount", sharedFileIndex.size());
        return ret;
    }

    @PluginMethod
    public void getWifiShareStatus(PluginCall call) {
        call.resolve(buildWifiShareStatusObject());
    }

    @PluginMethod
    public void stopWifiShareServer(PluginCall call) {
        stopWifiShareInternal();
        call.resolve(buildWifiShareStatusObject());
    }

    @PluginMethod
    public void startWifiShareServer(PluginCall call) {
        int requestedPort = call.getInt("port", 8765);
        new Thread(() -> {
            if (!wifiShareRunning || wifiShareSocket == null || wifiShareSocket.isClosed()) {
                ServerSocket bound = null;
                int chosenPort = requestedPort;
                Exception lastEx = null;
                for (int p = requestedPort; p <= requestedPort + 8; p++) {
                    try {
                        ServerSocket ss = new ServerSocket();
                        ss.setReuseAddress(true);
                        ss.bind(new InetSocketAddress(p));
                        bound = ss;
                        chosenPort = p;
                        break;
                    } catch (Exception ex) {
                        lastEx = ex;
                    }
                }
                if (bound == null) {
                    call.reject("Impossible de démarrer le serveur de partage Wi-Fi"
                        + (lastEx != null && lastEx.getMessage() != null ? " : " + lastEx.getMessage() : "."));
                    return;
                }
                wifiShareSocket = bound;
                wifiSharePort = chosenPort;
                wifiShareRunning = true;
                if (wifiShareExecutor == null || wifiShareExecutor.isShutdown()) {
                    wifiShareExecutor = Executors.newFixedThreadPool(6);
                }

                final ServerSocket activeSocket = bound;
                new Thread(() -> {
                    while (wifiShareRunning && !activeSocket.isClosed()) {
                        try {
                            Socket client = activeSocket.accept();
                            ExecutorService ex = wifiShareExecutor;
                            if (ex != null && !ex.isShutdown()) {
                                ex.submit(() -> handleWifiShareClient(client));
                            } else {
                                client.close();
                            }
                        } catch (Exception ignored) {
                            break;
                        }
                    }
                }).start();

                new Thread(() -> {
                    refreshSharedFileIndex();
                    try {
                        NsdManager nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
                        if (nsd != null) {
                            unregisterNsdService();
                            NsdServiceInfo info = new NsdServiceInfo();
                            info.setServiceName(getDeviceDisplayLabel());
                            info.setServiceType("_pivot._tcp.");
                            info.setPort(wifiSharePort);
                            nsdRegListener = new NsdManager.RegistrationListener() {
                                @Override public void onServiceRegistered(NsdServiceInfo s) {}
                                @Override public void onRegistrationFailed(NsdServiceInfo s, int err) {}
                                @Override public void onServiceUnregistered(NsdServiceInfo s) {}
                                @Override public void onUnregistrationFailed(NsdServiceInfo s, int err) {}
                            };
                            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, nsdRegListener);
                        }
                    } catch (Exception ignored) {
                    }
                }).start();
            } else if (sharedFileIndex.isEmpty()) {
                new Thread(this::refreshSharedFileIndex).start();
            }
            call.resolve(buildWifiShareStatusObject());
        }).start();
    }

    private String mapPortToProtocol(int port) {
        if (port == 445) return "SMB";
        if (port == 21) return "FTP";
        if (port == 5005 || port == 5006) return "WebDAV";
        return "Wi-Fi (LAN)";
    }

    private String mapPortToLabel(String host, int port) {
        if (port == 8765) return "Appareil Pivot · " + host;
        if (port == 445) return "PC / Mac / NAS (SMB) · " + host;
        if (port == 21) return "Serveur FTP · " + host;
        if (port == 5005 || port == 5006) return "Partage WebDAV · " + host;
        return "Appareil Wi-Fi · " + host;
    }

    private String[] probeHttpServerInfo(String host, int port) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, port), 350);
            s.setSoTimeout(450);
            OutputStream os = s.getOutputStream();
            String req = "GET / HTTP/1.1\\r\\nHost: " + host + ":" + port + "\\r\\nAccept: application/json\\r\\nConnection: close\\r\\n\\r\\n";
            os.write(req.getBytes(StandardCharsets.UTF_8));
            os.flush();
            BufferedReader br = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String line;
            String pivotLabel = null;
            String serverLabel = null;
            boolean hasDav = false;
            int count = 0;
            while ((line = br.readLine()) != null && count < 22) {
                count++;
                if (line.isEmpty()) break;
                int idx = line.indexOf(':');
                if (idx <= 0) continue;
                String k = line.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                String v = line.substring(idx + 1).trim();
                if (k.equals("x-pivot-device") && !v.isEmpty()) {
                    pivotLabel = v;
                } else if (k.equals("dav") && !v.isEmpty()) {
                    hasDav = true;
                } else if (k.equals("server") && !v.isEmpty()) {
                    serverLabel = v.split("/")[0].trim();
                }
            }
            if (pivotLabel != null) return new String[] { pivotLabel, "pivot" };
            if (hasDav) return new String[] { "Partage WebDAV · " + host, "webdav" };
            if (serverLabel != null && !serverLabel.isEmpty()) return new String[] { host + " (" + serverLabel + ")", "other" };
        } catch (Exception ignored) {
        }
        return null;
    }

    private List<String> readArpNeighborIps(String ownIp) {
        List<String> ips = new ArrayList<>();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/net/arp"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String[] cols = line.trim().split("\\\\s+");
                if (cols.length >= 4) {
                    String ip = cols[0].trim();
                    String flags = cols[2].trim();
                    if (!ip.equals(ownIp) && isPrivateLanIpv4(ip) && !flags.equals("0x0")) {
                        ips.add(ip);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return ips;
    }

    private void emitLanHostFound(JSObject obj) {
        try {
            notifyListeners("lanHostFound", obj);
        } catch (Exception ignored) {
        }
    }

    private void emitLanScanProgress(int scanned, int total, String localIp, String subnet) {
        try {
            JSObject prog = new JSObject();
            prog.put("scanned", scanned);
            prog.put("total", total);
            prog.put("localIp", localIp);
            prog.put("subnet", subnet);
            prog.put("mixedContentRestricted", false);
            notifyListeners("lanScanProgress", prog);
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void discoverLanDevices(PluginCall call) {
        new Thread(() -> {
            String localIp = getDeviceLocalIpv4();
            String gatewayIp = null;
            try {
                WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    DhcpInfo dhcp = wm.getDhcpInfo();
                    if (dhcp != null && dhcp.gateway != 0) {
                        gatewayIp = formatIntIpv4(dhcp.gateway);
                    }
                }
            } catch (Exception ignored) {
            }

            String subnetSource = isPrivateLanIpv4(localIp) ? localIp : (isPrivateLanIpv4(gatewayIp) ? gatewayIp : null);
            String subnet = null;
            if (subnetSource != null) {
                String[] parts = subnetSource.split("\\\\.");
                if (parts.length == 4) {
                    subnet = parts[0] + "." + parts[1] + "." + parts[2];
                }
            }

            Map<String, JSObject> foundMap = new ConcurrentHashMap<>();
            WifiManager.MulticastLock multicastLock = null;
            NsdManager nsd = null;
            List<NsdManager.DiscoveryListener> activeListeners = new ArrayList<>();

            try {
                WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    multicastLock = wm.createMulticastLock("PivotNsdLock");
                    multicastLock.setReferenceCounted(false);
                    multicastLock.acquire();
                }
                nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
                if (nsd != null) {
                    final NsdManager nsdRef = nsd;
                    final String ownIpRef = localIp;
                    // Only discover file sharing and Pivot services (skip noisy printers/TVs/HTTP/SSH)
                    String[] serviceTypes = new String[] {
                        "_pivot._tcp.",
                        "_smb._tcp.",
                        "_ftp._tcp.",
                        "_webdav._tcp.",
                        "_webdavs._tcp."
                    };
                    for (final String sType : serviceTypes) {
                        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
                            @Override public void onDiscoveryStarted(String regType) {}
                            @Override public void onDiscoveryStopped(String serviceType) {}
                            @Override public void onStartDiscoveryFailed(String serviceType, int errorCode) {}
                            @Override public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
                            @Override public void onServiceLost(NsdServiceInfo service) {}
                            @Override
                            public void onServiceFound(NsdServiceInfo service) {
                                try {
                                    nsdRef.resolveService(service, new NsdManager.ResolveListener() {
                                        @Override public void onResolveFailed(NsdServiceInfo s, int err) {}
                                        @Override
                                        public void onServiceResolved(NsdServiceInfo resolved) {
                                            InetAddress hostAddr = resolved.getHost();
                                            if (hostAddr == null) return;
                                            String host = hostAddr.getHostAddress();
                                            int port = resolved.getPort();
                                            if (host == null || port <= 0) return;
                                            if (wifiShareRunning && host.equals(ownIpRef) && port == wifiSharePort) return;
                                            String proto = "Wi-Fi (LAN)";
                                            if (sType.contains("_smb")) proto = "SMB";
                                            else if (sType.contains("_ftp")) proto = "FTP";
                                            else if (sType.contains("_webdav") || port == 5005 || port == 5006) proto = "WebDAV";
                                            String key = host + ":" + port;
                                            JSObject obj = new JSObject();
                                            obj.put("id", key);
                                            obj.put("host", host);
                                            obj.put("port", port);
                                            obj.put("name", resolved.getServiceName() != null ? resolved.getServiceName() : mapPortToLabel(host, port));
                                            obj.put("protocol", proto);
                                            obj.put("latencyMs", 8);
                                            obj.put("corsReadable", port != 445);
                                            obj.put("serviceType", sType);
                                            foundMap.put(key, obj);
                                            emitLanHostFound(obj);
                                        }
                                    });
                                } catch (Exception ignored) {
                                }
                            }
                        };
                        try {
                            nsd.discoverServices(sType, NsdManager.PROTOCOL_DNS_SD, listener);
                            activeListeners.add(listener);
                        } catch (Exception ignored) {
                        }
                    }
                }
            } catch (Exception ignored) {
            }

            List<String> targetIps = new ArrayList<>();
            Set<String> seenIps = new HashSet<>();
            for (String arpIp : readArpNeighborIps(localIp)) {
                if (seenIps.add(arpIp)) targetIps.add(arpIp);
            }
            if (isPrivateLanIpv4(gatewayIp) && !gatewayIp.equals(localIp) && seenIps.add(gatewayIp)) {
                targetIps.add(gatewayIp);
            }
            if (subnet != null) {
                for (int octet = 1; octet <= 254; octet++) {
                    String ip = subnet + "." + octet;
                    if (ip.equals(localIp)) continue;
                    if (seenIps.add(ip)) targetIps.add(ip);
                }
            }

            final int totalHosts = Math.max(1, targetIps.size());
            emitLanScanProgress(0, totalHosts, localIp, subnet);

            if (!targetIps.isEmpty()) {
                // Only scan file sharing & Pivot ports (skip 80, 443, 22, 5000, 8000, 8888 router/TV noise)
                final int[] filePorts = new int[] { 8765, 445, 5005, 5006, 21 };
                ExecutorService pool = Executors.newFixedThreadPool(96);
                CountDownLatch latch = new CountDownLatch(targetIps.size());
                AtomicInteger completed = new AtomicInteger(0);
                final String finalIp = localIp;
                final String finalSubnet = subnet;

                for (final String host : targetIps) {
                    pool.submit(() -> {
                        try {
                            for (int port : filePorts) {
                                long t0 = System.currentTimeMillis();
                                try (Socket s = new Socket()) {
                                    s.connect(new InetSocketAddress(host, port), 160);
                                    int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                    String key = host + ":" + port;
                                    if (!foundMap.containsKey(key)) {
                                        String label = mapPortToLabel(host, port);
                                        if (port == 8765) {
                                            String[] probed = probeHttpServerInfo(host, port);
                                            if (probed != null) label = probed[0];
                                        }
                                        JSObject obj = new JSObject();
                                        obj.put("id", key);
                                        obj.put("host", host);
                                        obj.put("port", port);
                                        obj.put("name", label);
                                        obj.put("protocol", mapPortToProtocol(port));
                                        obj.put("latencyMs", latency);
                                        obj.put("corsReadable", port != 445);
                                        foundMap.put(key, obj);
                                        emitLanHostFound(obj);
                                    }
                                } catch (Exception ignored) {
                                }
                            }
                            // Only accept 8080 if it explicitly identifies as Pivot or WebDAV
                            try (Socket s = new Socket()) {
                                long t0 = System.currentTimeMillis();
                                s.connect(new InetSocketAddress(host, 8080), 150);
                                int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                String[] probed = probeHttpServerInfo(host, 8080);
                                if (probed != null && ("pivot".equals(probed[1]) || "webdav".equals(probed[1]))) {
                                    String key = host + ":8080";
                                    if (!foundMap.containsKey(key)) {
                                        JSObject obj = new JSObject();
                                        obj.put("id", key);
                                        obj.put("host", host);
                                        obj.put("port", 8080);
                                        obj.put("name", probed[0]);
                                        obj.put("protocol", "webdav".equals(probed[1]) ? "WebDAV" : "Wi-Fi (LAN)");
                                        obj.put("latencyMs", latency);
                                        obj.put("corsReadable", true);
                                        foundMap.put(key, obj);
                                        emitLanHostFound(obj);
                                    }
                                }
                            } catch (Exception ignored) {
                            }
                        } finally {
                            int done = completed.incrementAndGet();
                            if (done % 12 == 0 || done == totalHosts) {
                                emitLanScanProgress(done, totalHosts, finalIp, finalSubnet);
                            }
                            latch.countDown();
                        }
                    });
                }

                try {
                    latch.await(11, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                }
                pool.shutdownNow();
            } else {
                try { Thread.sleep(1600); } catch (InterruptedException ignored) {}
            }

            if (nsd != null) {
                for (NsdManager.DiscoveryListener l : activeListeners) {
                    try { nsd.stopServiceDiscovery(l); } catch (Exception ignored) {}
                }
            }
            if (multicastLock != null && multicastLock.isHeld()) {
                try { multicastLock.release(); } catch (Exception ignored) {}
            }

            emitLanScanProgress(totalHosts, totalHosts, localIp, subnet);

            JSArray devices = new JSArray();
            for (JSObject item : foundMap.values()) {
                devices.put(item);
            }
            JSObject res = new JSObject();
            res.put("localIp", localIp);
            res.put("subnet", subnet);
            res.put("devices", devices);
            call.resolve(res);
        }).start();
    }

    private String readFtpResponse(BufferedReader reader) throws Exception {
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            sb.append(line).append("\\n");
            if (line.length() >= 4 && Character.isDigit(line.charAt(0)) && Character.isDigit(line.charAt(1))
                && Character.isDigit(line.charAt(2)) && line.charAt(3) == ' ') {
                break;
            }
        }
        return sb.toString();
    }

    private InetSocketAddress openFtpPassiveSocket(BufferedReader reader, OutputStream ctrlOut) throws Exception {
        ctrlOut.write("PASV\\r\\n".getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        String resp = readFtpResponse(reader);
        Matcher m = Pattern.compile("(\\\\d+),(\\\\d+),(\\\\d+),(\\\\d+),(\\\\d+),(\\\\d+)").matcher(resp);
        if (!m.find()) {
            throw new Exception("Mode FTP PASV refusé : " + resp);
        }
        String ip = m.group(1) + "." + m.group(2) + "." + m.group(3) + "." + m.group(4);
        int port = (Integer.parseInt(m.group(5)) << 8) + Integer.parseInt(m.group(6));
        return new InetSocketAddress(ip, port);
    }

    private Socket connectAndLoginFtp(String host, int port, String user, String pass, BufferedReader[] outReader, OutputStream[] outCtrl) throws Exception {
        Socket ctrl = new Socket();
        ctrl.connect(new InetSocketAddress(host, port), 5000);
        ctrl.setSoTimeout(10000);
        BufferedReader reader = new BufferedReader(new InputStreamReader(ctrl.getInputStream(), StandardCharsets.UTF_8));
        OutputStream ctrlOut = ctrl.getOutputStream();
        readFtpResponse(reader);
        String u = (user == null || user.isEmpty() || user.equals("invité")) ? "anonymous" : user;
        String p = (pass == null || pass.isEmpty()) ? "pivot@local" : pass;
        ctrlOut.write(("USER " + u + "\\r\\n").getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        String uResp = readFtpResponse(reader);
        if (uResp.startsWith("331")) {
            ctrlOut.write(("PASS " + p + "\\r\\n").getBytes(StandardCharsets.UTF_8));
            ctrlOut.flush();
            String pResp = readFtpResponse(reader);
            if (!pResp.startsWith("230") && !pResp.startsWith("200")) {
                ctrl.close();
                throw new Exception("Authentification FTP refusée : " + pResp);
            }
        }
        ctrlOut.write("TYPE I\\r\\n".getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        readFtpResponse(reader);
        outReader[0] = reader;
        outCtrl[0] = ctrlOut;
        return ctrl;
    }

    @PluginMethod
    public void browseFtp(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        String path = call.getString("path", "/");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, rArr, oArr);
                BufferedReader reader = rArr[0];
                OutputStream ctrlOut = oArr[0];
                if (path != null && !path.isEmpty() && !path.equals("/")) {
                    ctrlOut.write(("CWD " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    ctrlOut.flush();
                    readFtpResponse(reader);
                }
                InetSocketAddress dataAddr = openFtpPassiveSocket(reader, ctrlOut);
                try (Socket dataSock = new Socket()) {
                    dataSock.connect(dataAddr, 5000);
                    ctrlOut.write("LIST\\r\\n".getBytes(StandardCharsets.UTF_8));
                    ctrlOut.flush();
                    readFtpResponse(reader);
                    BufferedReader dataReader = new BufferedReader(new InputStreamReader(dataSock.getInputStream(), StandardCharsets.UTF_8));
                    JSArray items = new JSArray();
                    String line;
                    String basePrefix = (path == null || path.equals("/")) ? "" : path.replaceAll("/+$", "");
                    while ((line = dataReader.readLine()) != null) {
                        String trimmed = line.trim();
                        if (trimmed.isEmpty()) continue;
                        String[] tokens = trimmed.split("\\\\s+", 9);
                        if (tokens.length < 9) continue;
                        String name = tokens[8];
                        if (name.equals(".") || name.equals("..")) continue;
                        boolean isDir = trimmed.startsWith("d");
                        long size = 0;
                        try { size = Long.parseLong(tokens[4]); } catch (Exception ignored) {}
                        JSObject item = new JSObject();
                        item.put("name", name);
                        item.put("path", basePrefix + "/" + name);
                        item.put("isDirectory", isDir);
                        item.put("size", size);
                        items.put(item);
                    }
                    readFtpResponse(reader);
                    JSObject res = new JSObject();
                    res.put("items", items);
                    call.resolve(res);
                }
            } catch (Exception ex) {
                call.reject("Erreur FTP : " + ex.getMessage());
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void downloadFtpFile(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        String path = call.getString("path", "");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, rArr, oArr);
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                try (Socket dataSock = new Socket()) {
                    dataSock.connect(dataAddr, 5000);
                    oArr[0].write(("RETR " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String resp = readFtpResponse(rArr[0]);
                    if (resp.startsWith("5")) {
                        call.reject("Téléchargement FTP refusé : " + resp);
                        return;
                    }
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    InputStream dis = dataSock.getInputStream();
                    byte[] chunk = new byte[16384];
                    int n;
                    while ((n = dis.read(chunk)) != -1) {
                        buf.write(chunk, 0, n);
                    }
                    byte[] data = buf.toByteArray();
                    JSObject res = new JSObject();
                    res.put("dataBase64", Base64.encodeToString(data, Base64.NO_WRAP));
                    res.put("size", data.length);
                    call.resolve(res);
                }
            } catch (Exception ex) {
                call.reject("Erreur téléchargement FTP : " + ex.getMessage());
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void uploadFtpFile(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        String path = call.getString("path", "");
        String dataBase64 = call.getString("dataBase64", "");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, rArr, oArr);
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                try (Socket dataSock = new Socket()) {
                    dataSock.connect(dataAddr, 5000);
                    oArr[0].write(("STOR " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String resp = readFtpResponse(rArr[0]);
                    if (resp.startsWith("5")) {
                        call.reject("Envoi FTP refusé : " + resp);
                        return;
                    }
                    OutputStream dos = dataSock.getOutputStream();
                    dos.write(bytes);
                    dos.flush();
                }
                readFtpResponse(rArr[0]);
                JSObject res = new JSObject();
                res.put("uploaded", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur envoi FTP : " + ex.getMessage());
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    // =========================================================================
    // Native HTTP/1.1 WebDAV Socket Client (supports PROPFIND, MKCOL, PUT, etc.)
    // =========================================================================

    private String readAsciiLine(BufferedInputStream in) throws Exception {
        ByteArrayOutputStream lineBuf = new ByteArrayOutputStream();
        int prev = -1;
        int cur;
        while ((cur = in.read()) != -1) {
            if (cur == '\\n') {
                byte[] arr = lineBuf.toByteArray();
                int len = arr.length;
                if (len > 0 && arr[len - 1] == '\\r') {
                    len--;
                }
                return new String(arr, 0, len, StandardCharsets.US_ASCII);
            }
            lineBuf.write(cur);
            prev = cur;
        }
        if (lineBuf.size() == 0 && prev == -1) return null;
        byte[] arr = lineBuf.toByteArray();
        int len = arr.length;
        if (len > 0 && arr[len - 1] == '\\r') len--;
        return new String(arr, 0, len, StandardCharsets.US_ASCII);
    }

    private byte[] readExactOrEof(BufferedInputStream in, long maxBytes) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        long remaining = maxBytes;
        while (remaining != 0) {
            int toRead = (remaining < 0 || remaining > buf.length) ? buf.length : (int) remaining;
            int n = in.read(buf, 0, toRead);
            if (n == -1) break;
            out.write(buf, 0, n);
            if (remaining > 0) remaining -= n;
        }
        return out.toByteArray();
    }

    private byte[] readChunkedBody(BufferedInputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        while (true) {
            String sizeLine = readAsciiLine(in);
            if (sizeLine == null) break;
            String trimmed = sizeLine.trim();
            int semi = trimmed.indexOf(';');
            if (semi >= 0) trimmed = trimmed.substring(0, semi).trim();
            if (trimmed.isEmpty()) continue;
            int chunkSize = Integer.parseInt(trimmed, 16);
            if (chunkSize == 0) {
                while (true) {
                    String trailer = readAsciiLine(in);
                    if (trailer == null || trailer.isEmpty()) break;
                }
                break;
            }
            byte[] chunkData = new byte[chunkSize];
            int offset = 0;
            while (offset < chunkSize) {
                int n = in.read(chunkData, offset, chunkSize - offset);
                if (n == -1) break;
                offset += n;
            }
            out.write(chunkData, 0, offset);
            readAsciiLine(in); // consume trailing CRLF after chunk
        }
        return out.toByteArray();
    }

    @PluginMethod
    public void webdavRequest(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String method = call.getString("method", "GET").trim().toUpperCase(Locale.ROOT);
        JSObject headersObj = call.getObject("headers");
        String bodyText = call.getString("bodyText", "");
        String bodyBase64 = call.getString("bodyBase64", "");

        Set<String> allowedMethods = new HashSet<>();
        allowedMethods.add("PROPFIND");
        allowedMethods.add("GET");
        allowedMethods.add("PUT");
        allowedMethods.add("DELETE");
        allowedMethods.add("MKCOL");
        allowedMethods.add("HEAD");
        allowedMethods.add("OPTIONS");

        if (!allowedMethods.contains(method)) {
            call.reject("Méthode WebDAV non supportée : " + method);
            return;
        }
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL WebDAV requise");
            return;
        }

        new Thread(() -> {
            try {
                byte[] bodyBytes = new byte[0];
                if (bodyBase64 != null && !bodyBase64.isEmpty()) {
                    bodyBytes = Base64.decode(bodyBase64, Base64.DEFAULT);
                } else if (bodyText != null && !bodyText.isEmpty()) {
                    bodyBytes = bodyText.getBytes(StandardCharsets.UTF_8);
                }

                String currentUrl = rawUrl.trim();
                String originalHost = new URL(currentUrl).getHost().toLowerCase(Locale.ROOT);
                int status = 0;
                Map<String, String> respHeaders = new HashMap<>();
                byte[] respBody = new byte[0];

                for (int hop = 0; hop < 5; hop++) {
                    URL parsed = new URL(currentUrl);
                    String proto = parsed.getProtocol().toLowerCase(Locale.ROOT);
                    String host = parsed.getHost();
                    int port = parsed.getPort() > 0 ? parsed.getPort() : ("https".equals(proto) ? 443 : 80);
                    String reqPath = parsed.getFile();
                    if (reqPath == null || reqPath.isEmpty()) reqPath = "/";

                    Socket sock;
                    if ("https".equals(proto)) {
                        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                        Socket raw = new Socket();
                        raw.connect(new InetSocketAddress(host, port), 15000);
                        raw.setSoTimeout(25000);
                        SSLSocket ssl = (SSLSocket) factory.createSocket(raw, host, port, true);
                        try {
                            SSLParameters sslParams = ssl.getSSLParameters();
                            sslParams.setServerNames(Collections.singletonList(new SNIHostName(host)));
                            ssl.setSSLParameters(sslParams);
                        } catch (Exception ignored) {
                        }
                        ssl.startHandshake();
                        sock = ssl;
                    } else {
                        sock = new Socket();
                        sock.connect(new InetSocketAddress(host, port), 15000);
                        sock.setSoTimeout(25000);
                    }

                    try {
                        String hostHeader = parsed.getPort() > 0 ? (host + ":" + port) : host;
                        StringBuilder reqHead = new StringBuilder();
                        reqHead.append(method).append(" ").append(reqPath).append(" HTTP/1.1\\r\\n");
                        reqHead.append("Host: ").append(hostHeader).append("\\r\\n");
                        reqHead.append("Connection: close\\r\\n");
                        reqHead.append("User-Agent: Pivot-Android-WebDAV/1.0\\r\\n");

                        if (headersObj != null) {
                            Iterator<String> keys = headersObj.keys();
                            while (keys.hasNext()) {
                                String k = keys.next();
                                String lowerK = k.toLowerCase(Locale.ROOT);
                                if (lowerK.equals("host") || lowerK.equals("connection")
                                    || lowerK.equals("content-length") || lowerK.equals("transfer-encoding")) {
                                    continue;
                                }
                                if (lowerK.equals("authorization") && !host.toLowerCase(Locale.ROOT).equals(originalHost)) {
                                    continue;
                                }
                                String v = headersObj.getString(k);
                                if (v != null) {
                                    reqHead.append(k).append(": ").append(v).append("\\r\\n");
                                }
                            }
                        }

                        boolean sendBody = bodyBytes.length > 0 && !method.equals("GET") && !method.equals("HEAD");
                        if (sendBody) {
                            reqHead.append("Content-Length: ").append(bodyBytes.length).append("\\r\\n");
                        }
                        reqHead.append("\\r\\n");

                        OutputStream os = sock.getOutputStream();
                        os.write(reqHead.toString().getBytes(StandardCharsets.UTF_8));
                        if (sendBody) {
                            os.write(bodyBytes);
                        }
                        os.flush();

                        BufferedInputStream bis = new BufferedInputStream(sock.getInputStream());
                        String statusLine = readAsciiLine(bis);
                        if (statusLine == null) {
                            throw new Exception("Réponse vide du serveur WebDAV");
                        }
                        status = 0;
                        String[] statusParts = statusLine.split("\\\\s+", 3);
                        if (statusParts.length >= 2) {
                            try {
                                status = Integer.parseInt(statusParts[1]);
                            } catch (Exception ignored) {
                            }
                        }

                        respHeaders = new HashMap<>();
                        String hLine;
                        while ((hLine = readAsciiLine(bis)) != null) {
                            if (hLine.isEmpty()) break;
                            int colon = hLine.indexOf(':');
                            if (colon > 0) {
                                String hk = hLine.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                                String hv = hLine.substring(colon + 1).trim();
                                respHeaders.put(hk, hv);
                            }
                        }

                        if (method.equals("HEAD") || status == 204 || status == 304) {
                            respBody = new byte[0];
                        } else {
                            String te = respHeaders.get("transfer-encoding");
                            String cl = respHeaders.get("content-length");
                            if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
                                respBody = readChunkedBody(bis);
                            } else if (cl != null) {
                                long expected = -1L;
                                try {
                                    expected = Long.parseLong(cl.trim());
                                } catch (Exception ignored) {
                                }
                                respBody = readExactOrEof(bis, expected);
                            } else {
                                respBody = readExactOrEof(bis, -1L);
                            }
                        }
                    } finally {
                        try { sock.close(); } catch (Exception ignored) {}
                    }

                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                        String loc = respHeaders.get("location");
                        if (loc == null || loc.isEmpty()) break;
                        currentUrl = new URL(parsed, loc).toString();
                        continue;
                    }
                    break;
                }

                JSObject hOut = new JSObject();
                for (Map.Entry<String, String> entry : respHeaders.entrySet()) {
                    hOut.put(entry.getKey(), entry.getValue());
                }

                boolean isBinaryGet = method.equals("GET") && status >= 200 && status < 300;
                JSObject res = new JSObject();
                res.put("status", status);
                res.put("finalUrl", currentUrl);
                res.put("headers", hOut);
                res.put("dataText", isBinaryGet ? "" : new String(respBody, StandardCharsets.UTF_8));
                res.put("dataBase64", isBinaryGet ? Base64.encodeToString(respBody, Base64.NO_WRAP) : "");
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur WebDAV mobile : " + ex.getMessage());
            }
        }).start();
    }

    // =========================================================================
    // Native SMB2 / SMB3 Client (SMBJ + DCERPC, supports Anonymous/Guest/Auth)
    // =========================================================================

    private SMBClient buildSmbClient() {
        SmbConfig config = SmbConfig.builder()
            .withSecurityProvider(new BCSecurityProvider())
            .withTimeout(12, TimeUnit.SECONDS)
            .withSoTimeout(15, TimeUnit.SECONDS)
            .build();
        return new SMBClient(config);
    }

    private Session openSmbSession(SMBClient client, Connection conn, String user, String pass, boolean anonymous) throws Exception {
        if (anonymous || user == null || user.trim().isEmpty() || user.equalsIgnoreCase("invité") || user.equalsIgnoreCase("anonymous")) {
            try {
                return conn.authenticate(AuthenticationContext.anonymous());
            } catch (Exception anonEx) {
                return conn.authenticate(AuthenticationContext.guest());
            }
        }
        String cleanUser = user.trim();
        String domain = "";
        int sep = cleanUser.indexOf('\\\\');
        if (sep > 0) {
            domain = cleanUser.substring(0, sep);
            cleanUser = cleanUser.substring(sep + 1);
        }
        return conn.authenticate(new AuthenticationContext(cleanUser, (pass == null ? "" : pass).toCharArray(), domain));
    }

    private List<String> listAvailableSmbShares(Session session) {
        List<String> shareNames = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        try {
            RPCTransport transport = SMBTransportFactories.SRVSVC.getTransport(session);
            ServerService serverService = new ServerService(transport);
            List<NetShareInfo0> shares = serverService.getShares0();
            if (shares != null) {
                for (NetShareInfo0 info : shares) {
                    String sName = info.getNetName();
                    if (sName == null || sName.trim().isEmpty()) continue;
                    String upper = sName.trim().toUpperCase(Locale.ROOT);
                    if (upper.equals("IPC$") || upper.equals("ADMIN$") || upper.equals("PRINT$") || upper.endsWith("$")) {
                        continue;
                    }
                    if (seen.add(sName.trim())) {
                        shareNames.add(sName.trim());
                    }
                }
            }
        } catch (Exception ignored) {
        }

        if (shareNames.isEmpty()) {
            List<String> probes = Arrays.asList(
                "Public", "Shared", "Share", "Partage", "Documents", "Downloads",
                "Photos", "Pictures", "Movies", "Videos", "Music", "Media",
                "Home", "Users", "Data", "Backup", "Files", "NAS", "Storage", "Disque dur"
            );
            for (String candidate : probes) {
                if (seen.contains(candidate)) continue;
                try {
                    Share sh = session.connectShare(candidate);
                    if (sh instanceof DiskShare) {
                        seen.add(candidate);
                        shareNames.add(candidate);
                    }
                    sh.close();
                } catch (Exception ignored) {
                }
            }
        }
        return shareNames;
    }

    @PluginMethod
    public void browseSmb(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = call.getBoolean("anonymous", false);
        String rawPath = call.getString("path", "");

        if (host == null || host.trim().isEmpty()) {
            call.reject("Adresse SMB requise.");
            return;
        }

        new Thread(() -> {
            String clean = rawPath == null ? "" : rawPath.replace('\\\\', '/').replaceAll("^/+|/+$", "");
            try (SMBClient client = buildSmbClient();
                 Connection conn = client.connect(host.trim(), port > 0 ? port : 445);
                 Session session = openSmbSession(client, conn, user, pass, anonymous)) {
                JSArray items = new JSArray();
                if (clean.isEmpty()) {
                    List<String> shares = listAvailableSmbShares(session);
                    for (String shName : shares) {
                        JSObject item = new JSObject();
                        item.put("name", shName);
                        item.put("path", shName);
                        item.put("isDirectory", true);
                        items.put(item);
                    }
                } else {
                    int slash = clean.indexOf('/');
                    String shareName = slash >= 0 ? clean.substring(0, slash) : clean;
                    String innerPath = slash >= 0 ? clean.substring(slash + 1).replace('/', '\\\\') : "";
                    try (DiskShare share = (DiskShare) session.connectShare(shareName)) {
                        List<FileIdBothDirectoryInformation> list = share.list(innerPath);
                        for (FileIdBothDirectoryInformation info : list) {
                            String fname = info.getFileName();
                            if (fname == null || fname.equals(".") || fname.equals("..") || fname.startsWith(".")) {
                                continue;
                            }
                            boolean isDir = (info.getFileAttributes() & FileAttributes.FILE_ATTRIBUTE_DIRECTORY.getValue()) != 0;
                            String itemRel = clean + "/" + fname;
                            JSObject item = new JSObject();
                            item.put("name", fname);
                            item.put("path", itemRel);
                            item.put("isDirectory", isDir);
                            if (!isDir) {
                                item.put("size", info.getEndOfFile());
                            }
                            items.put(item);
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("items", items);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur SMB : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void downloadSmbFile(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = call.getBoolean("anonymous", false);
        String rawPath = call.getString("path", "");

        new Thread(() -> {
            String clean = rawPath == null ? "" : rawPath.replace('\\\\', '/').replaceAll("^/+|/+$", "");
            int slash = clean.indexOf('/');
            if (slash <= 0 || slash >= clean.length() - 1) {
                call.reject("Chemin SMB invalide : " + rawPath);
                return;
            }
            String shareName = clean.substring(0, slash);
            String filePath = clean.substring(slash + 1).replace('/', '\\\\');

            try (SMBClient client = buildSmbClient();
                 Connection conn = client.connect(host.trim(), port > 0 ? port : 445);
                 Session session = openSmbSession(client, conn, user, pass, anonymous);
                 DiskShare share = (DiskShare) session.connectShare(shareName);
                 com.hierynomus.smbj.share.File smbFile = share.openFile(
                     filePath,
                     EnumSet.of(AccessMask.GENERIC_READ),
                     null,
                     SMB2ShareAccess.ALL,
                     SMB2CreateDisposition.FILE_OPEN,
                     null
                 )) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[32768];
                try (InputStream is = smbFile.getInputStream()) {
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                }
                byte[] data = out.toByteArray();
                JSObject res = new JSObject();
                res.put("dataBase64", Base64.encodeToString(data, Base64.NO_WRAP));
                res.put("size", data.length);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur téléchargement SMB : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void uploadSmbFile(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = call.getBoolean("anonymous", false);
        String rawPath = call.getString("path", "");
        String dataBase64 = call.getString("dataBase64", "");

        new Thread(() -> {
            String clean = rawPath == null ? "" : rawPath.replace('\\\\', '/').replaceAll("^/+|/+$", "");
            int slash = clean.indexOf('/');
            if (slash <= 0 || slash >= clean.length() - 1) {
                call.reject("Ouvrez d'abord un dossier partagé SMB avant d'y envoyer un fichier.");
                return;
            }
            String shareName = clean.substring(0, slash);
            String filePath = clean.substring(slash + 1).replace('/', '\\\\');

            try (SMBClient client = buildSmbClient();
                 Connection conn = client.connect(host.trim(), port > 0 ? port : 445);
                 Session session = openSmbSession(client, conn, user, pass, anonymous);
                 DiskShare share = (DiskShare) session.connectShare(shareName);
                 com.hierynomus.smbj.share.File smbFile = share.openFile(
                     filePath,
                     EnumSet.of(AccessMask.GENERIC_WRITE, AccessMask.GENERIC_READ),
                     null,
                     SMB2ShareAccess.ALL,
                     SMB2CreateDisposition.FILE_OVERWRITE_IF,
                     null
                 )) {
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
                try (OutputStream os = smbFile.getOutputStream()) {
                    os.write(bytes);
                    os.flush();
                }
                JSObject res = new JSObject();
                res.put("uploaded", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur envoi SMB : " + ex.getMessage());
            }
        }).start();
    }
}
`;

if (fs.existsSync(mainActivityPath)) {
  fs.mkdirSync(javaPkgDir, { recursive: true });
  fs.writeFileSync(syncPluginPath, pivotDeviceSyncPluginJava, 'utf8');

  let mainActivity = fs.readFileSync(mainActivityPath, 'utf8');
  if (!mainActivity.includes('PivotDeviceSyncPlugin.class')) {
    mainActivity = mainActivity.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(PivotDeviceSyncPlugin.class);\n        super.onCreate(savedInstanceState);'
    );
    fs.writeFileSync(mainActivityPath, mainActivity, 'utf8');
  }
  console.log('Installed PivotDeviceSyncPlugin in Android project.');
}

export {};
