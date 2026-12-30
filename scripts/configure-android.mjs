import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const runNumber = Number.parseInt(process.argv[2] || '1', 10) || 1;
const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const buildGradlePath = path.resolve('android/app/build.gradle');
const variablesGradlePath = path.resolve('android/variables.gradle');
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
  '<uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
];

const blockedPermissions = [
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.QUERY_ALL_PACKAGES',
  'android.permission.ACCESS_LOCAL_NETWORK',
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

  // Standard Android 11+ <queries> visibility for user-launchable apps & torrent/file handlers (replaces QUERY_ALL_PACKAGES)
  if (!manifest.includes('android.intent.action.MAIN') || !manifest.includes('<queries>')) {
    const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.LAUNCHER" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="application/x-bittorrent" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="magnet" />
        </intent>
    </queries>`;
    if (!manifest.includes('<queries>')) {
      manifest = manifest.replace('<application', `${queriesBlock}\n\n    <application`);
    }
  } else if (!manifest.includes('application/x-bittorrent')) {
    manifest = manifest.replace(
      '</queries>',
      `        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="application/x-bittorrent" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="magnet" />
        </intent>
    </queries>`
    );
  }

  // Register background Wi-Fi share foreground service & boot receiver so the phone stays detectable on LAN
  if (!manifest.includes('com.pivot.explorateur.PivotWifiShareService') && manifest.includes('</application>')) {
    manifest = manifest.replace(
      '</application>',
      `        <service
            android:name="com.pivot.explorateur.PivotWifiShareService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="true"
            android:foregroundServiceType="dataSync" />
        <receiver
            android:name="com.pivot.explorateur.PivotBootReceiver"
            android:enabled="false"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.net.wifi.STATE_CHANGE" />
                <action android:name="android.net.conn.CONNECTIVITY_CHANGE" />
            </intent-filter>
        </receiver>
    </application>`
    );
  }
  // Register background transfer foreground service so active file transfers are visible in notifications and close cleanly on finish or app exit
  if (!manifest.includes('com.pivot.explorateur.PivotTransferService') && manifest.includes('</application>')) {
    manifest = manifest.replace(
      '</application>',
      `        <service
            android:name="com.pivot.explorateur.PivotTransferService"
            android:enabled="true"
            android:exported="false"
            android:stopWithTask="true"
            android:foregroundServiceType="dataSync" />
    </application>`
    );
  }
  if (!manifest.includes('com.pivot.explorateur.PivotVideoPlayerActivity') && manifest.includes('</application>')) {
    manifest = manifest.replace(
      '</application>',
      `        <activity
            android:name="com.pivot.explorateur.PivotVideoPlayerActivity"
            android:exported="false"
            android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden|uiMode"
            android:theme="@android:style/Theme.Black.NoTitleBar.Fullscreen" />
    </application>`
    );
  }
  if (!manifest.includes('com.pivot.explorateur.fileprovider')) {
    manifest = manifest.replace(
      '</application>',
      `        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="com.pivot.explorateur.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/pivot_file_paths" />
        </provider>
    </application>`
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Configured AndroidManifest.xml with clean Scoped Storage, <queries> & background Wi-Fi service.');
}

if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, 'utf8');
  varsGradle = varsGradle.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 35');
  fs.writeFileSync(variablesGradlePath, varsGradle, 'utf8');
  console.log('Configured variables.gradle targetSdkVersion=35.');
}

if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "1.0.${runNumber}"`);
  if (/targetSdk(?:Version)?\s*=?\s*[^\r\n]+/.test(gradle)) {
    gradle = gradle.replace(/targetSdk(?:Version)?\s*=?\s*[^\r\n]+/g, 'targetSdkVersion 35');
  } else if (gradle.includes('minSdkVersion rootProject.ext.minSdkVersion')) {
    gradle = gradle.replace(
      'minSdkVersion rootProject.ext.minSdkVersion',
      'minSdkVersion rootProject.ext.minSdkVersion\n        targetSdkVersion 35'
    );
  }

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

  gradle = gradle.replace(/minifyEnabled\s+true/g, 'minifyEnabled false');
  gradle = gradle.replace(/isMinifyEnabled\s*=\s*true/g, 'isMinifyEnabled = false');
  gradle = gradle.replace(/shrinkResources\s+true/g, 'shrinkResources false');

  if (!gradle.includes('com.hierynomus:smbj')) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {
    implementation 'com.hierynomus:smbj:0.14.0'
    implementation 'com.rapid7.client:dcerpc:0.12.13'
    implementation 'org.bouncycastle:bcprov-jdk18on:1.79'
    implementation 'org.slf4j:slf4j-nop:1.7.36'`
    );
  } else if (!gradle.includes('org.bouncycastle:bcprov-jdk18on')) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {
    implementation 'org.bouncycastle:bcprov-jdk18on:1.79'`
    );
  }

  if (!gradle.includes('org.videolan.android:libvlc-all')) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {
    implementation 'org.videolan.android:libvlc-all:3.6.3'`
    );
  }

  if (!gradle.includes('META-INF/NOTICE.md')) {
    gradle = gradle.replace(
      /android\s*\{/,
      `android {
    packaging {
        jniLibs {
            pickFirsts += ['**/libc++_shared.so']
        }
        resources {
            excludes += [
                'META-INF/NOTICE.md',
                'META-INF/LICENSE.md',
                'META-INF/LICENSE.txt',
                'META-INF/NOTICE.txt',
                'META-INF/DEPENDENCIES',
                'META-INF/INDEX.LIST',
                'META-INF/io.netty.versions.properties',
                'META-INF/versions/9/OSGI-INF/MANIFEST.MF'
            ]
        }
    }`
    );
  } else if (!gradle.includes('libc++_shared.so')) {
    gradle = gradle.replace(
      /packaging\s*\{/,
      `packaging {
        jniLibs {
            pickFirsts += ['**/libc++_shared.so']
        }`
    );
  }

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle versionCode=${runNumber}, versionName=1.0.${runNumber}, targetSdkVersion=35`);
}

if (fs.existsSync(proguardRulesPath)) {
  let rules = fs.readFileSync(proguardRulesPath, 'utf8');
  if (!rules.includes('ActivityCallback')) {
    rules += `\n# Keep Pivot native Capacitor plugin and callbacks\n-keep class com.pivot.explorateur.** { *; }\n-keepclassmembers class * extends com.getcapacitor.Plugin {\n    @com.getcapacitor.PluginMethod <methods>;\n    @com.getcapacitor.annotation.PermissionCallback <methods>;\n    @com.getcapacitor.annotation.ActivityCallback <methods>;\n}\n`;
  }
  if (!rules.includes('net.engio.mbassy')) {
    rules += `\n# Keep SMBJ, DCE-RPC, MBassador & BouncyCastle classes\n-keep class com.hierynomus.** { *; }\n-keep class com.rapid7.** { *; }\n-keep class org.bouncycastle.** { *; }\n-keep class net.engio.mbassy.** { *; }\n-keep class org.slf4j.** { *; }\n-keepclassmembers class * {\n    @net.engio.mbassy.listener.Handler <methods>;\n}\n-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod\n-dontwarn com.hierynomus.**\n-dontwarn com.rapid7.**\n-dontwarn org.bouncycastle.**\n-dontwarn net.engio.mbassy.**\n-dontwarn org.slf4j.**\n-dontwarn org.ietf.jgss.**\n-dontwarn javax.naming.**\n-dontwarn javax.security.**\n-dontwarn javax.annotation.**\n-dontwarn javax.el.**\n-dontwarn java.lang.management.**\n-dontwarn java.beans.**\n-dontwarn java.awt.**\n-dontwarn sun.misc.**\n-dontwarn org.conscrypt.**\n-dontwarn org.openjsse.**\n`;
  }
  if (!rules.includes('org.videolan.libvlc')) {
    rules += `\n# Keep LibVLC native video player classes\n-keep class org.videolan.libvlc.** { *; }\n-dontwarn org.videolan.libvlc.**\n`;
  }
  fs.writeFileSync(proguardRulesPath, rules, 'utf8');
  console.log('Configured proguard-rules.pro for PivotDeviceSyncPlugin, SMBJ & LibVLC.');
}

const pivotDeviceSyncPluginJava = `package com.pivot.explorateur;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.res.AssetFileDescriptor;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.ClipData;
import android.content.ClipboardManager;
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
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.ConnectivityManager;
import android.net.DhcpInfo;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.FileObserver;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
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
import com.hierynomus.msdtyp.AccessMask;
import com.hierynomus.msfscc.FileAttributes;
import com.hierynomus.msfscc.fileinformation.FileIdBothDirectoryInformation;
import com.hierynomus.mssmb2.SMB2CreateDisposition;
import com.hierynomus.mssmb2.SMB2CreateOptions;
import com.hierynomus.mssmb2.SMB2Dialect;
import com.hierynomus.mssmb2.SMB2ShareAccess;
import com.hierynomus.mssmb2.SMBApiException;
import com.hierynomus.security.bc.BCSecurityProvider;
import com.hierynomus.smbj.SMBClient;
import com.hierynomus.smbj.SmbConfig;
import com.hierynomus.smbj.auth.AuthenticationContext;
import com.hierynomus.smbj.common.SMBRuntimeException;
import com.hierynomus.smbj.connection.Connection;
import com.hierynomus.smbj.session.Session;
import com.hierynomus.smbj.share.Directory;
import com.hierynomus.smbj.share.DiskShare;
import com.hierynomus.smbj.share.Share;
import com.rapid7.client.dcerpc.mssrvs.ServerService;
import com.rapid7.client.dcerpc.mssrvs.dto.NetShareInfo0;
import com.rapid7.client.dcerpc.mssrvs.dto.NetShareInfo1;
import com.rapid7.client.dcerpc.transport.RPCTransport;
import com.rapid7.client.dcerpc.transport.SMBTransportFactories;
import java.util.EnumSet;
import javax.net.SocketFactory;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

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
        ),
        @Permission(
            alias = "wifi",
            strings = {
                Manifest.permission.NEARBY_WIFI_DEVICES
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
        PivotWifiShareService.setChangeListener(() -> scheduleDeviceChangeNotification());
        PivotWifiShareService.ensureStartedIfEnabled(getContext());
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
        PivotWifiShareService.setChangeListener(null);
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
        try {
            if (getActivity() != null && getActivity().isFinishing()) {
                PivotWifiShareService.stopAll(getContext(), false);
                PivotTransferService.stopAllAndClearNotifications(getContext());
            }
        } catch (Throwable ignored) {
        }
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

    private boolean hasAllFilesManagerAccess() {
        if (Build.VERSION.SDK_INT >= 30) {
            return Environment.isExternalStorageManager();
        }
        return hasAllMediaAccess();
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard != null ? clipboard.getPrimaryClip() : null;
            String text = "";
            String dataBase64 = "";
            String mimeType = "";
            if (clip != null && clip.getItemCount() > 0) {
                ClipData.Item item = clip.getItemAt(0);
                CharSequence clipText = item.coerceToText(getContext());
                if (clipText != null) text = clipText.toString();
                Uri uri = item.getUri();
                if (uri != null) {
                    ContentResolver resolver = getContext().getContentResolver();
                    String resolvedMime = resolver.getType(uri);
                    if (resolvedMime != null && resolvedMime.startsWith("image/")) {
                        try (InputStream input = resolver.openInputStream(uri);
                             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                            if (input != null) {
                                byte[] chunk = new byte[16384];
                                int count;
                                while ((count = input.read(chunk)) != -1) {
                                    if (output.size() + count > 8 * 1024 * 1024) {
                                        throw new Exception("L’image du presse-papiers dépasse 8 Mo.");
                                    }
                                    output.write(chunk, 0, count);
                                }
                                dataBase64 = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
                                mimeType = resolvedMime;
                            }
                        }
                    }
                }
            }
            JSObject result = new JSObject();
            result.put("text", text);
            result.put("dataBase64", dataBase64);
            result.put("mimeType", mimeType);
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("Impossible de lire le presse-papiers Android : " + ex.getMessage());
        }
    }

    @PluginMethod
    public void writeClipboardText(PluginCall call) {
        String text = call.getString("text");
        if (text == null) {
            call.reject("text requis");
            return;
        }
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null) {
            call.reject("Presse-papiers Android indisponible.");
            return;
        }
        clipboard.setPrimaryClip(ClipData.newPlainText("Pivot", text));
        call.resolve();
    }

    @PluginMethod
    public void writeClipboardImage(PluginCall call) {
        String dataBase64 = call.getString("dataBase64");
        String mimeType = call.getString("mimeType", "image/png");
        if (dataBase64 == null || !mimeType.startsWith("image/")) {
            call.reject("Image ou type MIME invalide.");
            return;
        }
        try {
            byte[] imageBytes = Base64.decode(dataBase64, Base64.DEFAULT);
            File cacheDir = new File(getContext().getCacheDir(), "clipboard");
            if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                throw new Exception("Impossible de créer le cache image.");
            }
            String extension = mimeType.equals("image/jpeg") ? ".jpg" : ".png";
            File imageFile = new File(cacheDir, "cover" + extension);
            try (FileOutputStream stream = new FileOutputStream(imageFile)) {
                stream.write(imageBytes);
            }
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                imageFile
            );
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) {
                throw new Exception("Presse-papiers Android indisponible.");
            }
            clipboard.setPrimaryClip(ClipData.newUri(getContext().getContentResolver(), "Pochette Pivot", uri));
            call.resolve();
        } catch (Exception ex) {
            call.reject("Impossible de copier l’image dans le presse-papiers Android : " + ex.getMessage());
        }
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        JSObject ret = new JSObject();
        boolean granted = hasMediaOrStorageAccess();
        boolean hasAllMedia = hasAllMediaAccess();
        boolean allFilesAccess = hasAllFilesManagerAccess();
        int persistedTrees = getPersistedSafTreesCount();
        long totalBytes = 0L;
        long freeBytes = 0L;
        try {
            StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
            totalBytes = stat.getTotalBytes();
            freeBytes = stat.getAvailableBytes();
        } catch (Exception ignored) {
        }
        ret.put("granted", granted || persistedTrees > 0 || allFilesAccess);
        ret.put("hasAllMedia", hasAllMedia || allFilesAccess);
        ret.put("allFilesAccess", allFilesAccess);
        ret.put("persistedTrees", persistedTrees);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("totalBytes", totalBytes);
        ret.put("freeBytes", freeBytes);
        ret.put("supportsLibVlc", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", false));
        if (openAllFiles && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                startActivityForResult(call, intent, "onAllFilesAccessResult");
                return;
            } catch (Exception ex) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    startActivityForResult(call, fallback, "onAllFilesAccessResult");
                    return;
                } catch (Exception ignored) {
                }
            }
        }

        if (hasAllMediaAccess() && (!openAllFiles || hasAllFilesManagerAccess())) {
            getStorageStatus(call);
            return;
        }

        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAlias("media", call, "permissionsResultCallback");
        } else {
            requestPermissionForAlias("storage", call, "permissionsResultCallback");
        }
    }

    @ActivityCallback
    private void onAllFilesAccessResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        registerDirectoryObservers();
        scheduleDeviceChangeNotification();
        if (!hasAllMediaAccess()) {
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissionForAlias("media", call, "permissionsResultCallback");
                return;
            } else {
                requestPermissionForAlias("storage", call, "permissionsResultCallback");
                return;
            }
        }
        getStorageStatus(call);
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
        if (lower.endsWith(".docx") || lower.endsWith(".doc") || lower.endsWith(".rtf") || lower.endsWith(".odt")
            || m.contains("wordprocessingml") || m.equals("application/msword")) return "word";
        if (lower.endsWith(".apk") || lower.endsWith(".xapk") || lower.endsWith(".aab")
            || m.equals("application/vnd.android.package-archive")) return "apk";
        if (m.startsWith("image/") || lower.matches(".*\\\\.(png|jpe?g|webp|gif|bmp|heic|heif|avif|svg|raw|dng|ico|tiff?)$")) return "image";
        if (m.startsWith("video/") || lower.matches(".*\\\\.(mp4|mkv|webm|mov|avi|3gp|m4v|ts|m2ts|vob|wmv|flv|mpeg|mpg)$")) return "video";
        if (m.startsWith("audio/") || lower.matches(".*\\\\.(mp3|wav|ogg|opus|m4a|flac|aac|wma|aiff|midi?|amr)$")) return "audio";
        if (lower.matches(".*\\\\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso|dmg|cab|zst)$")) return "archive";
        return "document";
    }

    private File resolveStorageVolumeDir(StorageVolume vol) {
        if (vol == null) return null;
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                File dir = vol.getDirectory();
                if (dir != null && dir.exists() && dir.isDirectory()) {
                    return dir;
                }
            }
            java.lang.reflect.Method m = vol.getClass().getMethod("getPathFile");
            Object res = m.invoke(vol);
            if (res instanceof File) {
                File dir = (File) res;
                if (dir.exists() && dir.isDirectory()) return dir;
            }
        } catch (Exception ignored) {
            try {
                java.lang.reflect.Method mp = vol.getClass().getMethod("getPath");
                Object p = mp.invoke(vol);
                if (p instanceof String && !((String) p).isEmpty()) {
                    File dir = new File((String) p);
                    if (dir.exists() && dir.isDirectory()) return dir;
                }
            } catch (Exception ignored2) {
            }
        }
        return null;
    }

    private String resolveStorageVolumeLabel(File volDir, boolean isPrimary) {
        if (isPrimary) return "Stockage interne";
        try {
            StorageManager sm = (StorageManager) getContext().getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= 24) {
                String targetCanon = volDir.getCanonicalPath();
                for (StorageVolume sv : sm.getStorageVolumes()) {
                    File svDir = resolveStorageVolumeDir(sv);
                    if (svDir != null && svDir.getCanonicalPath().equals(targetCanon)) {
                        String desc = sv.getDescription(getContext());
                        if (desc != null && !desc.trim().isEmpty()) {
                            return desc.trim();
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        String n = volDir.getName();
        return (n != null && !n.isEmpty()) ? ("Volume externe · " + n) : "Volume externe";
    }

    private List<File> collectAllStorageRoots() {
        List<File> roots = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        File primary = Environment.getExternalStorageDirectory();
        if (primary != null && primary.exists() && primary.isDirectory()) {
            try {
                String p = primary.getCanonicalPath();
                seen.add(p);
                roots.add(primary);
            } catch (Exception ignored) {
                seen.add(primary.getAbsolutePath());
                roots.add(primary);
            }
        }
        try {
            StorageManager sm = (StorageManager) getContext().getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= 24) {
                for (StorageVolume sv : sm.getStorageVolumes()) {
                    File svDir = resolveStorageVolumeDir(sv);
                    if (svDir == null || !svDir.exists() || !svDir.isDirectory()) continue;
                    try {
                        String canon = svDir.getCanonicalPath();
                        if (!seen.contains(canon)) {
                            seen.add(canon);
                            roots.add(svDir);
                        }
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
        try {
            File[] extDirs = getContext().getExternalFilesDirs(null);
            if (extDirs != null) {
                for (File d : extDirs) {
                    if (d == null) continue;
                    String abs = d.getAbsolutePath();
                    int idx = abs.indexOf("/Android/");
                    if (idx > 0) {
                        File volRoot = new File(abs.substring(0, idx));
                        if (volRoot.exists() && volRoot.isDirectory()) {
                            String canon = volRoot.getCanonicalPath();
                            if (!seen.contains(canon)) {
                                seen.add(canon);
                                roots.add(volRoot);
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        try {
            File storageDir = new File("/storage");
            File[] entries = storageDir.listFiles();
            if (entries != null) {
                for (File f : entries) {
                    if (f == null || !f.isDirectory()) continue;
                    String n = f.getName();
                    if ("self".equals(n) || "emulated".equals(n)) continue;
                    if (!f.canRead()) continue;
                    String canon = f.getCanonicalPath();
                    if (!seen.contains(canon)) {
                        seen.add(canon);
                        roots.add(f);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return roots;
    }

    private void queryMediaStore(
        Uri collection,
        String forcedKind,
        JSArray out,
        Set<String> seenKeys,
        int limit
    ) {
        ContentResolver resolver = getContext().getContentResolver();
        String[] projection = Build.VERSION.SDK_INT >= 30
            ? new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.IS_TRASHED,
                MediaStore.MediaColumns.IS_PENDING
            }
            : Build.VERSION.SDK_INT >= 29
            ? new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.IS_PENDING
            }
            : new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED
            };
        boolean canVerifyExistence = Build.VERSION.SDK_INT < 29
            || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager());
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
            int trashedCol = Build.VERSION.SDK_INT >= 30
                ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_TRASHED)
                : -1;
            int pendingCol = Build.VERSION.SDK_INT >= 29
                ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_PENDING)
                : -1;

            while (cursor.moveToNext() && out.length() < limit) {
                if (trashedCol >= 0 && cursor.getInt(trashedCol) != 0) continue;
                if (pendingCol >= 0 && cursor.getInt(pendingCol) != 0) continue;
                String path = dataCol >= 0 ? cursor.getString(dataCol) : null;
                String relPath = relCol >= 0 ? cursor.getString(relCol) : null;
                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                if ((name == null || name.isEmpty()) && path != null) {
                    name = new File(path).getName();
                }
                if (name == null || name.isEmpty() || name.startsWith(".") || name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;

                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                String mimeLower = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
                if (mimeLower.equals("vnd.android.document/directory") || mimeLower.equals("inode/directory") || mimeLower.endsWith("/directory")) {
                    continue;
                }
                if (path != null && !path.isEmpty()) {
                    if (path.contains("/.")) continue;
                    File fCheck = new File(path);
                    if (fCheck.exists()) {
                        if (fCheck.isDirectory()) continue;
                    } else if (canVerifyExistence) {
                        continue;
                    }
                }
                if (relPath != null && (relPath.startsWith(".") || relPath.contains("/."))) continue;
                if (forcedKind == null) {
                    boolean hasExt = name.lastIndexOf('.') > 0 && name.lastIndexOf('.') < name.length() - 1;
                    boolean hasKnownMime = mimeLower.startsWith("image/") || mimeLower.startsWith("video/")
                        || mimeLower.startsWith("audio/") || mimeLower.equals("application/pdf")
                        || mimeLower.equals("application/msword") || mimeLower.contains("wordprocessingml")
                        || mimeLower.equals("application/vnd.android.package-archive");
                    if (!hasExt && !hasKnownMime) continue;
                }
                String kind = forcedKind != null ? forcedKind : detectKind(name, mime);
                if (kind == null) kind = "document";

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
                if (parentFolder.startsWith(".")) continue;
                if (parentFolder.equals("0")) parentFolder = "Stockage interne";

                String dedupKey = (path != null && !path.isEmpty())
                    ? path
                    : (itemUri != null ? itemUri.toString() : (collection.toString() + "/" + name + ":" + size));
                if (seenKeys.contains(dedupKey)) continue;
                seenKeys.add(dedupKey);
                String softKey = "meta:" + parentFolder.toLowerCase(Locale.ROOT) + "/" + name.toLowerCase(Locale.ROOT) + ":" + size;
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
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 18 || out.length() >= limit) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (out.length() >= limit) break;
            String fname = child.getName();
            if (fname == null || fname.equals(".") || fname.equals("..") || fname.startsWith(".")) continue;
            if (child.isDirectory()) {
                if (fname.equals(".thumbnails") || fname.equals("LOST.DIR")) continue;
                String absLower = child.getAbsolutePath().toLowerCase(Locale.ROOT);
                if (absLower.endsWith("/android/data") || absLower.endsWith("/android/obb")) {
                    // Android 11+ blocks /Android/data & /Android/obb without SAF, skip silently if unreadable
                    File[] testList = child.listFiles();
                    if (testList == null || testList.length == 0) continue;
                }
                walkDirectory(child, out, seenKeys, depth + 1, limit);
            } else if (child.isFile()) {
                if (fname.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                String path = child.getAbsolutePath();
                String kind = detectKind(fname, "");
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
        if (depth > 18 || out.length() >= limit || parentDocumentId == null) return;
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
                if (docId == null || name == null || name.isEmpty()) continue;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkSafTree(resolver, treeUri, docId, name, out, seenKeys, depth + 1, limit);
                    continue;
                }
                if (name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;

                String kind = detectKind(name, mime);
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

            queryMediaStore(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenKeys, 6000);
            queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenKeys, files.length() + 4000);
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenKeys, files.length() + 4000);
            if (Build.VERSION.SDK_INT >= 29) {
                queryMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenKeys, files.length() + 5000);
            }
            queryMediaStore(MediaStore.Files.getContentUri("external"), null, files, seenKeys, files.length() + 8000);

            int safLimit = files.length() + 6000;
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

            List<File> roots = collectAllStorageRoots();
            int walkLimit = 50000;
            for (File volRoot : roots) {
                if (files.length() >= walkLimit) break;
                walkDirectory(volRoot, files, seenKeys, 0, walkLimit);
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
    public void openFileWithSystem(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        String fileName = call.getString("fileName", "fichier.torrent");
        String dataBase64 = call.getString("dataBase64");
        String mimeType = call.getString("mimeType", "application/x-bittorrent");
        String chooserTitle = call.getString("chooserTitle", "Ouvrir avec…");
        boolean forceChooser = Boolean.TRUE.equals(call.getBoolean("forceChooser", false));

        try {
            Uri targetUri = null;
            if (dataBase64 != null && !dataBase64.isEmpty()) {
                byte[] fileBytes = Base64.decode(dataBase64, Base64.DEFAULT);
                File openDir = new File(getContext().getCacheDir(), "open");
                if (!openDir.exists() && !openDir.mkdirs()) {
                    throw new Exception("Impossible de préparer le cache d’ouverture.");
                }
                String safeName = new File(fileName).getName().replaceAll("[^a-zA-Z0-9._-]", "_");
                if (safeName.isEmpty()) safeName = "fichier.torrent";
                File targetFile = new File(openDir, safeName);
                String dirCanonical = openDir.getCanonicalPath();
                String fileCanonical = targetFile.getCanonicalPath();
                if (!fileCanonical.startsWith(dirCanonical + File.separator)) {
                    throw new Exception("Nom de fichier invalide.");
                }
                try (FileOutputStream stream = new FileOutputStream(targetFile)) {
                    stream.write(fileBytes);
                }
                targetUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    targetFile
                );
            } else if (path != null && !path.isEmpty()) {
                File f = new File(path);
                if (f.exists() && f.isFile()) {
                    targetUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        f
                    );
                }
            }
            if (targetUri == null && uriStr != null && !uriStr.isEmpty()) {
                targetUri = Uri.parse(uriStr);
            }
            if (targetUri == null) {
                call.reject("Fichier introuvable pour l’ouverture externe.");
                return;
            }

            String resolvedMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "*/*";
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(targetUri, resolvedMime);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

            PackageManager pm = getContext().getPackageManager();
            List<ResolveInfo> handlers = pm.queryIntentActivities(intent, 0);
            if (handlers != null && !handlers.isEmpty()) {
                for (ResolveInfo info : handlers) {
                    if (info.activityInfo != null && info.activityInfo.packageName != null) {
                        try {
                            getContext().grantUriPermission(
                                info.activityInfo.packageName,
                                targetUri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION
                            );
                        } catch (Exception ignored) {
                        }
                    }
                }
                if (!forceChooser && handlers.size() == 1 && handlers.get(0).activityInfo != null) {
                    ResolveInfo only = handlers.get(0);
                    intent.setComponent(new android.content.ComponentName(
                        only.activityInfo.packageName,
                        only.activityInfo.name
                    ));
                }
            }

            Intent launchIntent = forceChooser ? Intent.createChooser(intent, chooserTitle) : intent;
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(launchIntent);

            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (android.content.ActivityNotFoundException ex) {
            call.reject("Aucune application compatible n’est installée pour lire ce fichier (ex. Flud, LibreTorrent).");
        } catch (Exception ex) {
            call.reject("Impossible d’ouvrir ce fichier : " + ex.getMessage());
        }
    }

    @PluginMethod
    public void openExternalUri(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL requise.");
            return;
        }
        String trimmed = rawUrl.trim();
        String lower = trimmed.toLowerCase(java.util.Locale.ROOT);
        if (!lower.startsWith("magnet:?") && !lower.startsWith("http://") && !lower.startsWith("https://")) {
            call.reject("Protocole externe non autorisé.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (android.content.ActivityNotFoundException ex) {
            call.reject("Aucune application compatible n’est installée pour ouvrir ce lien (ex. Flud, LibreTorrent).");
        } catch (Exception ex) {
            call.reject("Impossible d’ouvrir ce lien : " + ex.getMessage());
        }
    }

    @PluginMethod
    public void openNativeVideoPlayer(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        String title = call.getString("title", "Vidéo");
        String mimeType = call.getString("mimeType", "video/*");

        if ((path == null || path.trim().isEmpty()) && (uriStr == null || uriStr.trim().isEmpty())) {
            call.reject("Source vidéo introuvable.");
            return;
        }

        try {
            Intent intent = new Intent(getContext(), PivotVideoPlayerActivity.class);
            if (path != null && !path.trim().isEmpty()) {
                intent.putExtra("path", path.trim());
            }
            if (uriStr != null && !uriStr.trim().isEmpty()) {
                intent.putExtra("uri", uriStr.trim());
            }
            intent.putExtra("title", title != null ? title : "Vidéo");
            intent.putExtra("mimeType", mimeType != null ? mimeType : "video/*");
            Activity act = getActivity();
            if (act != null) {
                act.runOnUiThread(() -> {
                    try {
                        act.startActivity(intent);
                        JSObject res = new JSObject();
                        res.put("opened", true);
                        res.put("engine", "libvlc");
                        call.resolve(res);
                    } catch (Exception ex) {
                        call.reject("Impossible de lancer le lecteur intégré : " + ex.getMessage());
                    }
                });
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                JSObject res = new JSObject();
                res.put("opened", true);
                res.put("engine", "libvlc");
                call.resolve(res);
            }
        } catch (Exception ex) {
            call.reject("Impossible de lancer le lecteur intégré : " + ex.getMessage());
        }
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
                byte[] chunk = new byte[65536];
                int n;
                long total = 0;
                while ((n = is.read(chunk)) != -1) {
                    total += n;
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

    @PluginMethod
    public void checkDeviceFilesExist(PluginCall call) {
        JSArray items = call.getArray("items");
        new Thread(() -> {
            JSArray missingIds = new JSArray();
            try {
                boolean canVerifyPath = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                    || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager());
                if (items != null) {
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject item = items.optJSONObject(i);
                        if (item == null) continue;
                        String id = item.optString("id", "");
                        if (id.isEmpty()) continue;
                        String path = item.optString("path", "");
                        String uriStr = item.optString("uri", "");

                        boolean confirmedExists = false;
                        boolean confirmedMissing = false;

                        if (uriStr != null && !uriStr.isEmpty() && uriStr.startsWith("content://")) {
                            AssetFileDescriptor afd = null;
                            try {
                                afd = getContext().getContentResolver().openAssetFileDescriptor(Uri.parse(uriStr), "r");
                                if (afd != null) {
                                    confirmedExists = true;
                                } else {
                                    confirmedMissing = true;
                                }
                            } catch (java.io.FileNotFoundException fnf) {
                                confirmedMissing = true;
                            } catch (SecurityException se) {
                                // Cannot verify URI due to permission; fall back to path check if allowed
                            } catch (Exception ignored) {
                                // Unknown error; avoid false deletion unless path proves missing
                            } finally {
                                if (afd != null) {
                                    try { afd.close(); } catch (Exception ignored) {}
                                }
                            }
                        }

                        if (!confirmedExists && path != null && !path.isEmpty() && canVerifyPath) {
                            try {
                                File f = new File(path);
                                if (f.exists() && f.isFile()) {
                                    confirmedExists = true;
                                    confirmedMissing = false;
                                } else {
                                    confirmedMissing = true;
                                }
                            } catch (Exception ignored) {
                            }
                        }

                        if (!confirmedExists && confirmedMissing) {
                            missingIds.put(id);
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("missingIds", missingIds);
                call.resolve(res);
            } catch (Exception ex) {
                JSObject res = new JSObject();
                res.put("missingIds", new JSArray());
                call.resolve(res);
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
    public void getAudioCoverArt(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        new Thread(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            try {
                boolean setOk = false;
                if (path != null && !path.isEmpty()) {
                    File f = new File(path);
                    if (f.exists() && f.canRead()) {
                        mmr.setDataSource(path);
                        setOk = true;
                    }
                }
                if (!setOk && uriStr != null && !uriStr.isEmpty()) {
                    mmr.setDataSource(getContext(), Uri.parse(uriStr));
                    setOk = true;
                }
                byte[] art = setOk ? mmr.getEmbeddedPicture() : null;
                JSObject res = new JSObject();
                if (art != null && art.length > 0) {
                    String mime = "image/jpeg";
                    if (art.length >= 4 && art[0] == (byte) 0x89 && art[1] == 0x50 && art[2] == 0x4E && art[3] == 0x47) {
                        mime = "image/png";
                    } else if (art.length >= 12 && art[0] == 'R' && art[1] == 'I' && art[2] == 'F' && art[3] == 'F') {
                        mime = "image/webp";
                    }
                    res.put("dataBase64", Base64.encodeToString(art, Base64.NO_WRAP));
                    res.put("mimeType", mime);
                } else {
                    res.put("dataBase64", "");
                    res.put("mimeType", "");
                }
                call.resolve(res);
            } catch (Exception ignored) {
                JSObject res = new JSObject();
                res.put("dataBase64", "");
                res.put("mimeType", "");
                call.resolve(res);
            } finally {
                try {
                    mmr.release();
                } catch (Exception ignored) {
                }
            }
        }).start();
    }

    @PluginMethod
    public void writeDeviceFile(PluginCall call) {
        String existingPath = call.getString("path");
        String existingUri = call.getString("uri");
        String folder = call.getString("folder", "Documents/Pivot");
        String name = call.getString("name");
        String dataBase64 = call.getString("dataBase64");
        boolean overwriteOnly = Boolean.TRUE.equals(call.getBoolean("overwriteOnly", false));
        if ((name == null || name.isEmpty()) && (existingPath == null || existingPath.isEmpty()) && (existingUri == null || existingUri.isEmpty())) {
            call.reject("name, uri ou path requis");
            return;
        }
        if (dataBase64 == null) {
            call.reject("dataBase64 requis");
            return;
        }
        new Thread(() -> {
            byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
            if (existingUri != null && existingUri.startsWith("content://")) {
                try {
                    Uri parsed = Uri.parse(existingUri);
                    ContentResolver resolver = getContext().getContentResolver();
                    try (OutputStream os = resolver.openOutputStream(parsed, "rwt")) {
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                            resolver.notifyChange(parsed, null);
                            if (existingPath != null && !existingPath.isEmpty()) {
                                MediaScannerConnection.scanFile(
                                    getContext(),
                                    new String[] { existingPath },
                                    null,
                                    null
                                );
                            }
                            JSObject res = new JSObject();
                            res.put("saved", true);
                            res.put("path", existingPath != null ? existingPath : "");
                            res.put("uri", existingUri);
                            res.put("size", bytes.length);
                            res.put("modifiedAt", System.currentTimeMillis());
                            scheduleDeviceChangeNotification();
                            call.resolve(res);
                            return;
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            try {
                File target = null;
                if (existingPath != null && !existingPath.isEmpty()) {
                    target = new File(existingPath);
                    File parent = target.getParentFile();
                    if (parent != null && !parent.exists()) {
                        parent.mkdirs();
                    }
                } else if (!overwriteOnly) {
                    File root = Environment.getExternalStorageDirectory();
                    File dir = new File(root, folder);
                    if (!dir.exists()) {
                        dir.mkdirs();
                    }
                    target = new File(dir, name);
                }
                if (target != null) {
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        fos.write(bytes);
                        fos.flush();
                        fos.getFD().sync();
                    }
                    if (target.length() != bytes.length) {
                        throw new Exception("La taille du fichier écrit ne correspond pas.");
                    }
                    MediaScannerConnection.scanFile(
                        getContext(),
                        new String[] { target.getAbsolutePath() },
                        null,
                        null
                    );
                    JSObject res = new JSObject();
                    res.put("saved", true);
                    res.put("path", target.getAbsolutePath());
                    res.put("uri", Uri.fromFile(target).toString());
                    res.put("size", target.length());
                    res.put("modifiedAt", target.lastModified());
                    scheduleDeviceChangeNotification();
                    call.resolve(res);
                    return;
                }
                throw new Exception("Chemin direct indisponible");
            } catch (Exception directEx) {
                if (existingUri != null && existingUri.startsWith("content://")) {
                    try {
                        Uri parsed = Uri.parse(existingUri);
                        ContentResolver resolver = getContext().getContentResolver();
                        try (OutputStream os = resolver.openOutputStream(parsed, "rwt")) {
                            if (os != null) {
                                os.write(bytes);
                                os.flush();
                                resolver.notifyChange(parsed, null);
                                if (existingPath != null && !existingPath.isEmpty()) {
                                    MediaScannerConnection.scanFile(
                                        getContext(),
                                        new String[] { existingPath },
                                        null,
                                        null
                                    );
                                }
                                JSObject res = new JSObject();
                                res.put("saved", true);
                                res.put("path", existingPath != null ? existingPath : "");
                                res.put("uri", existingUri);
                                res.put("size", bytes.length);
                                res.put("modifiedAt", System.currentTimeMillis());
                                scheduleDeviceChangeNotification();
                                call.resolve(res);
                                return;
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
                if (overwriteOnly) {
                    boolean needsAllFiles = Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager();
                    JSObject res = new JSObject();
                    res.put("saved", false);
                    res.put("needsAllFilesAccess", needsAllFiles);
                    res.put("error", needsAllFiles
                        ? "Autorisation « Tous les fichiers » requise pour modifier ce fichier audio."
                        : ("Impossible de modifier ce fichier audio : " + directEx.getMessage()));
                    call.resolve(res);
                    return;
                }
                // Scoped Storage fallback on Android 10+ (no MANAGE_EXTERNAL_STORAGE required)
                if (Build.VERSION.SDK_INT >= 29) {
                    try {
                        String fileName = (name != null && !name.isEmpty())
                            ? name
                            : (existingPath != null ? new File(existingPath).getName() : ("pivot_" + System.currentTimeMillis()));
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
                                    os.flush();
                                }
                            }
                            JSObject res = new JSObject();
                            res.put("saved", true);
                            res.put("path", "");
                            res.put("uri", inserted.toString());
                            res.put("size", bytes.length);
                            res.put("modifiedAt", System.currentTimeMillis());
                            resolver.notifyChange(inserted, null);
                            scheduleDeviceChangeNotification();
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

    private void removeMediaStoreEntryForPath(String absPath) {
        if (absPath == null || absPath.isEmpty()) return;
        ContentResolver resolver = getContext().getContentResolver();
        List<Uri> collections = new ArrayList<>();
        collections.add(MediaStore.Files.getContentUri("external"));
        collections.add(MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
        collections.add(MediaStore.Video.Media.EXTERNAL_CONTENT_URI);
        collections.add(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI);
        if (Build.VERSION.SDK_INT >= 29) {
            collections.add(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
        }
        String[] args = new String[] { absPath };
        for (Uri col : collections) {
            try {
                resolver.delete(col, MediaStore.MediaColumns.DATA + "=?", args);
            } catch (Exception ignored) {
            }
        }
    }

    private boolean deleteFileOrDirRecursive(File target, List<String> scannedPaths) {
        if (target == null || !target.exists()) return false;
        boolean wasFile = target.isFile();
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteFileOrDirRecursive(child, scannedPaths);
                }
            }
        }
        String p = target.getAbsolutePath();
        boolean ok = target.delete();
        if (ok) {
            if (wasFile) {
                removeMediaStoreEntryForPath(p);
            }
            if (scannedPaths != null) {
                scannedPaths.add(p);
            }
        }
        return ok;
    }

    private void copySingleStreamToFile(InputStream in, File destFile) throws Exception {
        try (InputStream srcIn = in; FileOutputStream dstOut = new FileOutputStream(destFile)) {
            byte[] buf = new byte[32768];
            int read;
            while ((read = srcIn.read(buf)) != -1) {
                dstOut.write(buf, 0, read);
            }
            dstOut.flush();
        }
    }

    private boolean copyFileOrDirRecursive(File src, File dest, List<String> scannedPaths) {
        try {
            if (src.isDirectory()) {
                if (!dest.exists() && !dest.mkdirs()) {
                    return false;
                }
                File[] children = src.listFiles();
                if (children != null) {
                    for (File child : children) {
                        File childDest = new File(dest, child.getName());
                        if (!copyFileOrDirRecursive(child, childDest, scannedPaths)) {
                            return false;
                        }
                    }
                }
                return true;
            }
            if (dest.getParentFile() != null && !dest.getParentFile().exists()) {
                dest.getParentFile().mkdirs();
            }
            copySingleStreamToFile(new FileInputStream(src), dest);
            if (dest.exists() && scannedPaths != null) {
                scannedPaths.add(dest.getAbsolutePath());
                return true;
            }
            return dest.exists();
        } catch (Exception ex) {
            return false;
        }
    }

    private boolean copySafDirectoryRecursive(Uri treeUri, String parentDocId, File destDir, List<String> scannedPaths) {
        if (treeUri == null || parentDocId == null || parentDocId.isEmpty() || destDir == null) {
            return false;
        }
        try {
            if (!destDir.exists() && !destDir.mkdirs()) {
                return false;
            }
            ContentResolver resolver = getContext().getContentResolver();
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
            String[] projection = new String[] {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
            };
            List<String[]> childEntries = new ArrayList<>();
            try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
                if (cursor != null) {
                    int idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                    int nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                    int mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                    while (cursor.moveToNext()) {
                        String docId = idCol >= 0 ? cursor.getString(idCol) : null;
                        String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                        String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                        if (docId == null || docId.isEmpty() || name == null || name.isEmpty()) continue;
                        childEntries.add(new String[] { docId, name, mime != null ? mime : "" });
                    }
                }
            }
            for (String[] entry : childEntries) {
                String childDocId = entry[0];
                String rawName = entry[1];
                String childMime = entry[2];
                String safeName = rawName.replace("/", "_").replace("\\\\", "_").trim();
                if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) continue;
                File childDest = new File(destDir, safeName);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(childMime)) {
                    if (!copySafDirectoryRecursive(treeUri, childDocId, childDest, scannedPaths)) {
                        return false;
                    }
                } else {
                    if (childDest.getParentFile() != null && !childDest.getParentFile().exists()) {
                        childDest.getParentFile().mkdirs();
                    }
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childDocId);
                    InputStream in = resolver.openInputStream(docUri);
                    if (in == null) {
                        return false;
                    }
                    copySingleStreamToFile(in, childDest);
                    if (!childDest.exists()) {
                        return false;
                    }
                    if (scannedPaths != null) {
                        scannedPaths.add(childDest.getAbsolutePath());
                    }
                }
            }
            return true;
        } catch (SecurityException secEx) {
            throw secEx;
        } catch (Exception ex) {
            return false;
        }
    }

    @PluginMethod
    public void deleteDeviceFile(PluginCall call) {
        String path = call.getString("path");
        String uriStr = call.getString("uri");
        new Thread(() -> {
            boolean deleted = false;
            boolean needsAllFilesAccess = false;
            boolean fileAlreadyMissing = false;
            boolean canVerifyExistence = Build.VERSION.SDK_INT < 29
                || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager());
            List<String> scannedPaths = new ArrayList<>();
            if (path != null && !path.isEmpty()) {
                try {
                    File f = new File(path);
                    if (f.exists()) {
                        deleted = deleteFileOrDirRecursive(f, scannedPaths);
                    } else if (canVerifyExistence) {
                        fileAlreadyMissing = true;
                        deleted = true;
                    }
                } catch (Exception ignored) {
                }
            }
            if ((!deleted || fileAlreadyMissing) && uriStr != null && !uriStr.isEmpty() && uriStr.startsWith("content://")) {
                Uri parsedUri = Uri.parse(uriStr);
                try {
                    if (DocumentsContract.isDocumentUri(getContext(), parsedUri)) {
                        boolean docDel = DocumentsContract.deleteDocument(getContext().getContentResolver(), parsedUri);
                        if (docDel) deleted = true;
                    }
                } catch (Exception ignored) {
                }
                if (!deleted || fileAlreadyMissing) {
                    try {
                        int count = getContext().getContentResolver().delete(parsedUri, null, null);
                        if (count > 0) deleted = true;
                    } catch (SecurityException secEx) {
                        if (!fileAlreadyMissing && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                            needsAllFilesAccess = true;
                        }
                    } catch (Exception ignored) {
                    }
                }
            }
            if (path != null && !path.isEmpty() && (deleted || fileAlreadyMissing)) {
                removeMediaStoreEntryForPath(path);
            }
            if (!deleted && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                needsAllFilesAccess = true;
            }
            if (path != null && !path.isEmpty() && scannedPaths.isEmpty()) {
                scannedPaths.add(path);
            }
            if (!scannedPaths.isEmpty()) {
                MediaScannerConnection.scanFile(getContext(), scannedPaths.toArray(new String[0]), null, null);
            }
            JSObject res = new JSObject();
            res.put("deleted", deleted);
            res.put("needsAllFilesAccess", needsAllFilesAccess);
            call.resolve(res);
        }).start();
    }

    private File resolveUniqueDestFile(File targetDir, String desiredName) {
        return resolveUniqueDestPath(targetDir, desiredName, false);
    }

    private File resolveUniqueDestPath(File targetDir, String desiredName, boolean isDirectory) {
        String safeName = (desiredName == null || desiredName.trim().isEmpty())
            ? (isDirectory ? "dossier" : "fichier")
            : desiredName.replace("/", "_").replace("\\\\", "_").trim();
        File candidate = new File(targetDir, safeName);
        if (!candidate.exists()) {
            return candidate;
        }
        int dot = isDirectory ? -1 : safeName.lastIndexOf('.');
        String stem = dot > 0 ? safeName.substring(0, dot) : safeName;
        String ext = dot > 0 ? safeName.substring(dot) : "";
        for (int i = 1; i < 500; i++) {
            File alt = new File(targetDir, stem + " (" + i + ")" + ext);
            if (!alt.exists()) {
                return alt;
            }
        }
        return new File(targetDir, stem + "_" + System.currentTimeMillis() + ext);
    }

    @PluginMethod
    public void getDeviceStorageRoots(PluginCall call) {
        new Thread(() -> {
            try {
                JSArray rootsArr = new JSArray();
                List<File> volumes = collectAllStorageRoots();
                File primary = Environment.getExternalStorageDirectory();
                String primaryPath = primary != null ? primary.getAbsolutePath() : "";
                int idx = 0;
                for (File vol : volumes) {
                    long totalBytes = 0;
                    long freeBytes = 0;
                    try {
                        StatFs stat = new StatFs(vol.getAbsolutePath());
                        totalBytes = stat.getTotalBytes();
                        freeBytes = stat.getAvailableBytes();
                    } catch (Exception ignored) {
                    }
                    boolean isPrimary = vol.getAbsolutePath().equals(primaryPath);
                    JSObject row = new JSObject();
                    row.put("id", "vol-" + idx++);
                    row.put("label", resolveStorageVolumeLabel(vol, isPrimary));
                    row.put("path", vol.getAbsolutePath());
                    row.put("kind", isPrimary ? "internal" : "external");
                    row.put("totalBytes", totalBytes);
                    row.put("freeBytes", freeBytes);
                    rootsArr.put(row);
                }

                JSArray safArr = new JSArray();
                try {
                    List<UriPermission> persisted = getContext().getContentResolver().getPersistedUriPermissions();
                    for (UriPermission perm : persisted) {
                        if (!perm.isReadPermission()) continue;
                        Uri treeUri = perm.getUri();
                        String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                        JSObject s = new JSObject();
                        s.put("uri", treeUri.toString());
                        s.put("documentId", rootDocId);
                        s.put("label", extractFolderNameFromTreeId(rootDocId));
                        safArr.put(s);
                    }
                } catch (Exception ignored) {
                }

                boolean allFilesAccess = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager();
                JSObject res = new JSObject();
                res.put("roots", rootsArr);
                res.put("safTrees", safArr);
                res.put("allFilesAccess", allFilesAccess);
                res.put("persistedTrees", getPersistedSafTreesCount());
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Impossible de lister les volumes du mobile : " + ex.getMessage());
            }
        }).start();
    }

    private File resolveRootVolumeForDir(File dir) {
        File primary = Environment.getExternalStorageDirectory();
        if (dir == null) return primary;
        String abs = dir.getAbsolutePath();
        List<File> roots = collectAllStorageRoots();
        File best = null;
        for (File r : roots) {
            String rp = r.getAbsolutePath();
            if (abs.equals(rp) || abs.startsWith(rp + "/")) {
                if (best == null || rp.length() > best.getAbsolutePath().length()) {
                    best = r;
                }
            }
        }
        return best != null ? best : primary;
    }

    private void queryMediaStoreDirectoryFallback(
        File targetDir,
        File rootVol,
        Map<String, int[]> outSubFolderCounts,
        List<JSObject> outExtraFiles,
        Set<String> seenFileKeys
    ) {
        if (targetDir == null || rootVol == null) return;
        String rootAbs = rootVol.getAbsolutePath().replaceAll("/+$", "");
        String targetAbs = targetDir.getAbsolutePath().replaceAll("/+$", "");
        String relTarget = "";
        if (targetAbs.equals(rootAbs)) {
            relTarget = "";
        } else if (targetAbs.startsWith(rootAbs + "/")) {
            relTarget = targetAbs.substring(rootAbs.length() + 1);
        } else {
            return;
        }
        String relTargetLower = relTarget.toLowerCase(Locale.ROOT);
        ContentResolver resolver = getContext().getContentResolver();
        List<Uri> collections = new ArrayList<>();
        collections.add(MediaStore.Files.getContentUri("external"));
        if (Build.VERSION.SDK_INT >= 29) {
            collections.add(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
        }
        String[] projection = Build.VERSION.SDK_INT >= 30
            ? new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.IS_TRASHED,
                MediaStore.MediaColumns.IS_PENDING
            }
            : Build.VERSION.SDK_INT >= 29
            ? new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.IS_PENDING
            }
            : new String[] {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.DATE_MODIFIED
            };
        boolean canVerifyExistence = Build.VERSION.SDK_INT < 29
            || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager());

        for (Uri colUri : collections) {
            try (Cursor cursor = resolver.query(colUri, projection, null, null, null)) {
                if (cursor == null) continue;
                int idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
                int nameCol = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
                int dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
                int relCol = Build.VERSION.SDK_INT >= 29
                    ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                    : -1;
                int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
                int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
                int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
                int trashedCol = Build.VERSION.SDK_INT >= 30
                    ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_TRASHED)
                    : -1;
                int pendingCol = Build.VERSION.SDK_INT >= 29
                    ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_PENDING)
                    : -1;

                while (cursor.moveToNext()) {
                    if (trashedCol >= 0 && cursor.getInt(trashedCol) != 0) continue;
                    if (pendingCol >= 0 && cursor.getInt(pendingCol) != 0) continue;
                    String dataPath = dataCol >= 0 ? cursor.getString(dataCol) : null;
                    if (dataPath != null && !dataPath.isEmpty()) {
                        if (!dataPath.startsWith(rootAbs + "/")) continue;
                        if (canVerifyExistence && !new File(dataPath).exists()) continue;
                    }
                    String relDir = relCol >= 0 ? cursor.getString(relCol) : null;
                    if (relDir != null) {
                        relDir = relDir.replace('\\\\', '/').replaceAll("^/+|/+$", "");
                    }
                    if ((relDir == null || relDir.isEmpty()) && dataPath != null && dataPath.startsWith(rootAbs + "/")) {
                        File parentF = new File(dataPath).getParentFile();
                        String pAbs = parentF != null ? parentF.getAbsolutePath().replaceAll("/+$", "") : "";
                        if (pAbs.equals(rootAbs)) {
                            relDir = "";
                        } else if (pAbs.startsWith(rootAbs + "/")) {
                            relDir = pAbs.substring(rootAbs.length() + 1);
                        }
                    }
                    if (relDir == null) continue;
                    String relDirLower = relDir.toLowerCase(Locale.ROOT);

                    if (relTargetLower.isEmpty()) {
                        if (!relDir.isEmpty()) {
                            int slash = relDir.indexOf('/');
                            String seg = slash >= 0 ? relDir.substring(0, slash) : relDir;
                            if (!seg.isEmpty() && !seg.startsWith(".") && outSubFolderCounts != null) {
                                int[] cnt = outSubFolderCounts.get(seg);
                                if (cnt == null) {
                                    cnt = new int[] { 0, 0 };
                                    outSubFolderCounts.put(seg, cnt);
                                }
                                if (slash >= 0) cnt[0]++;
                                else cnt[1]++;
                            }
                            continue;
                        }
                    } else if (relDirLower.startsWith(relTargetLower + "/")) {
                        String rem = relDir.substring(relTarget.length() + 1);
                        int slash = rem.indexOf('/');
                        String seg = slash >= 0 ? rem.substring(0, slash) : rem;
                        if (!seg.isEmpty() && !seg.startsWith(".") && outSubFolderCounts != null) {
                            int[] cnt = outSubFolderCounts.get(seg);
                            if (cnt == null) {
                                cnt = new int[] { 0, 0 };
                                outSubFolderCounts.put(seg, cnt);
                            }
                            if (slash >= 0) cnt[0]++;
                            else cnt[1]++;
                        }
                        continue;
                    } else if (!relDirLower.equals(relTargetLower)) {
                        continue;
                    }

                    if (outExtraFiles == null) continue;
                    String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                    if ((name == null || name.isEmpty()) && dataPath != null) {
                        name = new File(dataPath).getName();
                    }
                    if (name == null || name.isEmpty() || name.startsWith(".") || name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;

                    long id = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                    long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                    long modSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                    String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                    Uri itemUri = id > 0 ? ContentUris.withAppendedId(colUri, id) : null;
                    String fPath = (dataPath != null && !dataPath.isEmpty())
                        ? dataPath
                        : (targetAbs + "/" + name);
                    String nameKey = name.toLowerCase(Locale.ROOT);
                    if (seenFileKeys != null && (seenFileKeys.contains(fPath) || seenFileKeys.contains(nameKey))) {
                        continue;
                    }
                    if (seenFileKeys != null) {
                        seenFileKeys.add(fPath);
                        seenFileKeys.add(nameKey);
                    }
                    JSObject item = new JSObject();
                    item.put("id", "device-" + fPath.hashCode() + "-" + name);
                    item.put("name", name);
                    item.put("path", fPath);
                    item.put("uri", itemUri != null ? itemUri.toString() : "");
                    item.put("kind", detectKind(name, mime));
                    item.put("size", size);
                    item.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                    item.put("modifiedAt", modSec > 0 ? modSec * 1000L : System.currentTimeMillis());
                    item.put("parentFolder", targetDir.getName());
                    outExtraFiles.add(item);
                }
            } catch (Exception ignored) {
            }
        }
    }

    @PluginMethod
    public void listDeviceDirectoryContents(PluginCall call) {
        String requestedPath = call.getString("dirPath", "");
        String safTreeUriStr = call.getString("safTreeUri", "");
        String safDocId = call.getString("documentId", "");
        new Thread(() -> {
            try {
                boolean allFilesAccess = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager();

                if (safTreeUriStr != null && !safTreeUriStr.trim().isEmpty()) {
                    Uri treeUri = Uri.parse(safTreeUriStr);
                    String targetDocId = (safDocId != null && !safDocId.isEmpty())
                        ? safDocId
                        : DocumentsContract.getTreeDocumentId(treeUri);
                    Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, targetDocId);
                    String[] projection = new String[] {
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE,
                        DocumentsContract.Document.COLUMN_SIZE,
                        DocumentsContract.Document.COLUMN_LAST_MODIFIED
                    };
                    JSArray dirArr = new JSArray();
                    JSArray fileArr = new JSArray();
                    try (Cursor cursor = getContext().getContentResolver().query(childrenUri, projection, null, null, null)) {
                        if (cursor != null) {
                            int idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
                            int nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                            int mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE);
                            int sizeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE);
                            int modCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                            while (cursor.moveToNext()) {
                                String docId = idCol >= 0 ? cursor.getString(idCol) : null;
                                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                                if (docId == null || name == null || name.isEmpty() || name.startsWith(".")) continue;
                                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                    JSObject dObj = new JSObject();
                                    dObj.put("name", name);
                                    dObj.put("path", "");
                                    dObj.put("uri", docUri.toString());
                                    dObj.put("safTreeUri", safTreeUriStr);
                                    dObj.put("documentId", docId);
                                    dObj.put("childDirCount", 0);
                                    dObj.put("fileCount", 0);
                                    dirArr.put(dObj);
                                } else {
                                    if (name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                                    long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                                    long modifiedAt = modCol >= 0 ? cursor.getLong(modCol) : System.currentTimeMillis();
                                    JSObject fObj = new JSObject();
                                    fObj.put("id", "device-" + docUri.toString().hashCode() + "-" + name);
                                    fObj.put("name", name);
                                    fObj.put("path", "");
                                    fObj.put("uri", docUri.toString());
                                    fObj.put("kind", detectKind(name, mime));
                                    fObj.put("size", size);
                                    fObj.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                                    fObj.put("modifiedAt", modifiedAt > 0 ? modifiedAt : System.currentTimeMillis());
                                    fObj.put("parentFolder", extractFolderNameFromTreeId(targetDocId));
                                    fileArr.put(fObj);
                                }
                            }
                        }
                    }
                    JSObject res = new JSObject();
                    res.put("rootPath", safTreeUriStr);
                    res.put("currentPath", targetDocId);
                    res.put("parentPath", "");
                    res.put("allFilesAccess", allFilesAccess);
                    res.put("directories", dirArr);
                    res.put("files", fileArr);
                    call.resolve(res);
                    return;
                }

                File primaryRoot = Environment.getExternalStorageDirectory();
                File targetDir = (requestedPath == null || requestedPath.trim().isEmpty())
                    ? primaryRoot
                    : new File(requestedPath);

                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    targetDir = primaryRoot;
                }

                File rootVol = resolveRootVolumeForDir(targetDir);
                String rootVolPath = rootVol.getAbsolutePath();
                String currentPath = targetDir.getAbsolutePath();
                String parentPath = "";
                File p = targetDir.getParentFile();
                if (!currentPath.equals(rootVolPath) && p != null && p.exists() && p.canRead() && !currentPath.equals("/")) {
                    parentPath = p.getAbsolutePath();
                }

                File[] children = targetDir.listFiles();
                List<File> dirs = new ArrayList<>();
                List<File> fileList = new ArrayList<>();
                Set<String> seenDirNames = new HashSet<>();
                Set<String> seenFileKeys = new HashSet<>();
                if (children != null) {
                    for (File child : children) {
                        String name = child.getName();
                        if (name == null || name.equals(".") || name.equals("..") || name.startsWith(".")) continue;
                        if (child.isDirectory()) {
                            dirs.add(child);
                            seenDirNames.add(name.toLowerCase(Locale.ROOT));
                        } else if (child.isFile()) {
                            if (name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                            fileList.add(child);
                            seenFileKeys.add(child.getAbsolutePath());
                            seenFileKeys.add(name.toLowerCase(Locale.ROOT));
                        }
                    }
                } else if (currentPath.equals(rootVolPath)) {
                    String[] known = new String[] { "Download", "Documents", "DCIM", "Pictures", "Movies", "Music", "Alarms", "Podcasts", "Ringtones", "Recordings" };
                    for (String k : known) {
                        File kf = new File(rootVol, k);
                        if (kf.exists() && kf.isDirectory()) {
                            dirs.add(kf);
                            seenDirNames.add(k.toLowerCase(Locale.ROOT));
                        }
                    }
                }

                Map<String, int[]> mediaSubCounts = new LinkedHashMap<>();
                List<JSObject> mediaExtraFiles = new ArrayList<>();
                queryMediaStoreDirectoryFallback(targetDir, rootVol, mediaSubCounts, mediaExtraFiles, seenFileKeys);
                for (String subName : mediaSubCounts.keySet()) {
                    if (!seenDirNames.contains(subName.toLowerCase(Locale.ROOT))) {
                        dirs.add(new File(targetDir, subName));
                        seenDirNames.add(subName.toLowerCase(Locale.ROOT));
                    }
                }

                Collections.sort(dirs, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
                Collections.sort(fileList, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));

                JSArray dirArr = new JSArray();
                for (File d : dirs) {
                    int childDirCount = 0;
                    int fileCount = 0;
                    File[] sub = d.listFiles();
                    if (sub != null) {
                        for (File s : sub) {
                            String sn = s.getName();
                            if (sn == null || sn.equals(".") || sn.equals("..") || sn.startsWith(".")) continue;
                            if (s.isDirectory()) childDirCount++;
                            else if (!sn.toLowerCase(Locale.ROOT).endsWith(".ini")) fileCount++;
                        }
                    } else {
                        int[] mCounts = mediaSubCounts.get(d.getName());
                        if (mCounts != null) {
                            childDirCount = mCounts[0] > 0 ? 1 : 0;
                            fileCount = mCounts[1];
                        }
                    }
                    JSObject item = new JSObject();
                    item.put("name", d.getName());
                    item.put("path", d.getAbsolutePath());
                    item.put("childDirCount", childDirCount);
                    item.put("fileCount", fileCount);
                    dirArr.put(item);
                }

                JSArray fileArr = new JSArray();
                String parentFolderName = targetDir.getName();
                for (File f : fileList) {
                    String fPath = f.getAbsolutePath();
                    String fname = f.getName();
                    JSObject item = new JSObject();
                    item.put("id", "device-" + fPath.hashCode() + "-" + fname);
                    item.put("name", fname);
                    item.put("path", fPath);
                    item.put("uri", Uri.fromFile(f).toString());
                    item.put("kind", detectKind(fname, ""));
                    item.put("size", f.length());
                    item.put("mimeType", guessMimeType(fname));
                    item.put("modifiedAt", f.lastModified());
                    item.put("parentFolder", parentFolderName);
                    fileArr.put(item);
                }
                for (JSObject mf : mediaExtraFiles) {
                    fileArr.put(mf);
                }

                JSObject res = new JSObject();
                res.put("rootPath", rootVolPath);
                res.put("currentPath", currentPath);
                res.put("parentPath", parentPath);
                res.put("allFilesAccess", allFilesAccess);
                res.put("directories", dirArr);
                res.put("files", fileArr);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Impossible de lire ce dossier du mobile : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void renameDeviceFile(PluginCall call) {
        String rawPath = call.getString("path");
        String uriStr = call.getString("uri");
        String newNameRaw = call.getString("newName");
        if (newNameRaw == null || newNameRaw.trim().isEmpty()) {
            call.reject("Nouveau nom requis.");
            return;
        }
        StringBuilder sb = new StringBuilder(newNameRaw.length());
        boolean lastWasSpace = false;
        for (int i = 0; i < newNameRaw.length(); i++) {
            char ch = newNameRaw.charAt(i);
            boolean invalid = ch < 32
                || ch == '\\\\'
                || ch == '/'
                || ch == ':'
                || ch == '*'
                || ch == '?'
                || ch == '"'
                || ch == '<'
                || ch == '>'
                || ch == '|';
            if (invalid || Character.isWhitespace(ch)) {
                if (!lastWasSpace && sb.length() > 0) {
                    sb.append(' ');
                    lastWasSpace = true;
                }
            } else {
                sb.append(ch);
                lastWasSpace = false;
            }
        }
        String newName = sb.toString().trim();
        while (newName.endsWith(".")) {
            newName = newName.substring(0, newName.length() - 1).trim();
        }
        if (newName.isEmpty() || ".".equals(newName) || "..".equals(newName)) {
            call.reject("Nom de fichier invalide.");
            return;
        }
        final String safeNewName = newName;
        new Thread(() -> {
            try {
                String path = rawPath;
                if (rawPath != null && rawPath.startsWith("file://")) {
                    try {
                        String parsedPath = Uri.parse(rawPath).getPath();
                        if (parsedPath != null && !parsedPath.isEmpty()) {
                            path = parsedPath;
                        }
                    } catch (Throwable ignored) {
                    }
                }
                Context ctx = getContext();
                if (ctx == null) {
                    call.reject("Contexte Android indisponible pour renommer.");
                    return;
                }
                boolean renamed = false;
                String newPath = "";
                String newUri = "";
                if (path != null && !path.isEmpty()) {
                    File src = new File(path);
                    File parentDir = src.getParentFile();
                    if (src.exists() && parentDir != null) {
                        if (safeNewName.equals(src.getName())) {
                            JSObject sameRes = new JSObject();
                            sameRes.put("renamed", true);
                            sameRes.put("newPath", src.getAbsolutePath());
                            sameRes.put("newUri", uriStr != null && !uriStr.isEmpty() ? uriStr : Uri.fromFile(src).toString());
                            sameRes.put("needsAllFilesAccess", false);
                            call.resolve(sameRes);
                            return;
                        }
                        File dst = new File(parentDir, safeNewName);
                        boolean isCaseOnlyRename = safeNewName.equalsIgnoreCase(src.getName());
                        if (!isCaseOnlyRename && dst.exists()) {
                            call.reject("Un élément portant déjà ce nom existe dans ce dossier.");
                            return;
                        }
                        if (isCaseOnlyRename) {
                            File tmp = new File(parentDir, ".pivot_ren_" + System.currentTimeMillis() + "_" + safeNewName);
                            if (src.renameTo(tmp)) {
                                if (tmp.renameTo(dst)) {
                                    renamed = true;
                                } else {
                                    tmp.renameTo(src);
                                }
                            }
                        } else {
                            renamed = src.renameTo(dst);
                        }
                        if (renamed) {
                            newPath = dst.getAbsolutePath();
                            newUri = Uri.fromFile(dst).toString();
                            try {
                                MediaScannerConnection.scanFile(
                                    ctx,
                                    new String[] { src.getAbsolutePath(), dst.getAbsolutePath() },
                                    null,
                                    null
                                );
                            } catch (Throwable ignored) {
                            }
                        }
                    }
                }
                if (!renamed && uriStr != null && uriStr.startsWith("content://")) {
                    Uri parsed = null;
                    try {
                        parsed = Uri.parse(uriStr);
                    } catch (Throwable ignored) {
                    }
                    if (parsed != null) {
                        try {
                            if (DocumentsContract.isDocumentUri(ctx, parsed)) {
                                Uri resUri = DocumentsContract.renameDocument(ctx.getContentResolver(), parsed, safeNewName);
                                if (resUri != null) {
                                    renamed = true;
                                    newUri = resUri.toString();
                                }
                            }
                        } catch (Throwable ignored) {
                        }
                        if (!renamed && uriStr.startsWith("content://media/")) {
                            try {
                                ContentValues values = new ContentValues();
                                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeNewName);
                                int updatedRows = ctx.getContentResolver().update(parsed, values, null, null);
                                if (updatedRows > 0) {
                                    renamed = true;
                                    newUri = uriStr;
                                    if (path != null && !path.isEmpty()) {
                                        File oldFile = new File(path);
                                        if (oldFile.getParentFile() != null) {
                                            newPath = new File(oldFile.getParentFile(), safeNewName).getAbsolutePath();
                                        }
                                    }
                                    try {
                                        if (!newPath.isEmpty()) {
                                            MediaScannerConnection.scanFile(
                                                ctx,
                                                new String[] { path != null ? path : "", newPath },
                                                null,
                                                null
                                            );
                                        }
                                    } catch (Throwable ignored) {
                                    }
                                }
                            } catch (Throwable ignored) {
                            }
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("renamed", renamed);
                res.put("newPath", newPath);
                res.put("newUri", newUri);
                res.put("needsAllFilesAccess", !renamed && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
                call.resolve(res);
            } catch (Throwable ex) {
                String msg = ex.getMessage();
                call.reject("Impossible de renommer sur le mobile : " + (msg != null && !msg.isEmpty() ? msg : ex.getClass().getSimpleName()));
            }
        }).start();
    }

    @PluginMethod
    public void listDeviceDirectories(PluginCall call) {
        String requestedPath = call.getString("parentPath", "");
        new Thread(() -> {
            try {
                File primary = Environment.getExternalStorageDirectory();
                File targetDir = (requestedPath == null || requestedPath.trim().isEmpty())
                    ? primary
                    : new File(requestedPath);

                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    targetDir = primary;
                }

                File root = resolveRootVolumeForDir(targetDir);
                String rootPath = root.getAbsolutePath();
                String currentPath = targetDir.getAbsolutePath();
                String parentPath = "";
                File p = targetDir.getParentFile();
                if (!currentPath.equals(rootPath) && p != null && p.exists() && p.canRead() && !currentPath.equals("/")) {
                    parentPath = p.getAbsolutePath();
                }

                File[] children = targetDir.listFiles();
                List<File> dirs = new ArrayList<>();
                Set<String> seenDirNames = new HashSet<>();
                if (children != null) {
                    for (File child : children) {
                        if (!child.isDirectory()) continue;
                        String name = child.getName();
                        if (name == null || name.equals(".") || name.equals("..") || name.startsWith(".")) continue;
                        dirs.add(child);
                        seenDirNames.add(name.toLowerCase(Locale.ROOT));
                    }
                } else if (currentPath.equals(rootPath)) {
                    String[] known = new String[] { "Download", "Documents", "DCIM", "Pictures", "Movies", "Music", "Alarms", "Podcasts", "Ringtones", "Recordings" };
                    for (String k : known) {
                        File kf = new File(root, k);
                        if (kf.exists() && kf.isDirectory()) {
                            dirs.add(kf);
                            seenDirNames.add(k.toLowerCase(Locale.ROOT));
                        }
                    }
                }

                Map<String, int[]> mediaSubCounts = new LinkedHashMap<>();
                queryMediaStoreDirectoryFallback(targetDir, root, mediaSubCounts, null, null);
                for (String subName : mediaSubCounts.keySet()) {
                    if (!seenDirNames.contains(subName.toLowerCase(Locale.ROOT))) {
                        dirs.add(new File(targetDir, subName));
                        seenDirNames.add(subName.toLowerCase(Locale.ROOT));
                    }
                }

                Collections.sort(dirs, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));

                JSArray array = new JSArray();
                for (File d : dirs) {
                    int childDirCount = 0;
                    int fileCount = 0;
                    File[] sub = d.listFiles();
                    if (sub != null) {
                        for (File s : sub) {
                            String sn = s.getName();
                            if (sn == null || sn.equals(".") || sn.equals("..") || sn.startsWith(".")) continue;
                            if (s.isDirectory()) childDirCount++;
                            else if (!sn.toLowerCase(Locale.ROOT).endsWith(".ini")) fileCount++;
                        }
                    } else {
                        int[] mCounts = mediaSubCounts.get(d.getName());
                        if (mCounts != null) {
                            childDirCount = mCounts[0] > 0 ? 1 : 0;
                            fileCount = mCounts[1];
                        }
                    }
                    JSObject item = new JSObject();
                    item.put("name", d.getName());
                    item.put("path", d.getAbsolutePath());
                    item.put("childDirCount", childDirCount);
                    item.put("fileCount", fileCount);
                    array.put(item);
                }

                boolean allFilesAccess = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager();
                JSObject res = new JSObject();
                res.put("rootPath", rootPath);
                res.put("currentPath", currentPath);
                res.put("parentPath", parentPath);
                res.put("allFilesAccess", allFilesAccess);
                res.put("directories", array);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Impossible de lister les dossiers du mobile : " + ex.getMessage());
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
        new Thread(() -> {
            try {
                File root = Environment.getExternalStorageDirectory();
                File parentDir = (parentPath == null || parentPath.trim().isEmpty())
                    ? root
                    : new File(parentPath);
                if (!parentDir.exists()) {
                    parentDir.mkdirs();
                }
                String cleanName = rawName.replace("/", "_").replace("\\\\", "_").trim();
                File newDir = new File(parentDir, cleanName);
                boolean ok = newDir.exists() ? newDir.isDirectory() : newDir.mkdirs();
                if (!ok) {
                    boolean needsAllFiles = Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager();
                    JSObject fail = new JSObject();
                    fail.put("created", false);
                    fail.put("needsAllFilesAccess", needsAllFiles);
                    call.resolve(fail);
                    return;
                }
                JSObject res = new JSObject();
                res.put("created", true);
                res.put("name", newDir.getName());
                res.put("path", newDir.getAbsolutePath());
                res.put("needsAllFilesAccess", false);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Impossible de créer le dossier : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void moveDeviceFile(PluginCall call) {
        String sourcePath = call.getString("sourcePath");
        String sourceUri = call.getString("sourceUri");
        String targetDirPath = call.getString("targetDirPath");
        String fileName = call.getString("fileName");

        if (targetDirPath == null || targetDirPath.trim().isEmpty()) {
            call.reject("Dossier de destination requis.");
            return;
        }

        new Thread(() -> {
            boolean needsAllFilesAccess = false;
            try {
                File targetDir = new File(targetDirPath);
                if (!targetDir.exists()) {
                    targetDir.mkdirs();
                }
                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                    JSObject fail = new JSObject();
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    call.resolve(fail);
                    return;
                }

                File sourceFile = (sourcePath != null && !sourcePath.isEmpty())
                    ? new File(sourcePath)
                    : null;

                String desiredName = (fileName != null && !fileName.trim().isEmpty())
                    ? fileName.trim()
                    : (sourceFile != null ? sourceFile.getName() : "fichier");

                if (sourceFile != null && sourceFile.exists()) {
                    File currentParent = sourceFile.getParentFile();
                    if (currentParent != null) {
                        String curParentPath = currentParent.getAbsolutePath();
                        String tgtDirPath = targetDir.getAbsolutePath();
                        try {
                            curParentPath = currentParent.getCanonicalPath();
                            tgtDirPath = targetDir.getCanonicalPath();
                        } catch (Exception ignored) {
                        }
                        if (curParentPath.equals(tgtDirPath)) {
                            JSObject same = new JSObject();
                            same.put("moved", true);
                            same.put("newPath", sourceFile.getAbsolutePath());
                            same.put("newUri", Uri.fromFile(sourceFile).toString());
                            same.put("parentFolderName", targetDir.getName());
                            same.put("modifiedAt", sourceFile.lastModified());
                            call.resolve(same);
                            return;
                        }
                    }
                }

                File destFile = resolveUniqueDestFile(targetDir, desiredName);

                // 1. Try fast atomic File.renameTo when moving on same filesystem
                if (sourceFile != null && sourceFile.exists() && sourceFile.renameTo(destFile)) {
                    removeMediaStoreEntryForPath(sourceFile.getAbsolutePath());
                    MediaScannerConnection.scanFile(
                        getContext(),
                        new String[] { sourceFile.getAbsolutePath(), destFile.getAbsolutePath() },
                        null,
                        null
                    );
                    JSObject res = new JSObject();
                    res.put("moved", true);
                    res.put("newPath", destFile.getAbsolutePath());
                    res.put("newUri", Uri.fromFile(destFile).toString());
                    res.put("parentFolderName", targetDir.getName());
                    res.put("modifiedAt", destFile.lastModified());
                    call.resolve(res);
                    return;
                }

                // 2. Stream copy + verified source delete fallback
                InputStream in = null;
                if (sourceUri != null && !sourceUri.isEmpty() && sourceUri.startsWith("content://")) {
                    try {
                        in = getContext().getContentResolver().openInputStream(Uri.parse(sourceUri));
                    } catch (Exception ignored) {
                    }
                }
                if (in == null && sourceFile != null && sourceFile.exists() && sourceFile.canRead()) {
                    in = new FileInputStream(sourceFile);
                }
                if (in == null) {
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                    JSObject fail = new JSObject();
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    call.resolve(fail);
                    return;
                }

                boolean copyOk = false;
                try (InputStream srcIn = in; FileOutputStream dstOut = new FileOutputStream(destFile)) {
                    byte[] buf = new byte[32768];
                    int read;
                    while ((read = srcIn.read(buf)) != -1) {
                        dstOut.write(buf, 0, read);
                    }
                    dstOut.flush();
                    copyOk = true;
                } catch (SecurityException secEx) {
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                } catch (Exception copyEx) {
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                }

                if (!copyOk || !destFile.exists()) {
                    if (destFile.exists()) {
                        destFile.delete();
                    }
                    JSObject fail = new JSObject();
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    call.resolve(fail);
                    return;
                }

                boolean sourceDeleted = false;
                if (sourceFile != null && sourceFile.exists()) {
                    try {
                        sourceDeleted = sourceFile.delete();
                    } catch (Exception ignored) {
                    }
                } else {
                    sourceDeleted = true;
                }

                if (!sourceDeleted && sourceUri != null && !sourceUri.isEmpty() && sourceUri.startsWith("content://")) {
                    Uri parsedUri = Uri.parse(sourceUri);
                    try {
                        if (DocumentsContract.isDocumentUri(getContext(), parsedUri)) {
                            sourceDeleted = DocumentsContract.deleteDocument(getContext().getContentResolver(), parsedUri);
                        }
                    } catch (Exception ignored) {
                    }
                    if (!sourceDeleted) {
                        try {
                            int count = getContext().getContentResolver().delete(parsedUri, null, null);
                            if (count > 0) sourceDeleted = true;
                        } catch (SecurityException secEx) {
                            if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                                needsAllFilesAccess = true;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }

                if (!sourceDeleted) {
                    // Avoid leaving duplicate copy when source could not be removed
                    destFile.delete();
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                    JSObject fail = new JSObject();
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    call.resolve(fail);
                    return;
                }

                if (sourcePath != null && !sourcePath.isEmpty()) {
                    removeMediaStoreEntryForPath(sourcePath);
                }
                List<String> scanTargets = new ArrayList<>();
                if (sourcePath != null && !sourcePath.isEmpty()) scanTargets.add(sourcePath);
                scanTargets.add(destFile.getAbsolutePath());
                MediaScannerConnection.scanFile(
                    getContext(),
                    scanTargets.toArray(new String[0]),
                    null,
                    null
                );

                JSObject res = new JSObject();
                res.put("moved", true);
                res.put("newPath", destFile.getAbsolutePath());
                res.put("newUri", Uri.fromFile(destFile).toString());
                res.put("parentFolderName", targetDir.getName());
                res.put("modifiedAt", destFile.lastModified());
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur déplacement fichier mobile : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void copyDeviceFile(PluginCall call) {
        call.getData().put("mode", "copy");
        transferDevicePath(call);
    }

    @PluginMethod
    public void transferDevicePath(PluginCall call) {
        String sourcePath = call.getString("sourcePath");
        String sourceUri = call.getString("sourceUri");
        String targetDirPath = call.getString("targetDirPath");
        String desiredNameArg = call.getString("name");
        if (desiredNameArg == null || desiredNameArg.trim().isEmpty()) {
            desiredNameArg = call.getString("fileName");
        }
        String mode = call.getString("mode", "move");
        boolean isMove = !"copy".equalsIgnoreCase(mode);
        boolean isDirHint = call.getBoolean("isDirectory", false);

        if (targetDirPath == null || targetDirPath.trim().isEmpty()) {
            call.reject("Dossier de destination requis.");
            return;
        }

        final String finalDesiredNameArg = desiredNameArg;
        new Thread(() -> {
            boolean needsAllFilesAccess = false;
            try {
                File targetDir = new File(targetDirPath);
                if (!targetDir.exists()) {
                    targetDir.mkdirs();
                }
                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                    JSObject fail = new JSObject();
                    fail.put("ok", false);
                    fail.put("copied", false);
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    call.resolve(fail);
                    return;
                }

                File sourceFile = (sourcePath != null && !sourcePath.isEmpty())
                    ? new File(sourcePath)
                    : null;
                boolean isDir = (sourceFile != null && sourceFile.exists())
                    ? sourceFile.isDirectory()
                    : isDirHint;

                if (sourceFile != null && sourceFile.exists() && isDir) {
                    String sAbs = sourceFile.getAbsolutePath().replaceAll("/+$", "");
                    String tAbs = targetDir.getAbsolutePath().replaceAll("/+$", "");
                    if (tAbs.equals(sAbs) || tAbs.startsWith(sAbs + File.separator)) {
                        JSObject fail = new JSObject();
                        fail.put("ok", false);
                        fail.put("copied", false);
                        fail.put("moved", false);
                        fail.put("error", "Impossible de transférer un dossier dans lui-même.");
                        call.resolve(fail);
                        return;
                    }
                }

                String desiredName = (finalDesiredNameArg != null && !finalDesiredNameArg.trim().isEmpty())
                    ? finalDesiredNameArg.trim()
                    : (sourceFile != null ? sourceFile.getName() : (isDir ? "dossier" : "fichier"));

                if (isMove && sourceFile != null && sourceFile.exists()) {
                    File currentParent = sourceFile.getParentFile();
                    if (currentParent != null) {
                        String curParentPath = currentParent.getAbsolutePath();
                        String tgtDirPath = targetDir.getAbsolutePath();
                        try {
                            curParentPath = currentParent.getCanonicalPath();
                            tgtDirPath = targetDir.getCanonicalPath();
                        } catch (Exception ignored) {
                        }
                        if (curParentPath.equals(tgtDirPath)) {
                            JSObject same = new JSObject();
                            same.put("ok", true);
                            same.put("moved", true);
                            same.put("copied", false);
                            same.put("newPath", sourceFile.getAbsolutePath());
                            same.put("newUri", Uri.fromFile(sourceFile).toString());
                            same.put("parentFolderName", targetDir.getName());
                            same.put("modifiedAt", sourceFile.lastModified());
                            call.resolve(same);
                            return;
                        }
                    }
                }

                File destTarget = resolveUniqueDestPath(targetDir, desiredName, isDir);
                List<String> scannedPaths = new ArrayList<>();

                // Fast path when moving on same filesystem
                if (isMove && sourceFile != null && sourceFile.exists() && sourceFile.renameTo(destTarget)) {
                    if (!isDir) {
                        removeMediaStoreEntryForPath(sourceFile.getAbsolutePath());
                    }
                    scannedPaths.add(sourceFile.getAbsolutePath());
                    scannedPaths.add(destTarget.getAbsolutePath());
                    MediaScannerConnection.scanFile(getContext(), scannedPaths.toArray(new String[0]), null, null);
                    JSObject res = new JSObject();
                    res.put("ok", true);
                    res.put("moved", true);
                    res.put("copied", false);
                    res.put("newPath", destTarget.getAbsolutePath());
                    res.put("newUri", Uri.fromFile(destTarget).toString());
                    res.put("parentFolderName", targetDir.getName());
                    res.put("modifiedAt", destTarget.lastModified());
                    call.resolve(res);
                    return;
                }

                String safTreeUriStr = call.getString("safTreeUri");
                String documentIdArg = call.getString("documentId");

                boolean copyOk = false;
                if (sourceFile != null && sourceFile.exists()) {
                    copyOk = copyFileOrDirRecursive(sourceFile, destTarget, scannedPaths);
                } else if (isDir && ((safTreeUriStr != null && !safTreeUriStr.isEmpty()) || (sourceUri != null && sourceUri.startsWith("content://")))) {
                    try {
                        Uri treeUri = (safTreeUriStr != null && !safTreeUriStr.isEmpty())
                            ? Uri.parse(safTreeUriStr)
                            : Uri.parse(sourceUri);
                        String rootDocId = (documentIdArg != null && !documentIdArg.isEmpty())
                            ? documentIdArg
                            : DocumentsContract.getDocumentId(Uri.parse(sourceUri));
                        copyOk = copySafDirectoryRecursive(treeUri, rootDocId, destTarget, scannedPaths);
                    } catch (SecurityException secEx) {
                        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                            needsAllFilesAccess = true;
                        }
                    } catch (Exception ignored) {
                    }
                } else if (!isDir && sourceUri != null && !sourceUri.isEmpty() && sourceUri.startsWith("content://")) {
                    try {
                        InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(sourceUri));
                        if (in != null) {
                            copySingleStreamToFile(in, destTarget);
                            copyOk = destTarget.exists();
                            if (copyOk) {
                                scannedPaths.add(destTarget.getAbsolutePath());
                            }
                        }
                    } catch (SecurityException secEx) {
                        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                            needsAllFilesAccess = true;
                        }
                    }
                }

                if (!copyOk || !destTarget.exists()) {
                    if (destTarget.exists()) {
                        deleteFileOrDirRecursive(destTarget, null);
                    }
                    if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                        needsAllFilesAccess = true;
                    }
                    JSObject fail = new JSObject();
                    fail.put("ok", false);
                    fail.put("copied", false);
                    fail.put("moved", false);
                    fail.put("needsAllFilesAccess", needsAllFilesAccess);
                    fail.put(
                        "error",
                        needsAllFilesAccess
                            ? "Autorisez « Accès tous les fichiers » pour transférer ici."
                            : "Impossible de copier « " + desiredName + " » vers ce dossier."
                    );
                    call.resolve(fail);
                    return;
                }

                if (isMove) {
                    boolean sourceDeleted = false;
                    if (sourceFile != null && sourceFile.exists()) {
                        sourceDeleted = deleteFileOrDirRecursive(sourceFile, scannedPaths);
                    } else {
                        sourceDeleted = true;
                    }
                    if (!sourceDeleted && sourceUri != null && !sourceUri.isEmpty() && sourceUri.startsWith("content://")) {
                        Uri parsedUri = Uri.parse(sourceUri);
                        try {
                            if (DocumentsContract.isDocumentUri(getContext(), parsedUri)) {
                                sourceDeleted = DocumentsContract.deleteDocument(getContext().getContentResolver(), parsedUri);
                            }
                        } catch (Exception ignored) {
                        }
                        if (!sourceDeleted) {
                            try {
                                int count = getContext().getContentResolver().delete(parsedUri, null, null);
                                if (count > 0) sourceDeleted = true;
                            } catch (SecurityException secEx) {
                                if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                                    needsAllFilesAccess = true;
                                }
                            } catch (Exception ignored) {
                            }
                        }
                    }

                    if (!sourceDeleted) {
                        deleteFileOrDirRecursive(destTarget, null);
                        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
                            needsAllFilesAccess = true;
                        }
                        JSObject fail = new JSObject();
                        fail.put("ok", false);
                        fail.put("copied", false);
                        fail.put("moved", false);
                        fail.put("needsAllFilesAccess", needsAllFilesAccess);
                        fail.put(
                            "error",
                            needsAllFilesAccess
                                ? "Autorisez « Accès tous les fichiers » pour supprimer l’original après déplacement."
                                : "Impossible de supprimer le fichier source après la copie."
                        );
                        call.resolve(fail);
                        return;
                    }
                }

                if (!scannedPaths.isEmpty()) {
                    MediaScannerConnection.scanFile(getContext(), scannedPaths.toArray(new String[0]), null, null);
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("moved", isMove);
                res.put("copied", !isMove);
                res.put("newPath", destTarget.getAbsolutePath());
                res.put("newUri", Uri.fromFile(destTarget).toString());
                res.put("parentFolderName", targetDir.getName());
                res.put("modifiedAt", destTarget.lastModified());
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur transfert mobile : " + ex.getMessage());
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

    private boolean isTailscaleCgnatIpv4(String ip) {
        if (ip == null || !ip.startsWith("100.")) return false;
        try {
            String[] parts = ip.split("\\\\.");
            if (parts.length == 4) {
                int second = Integer.parseInt(parts[1]);
                return second >= 64 && second <= 127;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private boolean isLanOrVpnIpv4(String ip) {
        return isPrivateLanIpv4(ip) || isTailscaleCgnatIpv4(ip);
    }

    private String formatIntIpv4(int ipInt) {
        if (ipInt == 0) return null;
        return (ipInt & 0xff) + "." + ((ipInt >> 8) & 0xff) + "." + ((ipInt >> 16) & 0xff) + "." + ((ipInt >> 24) & 0xff);
    }

    private String getDeviceTailscaleIpv4() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network[] allNets = cm.getAllNetworks();
                if (allNets != null) {
                    for (Network net : allNets) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                            LinkProperties lp = cm.getLinkProperties(net);
                            if (lp != null) {
                                for (LinkAddress la : lp.getLinkAddresses()) {
                                    InetAddress addr = la.getAddress();
                                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                                        String ip = addr.getHostAddress();
                                        if (isTailscaleCgnatIpv4(ip)) return ip;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                String ifaceName = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                if (iface.isVirtual() && !ifaceName.contains("tun") && !ifaceName.contains("tailscale") && !ifaceName.contains("wg")) {
                    continue;
                }
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (isTailscaleCgnatIpv4(ip)) return ip;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String sanitizeRemoteHost(String rawHost) {
        if (rawHost == null) return "";
        String cleaned = rawHost.trim();
        if (cleaned.startsWith("\\\\\\\\") || (cleaned.startsWith("//") && !cleaned.startsWith("///"))) {
            cleaned = cleaned.replaceFirst("^[\\\\\\\\/]+", "").replace('\\\\', '/');
            int slash = cleaned.indexOf('/');
            if (slash >= 0) cleaned = cleaned.substring(0, slash);
        } else {
            cleaned = cleaned.replaceFirst("^(?i)(smb|cifs|ftp|ftps|sftp|https?)://", "");
            int slash = cleaned.indexOf('/');
            if (slash >= 0) cleaned = cleaned.substring(0, slash);
        }
        int colon = cleaned.lastIndexOf(':');
        if (colon > 0 && cleaned.substring(colon + 1).matches("\\\\d+")) {
            cleaned = cleaned.substring(0, colon);
        }
        return cleaned.trim();
    }

    private String getDeviceLocalIpv4() {
        try {
            // 1. Inspect Wi-Fi / Ethernet networks first, then active network LinkProperties
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network[] allNets = cm.getAllNetworks();
                if (allNets != null) {
                    for (Network net : allNets) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps != null && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) {
                            LinkProperties lp = cm.getLinkProperties(net);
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
                }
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
            // 3. Fallback to NetworkInterface enumeration (supports Wi-Fi, Hotspot swlan0/ap0, Ethernet, Tailscale VPN)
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
            if (fallback != null) return fallback;
        } catch (Exception ignored) {
        }
        return getDeviceTailscaleIpv4();
    }

    private String getDeviceDisplayLabel() {
        return PivotWifiShareService.getDeviceDisplayLabel();
    }

    @PluginMethod
    public void getWifiShareStatus(PluginCall call) {
        call.resolve(PivotWifiShareService.buildStatusObject(getContext()));
    }

    @PluginMethod
    public void stopWifiShareServer(PluginCall call) {
        new Thread(() -> {
            PivotWifiShareService.stopAll(getContext(), true);
            call.resolve(PivotWifiShareService.buildStatusObject(getContext()));
        }).start();
    }

    @PluginMethod
    public void startWifiShareServer(PluginCall call) {
        int requestedPort = call.getInt("port", 8765);
        new Thread(() -> {
            boolean ok = PivotWifiShareService.startDaemonAndService(getContext(), requestedPort, true);
            if (!ok) {
                call.reject("Impossible de démarrer le serveur de partage Wi-Fi local.");
                return;
            }
            call.resolve(PivotWifiShareService.buildStatusObject(getContext()));
        }).start();
    }

    private String mapPortToProtocol(int port) {
        if (port == 445 || port == 139) return "SMB";
        if (port == 21 || port == 2121 || port == 3721 || port == 2221 || port == 9999) return "FTP";
        if (port == 22) return "SFTP";
        if (port == 5005 || port == 5006 || port == 443) return "WebDAV";
        return "Wi-Fi (LAN)";
    }

    private String mapPortToLabel(String host, int port) {
        if (port == 8765) return "Appareil Pivot · " + host;
        if (port == 445 || port == 139) return "PC / Mac / NAS (SMB) · " + host;
        if (port == 2121 || port == 3721 || port == 2221 || port == 9999) return "Partage mobile (FTP) · " + host;
        if (port == 21) return "Serveur FTP · " + host;
        if (port == 22) return "Serveur SFTP / SSH · " + host;
        if (port == 5000 || port == 5001) return "NAS / Serveur local · " + host;
        if (port == 5005 || port == 5006) return "Partage WebDAV · " + host;
        if (port == 8096 || port == 8200 || port == 32400) return "Serveur média · " + host;
        return "Appareil Wi-Fi · " + host;
    }

    private boolean isVpnActive() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network[] allNets = cm.getAllNetworks();
                if (allNets != null) {
                    for (Network net : allNets) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                            return true;
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private Network findWifiOrEthernetNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network[] allNets = cm.getAllNetworks();
                Network fallback = null;
                if (allNets != null) {
                    for (Network net : allNets) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps == null) continue;
                        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                            || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) {
                            LinkProperties lp = cm.getLinkProperties(net);
                            if (lp != null) {
                                for (LinkAddress la : lp.getLinkAddresses()) {
                                    InetAddress addr = la.getAddress();
                                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                                        if (isPrivateLanIpv4(addr.getHostAddress())) {
                                            return net;
                                        }
                                    }
                                }
                            }
                            if (fallback == null) fallback = net;
                        }
                    }
                }
                return fallback;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private Network findTailscaleVpnNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= 23) {
                Network[] allNets = cm.getAllNetworks();
                Network vpnFallback = null;
                if (allNets != null) {
                    for (Network net : allNets) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                        if (vpnFallback == null) vpnFallback = net;
                        LinkProperties lp = cm.getLinkProperties(net);
                        if (lp != null) {
                            for (LinkAddress la : lp.getLinkAddresses()) {
                                InetAddress addr = la.getAddress();
                                if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                                    if (isTailscaleCgnatIpv4(addr.getHostAddress())) {
                                        return net;
                                    }
                                }
                            }
                        }
                    }
                }
                return vpnFallback;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private NetworkInterface findWifiNetworkInterface(String localIp) {
        if (localIp != null && !localIp.isEmpty()) {
            try {
                NetworkInterface iface = NetworkInterface.getByInetAddress(InetAddress.getByName(localIp));
                if (iface != null && iface.isUp() && !iface.isLoopback()) return iface;
            } catch (Exception ignored) {
            }
        }
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual() || !iface.supportsMulticast()) continue;
                String name = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                if (name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("ap")) {
                    return iface;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private Socket connectLanSocket(String rawHost, int port, int timeoutMs, Network wifiNet, boolean retryOnTimeout) throws Exception {
        String host = sanitizeRemoteHost(rawHost);
        // Only bypass VPN via wifiNet for private RFC1918 LAN IPs. Tailscale CGNAT (100.64/10) and MagicDNS names always use default/VPN routing.
        // When retryOnTimeout is true (explicit user connections, WebDAV, FTP, SMB probes) OR when a VPN (Tailscale subnet router) is active,
        // always fall back to the default/VPN socket if wifiNet fails (even on ConnectException or timeout).
        if (wifiNet != null && isPrivateLanIpv4(host)) {
            Socket wifiSock = null;
            int wifiTimeout = retryOnTimeout ? Math.min(timeoutMs, 2500) : timeoutMs;
            try {
                wifiSock = wifiNet.getSocketFactory().createSocket();
                wifiSock.connect(new InetSocketAddress(host, port), wifiTimeout);
                return wifiSock;
            } catch (java.net.ConnectException refusedEx) {
                if (wifiSock != null) {
                    try { wifiSock.close(); } catch (Exception ignored) {}
                }
                // Only abort fast on LAN /24 sweep when explicit retry isn't requested; otherwise fall back through VPN/Tailscale!
                if (!retryOnTimeout) {
                    throw refusedEx;
                }
            } catch (Exception firstEx) {
                if (wifiSock != null) {
                    try { wifiSock.close(); } catch (Exception ignored) {}
                }
                if (!retryOnTimeout && (firstEx instanceof SocketTimeoutException)) {
                    throw firstEx;
                }
            }
        }
        Socket directSock = new Socket();
        try {
            directSock.connect(new InetSocketAddress(host, port), timeoutMs);
            return directSock;
        } catch (Exception ex) {
            try { directSock.close(); } catch (Exception ignored) {}
            throw ex;
        }
    }

    private boolean bindDatagramSocketToWifi(DatagramSocket ds, Network wifiNet) {
        if (ds != null && wifiNet != null && Build.VERSION.SDK_INT >= 23) {
            try {
                wifiNet.bindSocket(ds);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    private boolean probeFtpBanner(String host, int port, Network wifiNet) {
        try (Socket s = connectLanSocket(host, port, 500, wifiNet, false)) {
            s.setSoTimeout(500);
            BufferedReader br = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String first = br.readLine();
            if (first != null) {
                String trimmed = first.trim();
                return trimmed.startsWith("220") || trimmed.toLowerCase(Locale.ROOT).contains("ftp");
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private String probeFileShareHttpLabel(String host, int port, Network wifiNet, boolean requireVerifiedShare) {
        try (Socket s = connectLanSocket(host, port, 550, wifiNet, true)) {
            s.setSoTimeout(650);
            OutputStream os = s.getOutputStream();
            String req = "GET / HTTP/1.1\\r\\nHost: " + host + ":" + port + "\\r\\nAccept: application/json, text/html\\r\\nConnection: close\\r\\n\\r\\n";
            os.write(req.getBytes(StandardCharsets.UTF_8));
            os.flush();
            BufferedReader br = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String line;
            String pivotLabel = null;
            String serverLabel = null;
            boolean hasDavHeader = false;
            boolean isPivotOrShareJson = false;
            String statusLine = br.readLine();
            if (statusLine == null || !statusLine.startsWith("HTTP/")) {
                return null;
            }
            int count = 0;
            while ((line = br.readLine()) != null && count < 24) {
                count++;
                if (line.isEmpty()) break;
                int idx = line.indexOf(':');
                if (idx <= 0) continue;
                String k = line.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                String v = line.substring(idx + 1).trim();
                if (k.equals("x-pivot-device") && !v.isEmpty()) {
                    pivotLabel = v;
                    isPivotOrShareJson = true;
                } else if (k.equals("dav") && !v.isEmpty()) {
                    hasDavHeader = true;
                } else if (k.equals("server") && !v.isEmpty()) {
                    serverLabel = v.split("/")[0].trim();
                } else if (k.equals("content-type") && v.toLowerCase(Locale.ROOT).contains("application/json")) {
                    isPivotOrShareJson = true;
                }
            }
            StringBuilder bodySample = new StringBuilder();
            char[] cbuf = new char[512];
            int nRead;
            try {
                nRead = br.read(cbuf, 0, cbuf.length);
                if (nRead > 0) bodySample.append(cbuf, 0, nRead);
            } catch (Exception ignored) {}
            String sampleLower = bodySample.toString().toLowerCase(Locale.ROOT);
            if (sampleLower.contains("\\"pivot\\"") || sampleLower.contains("\\"sharename\\"") || sampleLower.contains("<title>index of") || sampleLower.contains("synology") || sampleLower.contains("qnap") || sampleLower.contains("webdav")) {
                isPivotOrShareJson = true;
            }
            if (pivotLabel != null) return pivotLabel;
            if (hasDavHeader) return "WebDAV · " + host;
            if (port == 8765) {
                if (serverLabel != null && !serverLabel.isEmpty()) return host + " (" + serverLabel + ")";
                return "Appareil Pivot · " + host;
            }
            if (requireVerifiedShare && !isPivotOrShareJson) {
                return null;
            }
            if (serverLabel != null && !serverLabel.isEmpty()) return host + " (" + serverLabel + ")";
            return "Partage réseau · " + host;
        } catch (Exception ignored) {
        }
        return null;
    }

    private String probeHttpServerLabel(String host, int port, Network wifiNet) {
        return probeFileShareHttpLabel(host, port, wifiNet, port != 8765);
    }

    private byte[] buildNbstatQueryPacket() {
        byte[] pkt = new byte[50];
        pkt[0] = (byte) 0x82;
        pkt[1] = (byte) 0x28;
        pkt[5] = 0x01; // 1 question
        pkt[12] = 0x20; // encoded length 32
        // '*' (0x2A) encoded as 'C','K', followed by 15 spaces/zeros encoded as 'A','A'
        pkt[13] = 'C';
        pkt[14] = 'K';
        for (int i = 15; i < 45; i++) {
            pkt[i] = 'A';
        }
        pkt[45] = 0x00;
        pkt[46] = 0x00;
        pkt[47] = 0x21; // NBSTAT
        pkt[48] = 0x00;
        pkt[49] = 0x01; // IN
        return pkt;
    }

    private String parseNbstatResponseName(byte[] buf, int len) {
        if (len < 57) return null;
        int answerStart = 12;
        while (answerStart < len && buf[answerStart] != 0) {
            int labelLen = buf[answerStart] & 0xFF;
            if ((labelLen & 0xC0) == 0xC0) {
                answerStart += 2;
                break;
            }
            answerStart += 1 + labelLen;
        }
        if (answerStart < len && buf[answerStart] == 0) {
            answerStart += 1;
        }
        int numNamesPos = answerStart + 10; // TYPE(2)+CLASS(2)+TTL(4)+RDLENGTH(2)
        if (numNamesPos >= len) return null;
        int numNames = buf[numNamesPos] & 0xFF;
        int entryPos = numNamesPos + 1;
        String fallback = null;
        for (int i = 0; i < numNames && entryPos + 18 <= len; i++) {
            String rawName = new String(buf, entryPos, 15, StandardCharsets.US_ASCII).trim();
            int suffix = buf[entryPos + 15] & 0xFF;
            int flags = ((buf[entryPos + 16] & 0xFF) << 8) | (buf[entryPos + 17] & 0xFF);
            boolean isGroup = (flags & 0x8000) != 0;
            if (!isGroup && !rawName.isEmpty() && !rawName.startsWith("__")) {
                if (suffix == 0x20) {
                    return rawName;
                }
                if (fallback == null && suffix == 0x00) {
                    fallback = rawName;
                }
            }
            entryPos += 18;
        }
        return fallback;
    }

    private String queryNetbiosName(String ip, Network wifiNet) {
        byte[] q = buildNbstatQueryPacket();
        for (int attempt = 0; attempt < 2; attempt++) {
            try (DatagramSocket ds = new DatagramSocket()) {
                if (attempt == 0 && wifiNet != null) {
                    bindDatagramSocketToWifi(ds, wifiNet);
                }
                ds.setSoTimeout(350);
                ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(ip), 137));
                byte[] buf = new byte[1024];
                DatagramPacket resp = new DatagramPacket(buf, buf.length);
                ds.receive(resp);
                String parsed = parseNbstatResponseName(buf, resp.getLength());
                if (parsed != null && !parsed.isEmpty()) return parsed;
            } catch (Exception ignored) {
            }
            if (wifiNet == null) break;
        }
        return null;
    }

    private byte[] buildMdnsPtrQuery(String[] names) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(0); out.write(0); // Transaction ID
        out.write(0); out.write(0); // Standard query
        out.write((names.length >> 8) & 0xFF); out.write(names.length & 0xFF); // QDCOUNT
        out.write(0); out.write(0); // ANCOUNT
        out.write(0); out.write(0); // NSCOUNT
        out.write(0); out.write(0); // ARCOUNT
        for (String name : names) {
            for (String part : name.split("\\\\.")) {
                if (part.isEmpty()) continue;
                byte[] b = part.getBytes(StandardCharsets.UTF_8);
                out.write(b.length & 0x3F);
                out.write(b);
            }
            out.write(0); // end of name
            out.write(0); out.write(12); // QTYPE = PTR
            out.write(0x80); out.write(0x01);  // QCLASS = IN with QU (unicast-response) bit
        }
        return out.toByteArray();
    }

    private int readDnsName(byte[] buf, int len, int offset, StringBuilder outName) {
        int pos = offset;
        int jumpedEnd = -1;
        int hops = 0;
        while (pos < len && hops < 24) {
            hops++;
            int b = buf[pos] & 0xFF;
            if (b == 0) {
                pos += 1;
                break;
            }
            if ((b & 0xC0) == 0xC0) {
                if (pos + 1 >= len) return len;
                int ptr = ((b & 0x3F) << 8) | (buf[pos + 1] & 0xFF);
                if (jumpedEnd == -1) jumpedEnd = pos + 2;
                pos = ptr;
                continue;
            }
            pos += 1;
            if (pos + b > len) break;
            if (outName.length() > 0) outName.append('.');
            outName.append(new String(buf, pos, b, StandardCharsets.UTF_8));
            pos += b;
        }
        return jumpedEnd != -1 ? jumpedEnd : pos;
    }

    private Map<String, String> readArpNeighborMap(String ownIp) {
        Map<String, String> map = new LinkedHashMap<>();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream("/proc/net/arp"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String[] cols = line.trim().split("\\\\s+");
                if (cols.length >= 4) {
                    String ip = cols[0].trim();
                    String flags = cols[2].trim();
                    String mac = cols[3].trim().toUpperCase(Locale.ROOT).replace(':', '-');
                    if (!ip.equals(ownIp) && isPrivateLanIpv4(ip) && !flags.equals("0x0")) {
                        if (mac.equals("00-00-00-00-00-00") || mac.equals("FF-FF-FF-FF-FF-FF") || mac.length() < 17) {
                            mac = "";
                        }
                        map.put(ip, mac);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        try {
            Process proc = Runtime.getRuntime().exec(new String[] { "ip", "neigh", "show" });
            try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.isEmpty() || trimmed.contains("FAILED")) continue;
                    String[] parts = trimmed.split("\\\\s+");
                    if (parts.length >= 1 && isPrivateLanIpv4(parts[0]) && !parts[0].equals(ownIp)) {
                        String ip = parts[0];
                        String mac = "";
                        for (int i = 0; i < parts.length - 1; i++) {
                            if (parts[i].equals("lladdr")) {
                                String rawMac = parts[i + 1].trim().toUpperCase(Locale.ROOT).replace(':', '-');
                                if (rawMac.length() >= 17 && !rawMac.equals("00-00-00-00-00-00")) {
                                    mac = rawMac;
                                }
                                break;
                            }
                        }
                        if (!map.containsKey(ip) || (map.get(ip).isEmpty() && !mac.isEmpty())) {
                            map.put(ip, mac);
                        }
                    }
                }
            } finally {
                try { proc.destroy(); } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
        }
        return map;
    }

    private List<String> readArpNeighborIps(String ownIp) {
        return new ArrayList<>(readArpNeighborMap(ownIp).keySet());
    }

    private static String identifyAndroidMobileVendor(String mac) {
        if (mac == null || mac.length() < 8) return null;
        String norm = mac.trim().toUpperCase(Locale.ROOT).replace(':', '-');
        if (norm.length() < 8) return null;
        String oui = norm.substring(0, 8);
        switch (oui) {
            case "00-03-93": case "00-0A-95": case "00-16-CB": case "00-17-F2":
            case "00-1B-63": case "00-1E-52": case "00-1F-F3": case "00-21-E9":
            case "00-23-12": case "00-25-00": case "00-26-08": case "00-26-B0":
            case "04-0C-CE": case "04-15-52": case "0C-74-C2": case "10-41-7F":
            case "14-10-9F": case "18-E7-F4": case "1C-AB-A7": case "20-78-F0":
            case "24-A0-74": case "28-CF-E9": case "34-15-9E": case "38-C9-86":
            case "3C-15-C2": case "40-30-04": case "44-2A-60": case "48-60-BC":
            case "54-26-96": case "5C-96-9D": case "60-03-08": case "64-20-0C":
            case "68-96-7B": case "70-CD-60": case "78-31-C1": case "7C-D1-C3":
            case "80-E6-50": case "84-38-35": case "88-63-DF": case "8C-7C-92":
            case "90-84-0D": case "98-01-A7": case "A4-5E-60": case "AC-87-A3":
            case "B8-09-8A": case "BC-52-B7": case "C8-2A-14": case "D0-03-4B":
            case "D8-30-62": case "DC-2B-2A": case "E0-F8-47": case "F0-B4-79":
            case "F4-F1-5A": case "F8-1E-DF":
                return "Apple";
            case "00-12-47": case "00-15-99": case "00-16-32": case "00-18-AF":
            case "00-1D-25": case "00-21-19": case "00-23-39": case "00-24-54":
            case "08-08-C2": case "0C-14-20": case "10-1D-C0": case "14-49-E0":
            case "18-22-7E": case "1C-5A-3E": case "20-64-32": case "24-4B-81":
            case "28-98-7B": case "30-CD-A7": case "34-23-BA": case "38-AA-3C":
            case "40-0E-85": case "48-44-F7": case "50-CC-F8": case "5C-0A-5B":
            case "60-AF-6D": case "68-EB-AE": case "78-1F-DB": case "84-25-DB":
            case "8C-77-12": case "94-35-0A": case "A0-82-1F": case "AC-5F-3E":
            case "B4-3A-28": case "BC-44-86": case "C4-73-1E": case "CC-07-AB":
            case "D0-22-BE": case "E4-7C-F9": case "F0-25-B7": case "FC-A1-3E":
                return "Samsung";
            case "0C-1D-AF": case "10-2A-B3": case "14-F6-5A": case "18-59-36":
            case "20-82-C0": case "28-6C-07": case "34-80-B3": case "38-A4-ED":
            case "50-64-2B": case "58-44-98": case "64-09-80": case "64-B4-73":
            case "74-23-44": case "78-11-DC": case "8C-BE-BE": case "98-FA-E3":
            case "A4-50-46": case "B0-E2-35": case "C4-0B-CB": case "D4-97-0B":
            case "F0-B4-29": case "F8-A4-5F": case "FC-64-BA":
                return "Xiaomi";
            case "3C-5A-B4": case "54-60-09": case "6C-AD-F8": case "94-EB-2C":
            case "A4-77-33": case "D8-6C-63": case "F4-F5-D8":
                return "Google Pixel";
            case "00-E0-FC": case "04-02-1F": case "10-47-80": case "20-F3-A3":
            case "28-31-52": case "34-6B-D3": case "48-46-FB": case "54-89-98":
            case "60-DE-44": case "70-72-3C": case "80-71-7A": case "88-CE-FA":
            case "9C-28-EF": case "AC-85-3D": case "C8-D1-5E": case "D4-6A-A8":
            case "E0-19-1D": case "F4-E3-FB":
                return "Huawei";
            case "1C-48-CE": case "64-A2-F9": case "94-65-2D": case "C0-EE-FB":
                return "OnePlus";
            case "1C-77-F6": case "38-29-5A": case "A4-3B-FA": case "B8-37-65":
            case "E8-BB-A8":
                return "OPPO / Realme";
            case "14-1A-A3": case "40-78-6A": case "60-BE-B5": case "90-68-C3":
            case "D0-DF-9A":
                return "Motorola";
            default:
                return null;
        }
    }

    private static boolean isLocallyAdministeredMac(String mac) {
        if (mac == null || mac.isEmpty()) return false;
        String clean = mac.replace(":", "").replace("-", "").trim();
        if (clean.length() < 2) return false;
        try {
            int firstByte = Integer.parseInt(clean.substring(0, 2), 16);
            return (firstByte & 0x01) == 0 && (firstByte & 0x02) != 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static boolean isMobileDeviceName(String name) {
        if (name == null || name.isEmpty()) return false;
        String l = name.toLowerCase(Locale.ROOT);
        return l.contains("iphone") || l.contains("ipad") || l.contains("ipod")
            || l.contains("galaxy") || l.contains("samsung") || l.contains("sm-")
            || l.contains("pixel") || l.contains("xiaomi") || l.contains("redmi")
            || l.contains("poco") || l.contains("oneplus") || l.contains("oppo")
            || l.contains("realme") || l.contains("huawei") || l.contains("honor")
            || l.contains("android") || l.contains("phone") || l.contains("mobile")
            || l.contains("itel") || l.contains("tecno") || l.contains("infinix")
            || l.contains("moto") || l.contains("vivo") || l.contains("nothing");
    }

    private static String inferAndroidDeviceType(String name, String proto, int port) {
        String l = name != null ? name.toLowerCase(Locale.ROOT) : "";
        if (isMobileDeviceName(l)) return "mobile";
        if (l.contains("synology") || l.contains("qnap") || l.contains("nas") || l.contains("freebox")) return "nas";
        if (l.contains("desktop-") || l.contains("laptop-") || l.contains("macbook") || l.contains("imac") || "SMB".equals(proto)) return "pc";
        if (port == 2121 || port == 2221 || port == 3721 || port == 9999) return "mobile";
        return "device";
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
    public void getLocalNetworkInfo(PluginCall call) {
        String localIp = getDeviceLocalIpv4();
        String tailscaleIp = getDeviceTailscaleIpv4();
        String subnet = null;
        if (isPrivateLanIpv4(localIp)) {
            String[] parts = localIp.split("\\\\.");
            if (parts.length == 4) {
                subnet = parts[0] + "." + parts[1] + "." + parts[2];
            }
        }
        JSObject res = new JSObject();
        res.put("localIp", localIp);
        res.put("tailscaleIp", tailscaleIp);
        res.put("subnet", subnet);
        call.resolve(res);
    }

    @PluginMethod
    public void probeTcpPort(PluginCall call) {
        String host = sanitizeRemoteHost(call.getString("host", ""));
        int port = call.getInt("port", 445);
        int timeoutMs = call.getInt("timeoutMs", 1200);
        if (host.isEmpty() || port <= 0) {
            JSObject res = new JSObject();
            res.put("reachable", false);
            res.put("latencyMs", 0);
            call.resolve(res);
            return;
        }
        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            long t0 = System.currentTimeMillis();
            try (Socket s = connectLanSocket(host, port, Math.max(250, Math.min(timeoutMs, 5000)), wifiNet, true)) {
                int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                String resolvedName = null;
                if (port == 445 || port == 139) {
                    resolvedName = queryNetbiosName(host, wifiNet);
                    if (resolvedName != null && !resolvedName.isEmpty()) {
                        resolvedName = resolvedName + " (SMB) · " + host;
                    }
                }
                JSObject res = new JSObject();
                res.put("reachable", true);
                res.put("latencyMs", latency);
                if (resolvedName != null) res.put("name", resolvedName);
                call.resolve(res);
            } catch (Exception ex) {
                JSObject res = new JSObject();
                res.put("reachable", false);
                res.put("latencyMs", 0);
                call.resolve(res);
            }
        }).start();
    }

    private String resolveFriendlyHostName(String host, Network wifiNet) {
        String nb = queryNetbiosName(host, wifiNet);
        if (nb != null && !nb.isEmpty()) return nb;
        try {
            InetAddress addr = InetAddress.getByName(host);
            String hostName = addr.getHostName();
            if (hostName != null && !hostName.isEmpty() && !hostName.equals(host)) {
                int dot = hostName.indexOf('.');
                return dot > 0 ? hostName.substring(0, dot) : hostName;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    @PluginMethod
    public void discoverLanDevices(PluginCall call) {
        runDiscoverLanDevices(call);
    }

    private void runDiscoverLanDevices(PluginCall call) {
        new Thread(() -> {
            final boolean vpnActive = isVpnActive();
            final Network wifiNet = vpnActive ? findWifiOrEthernetNetwork() : null;
            String localIp = getDeviceLocalIpv4();
            final NetworkInterface wifiIface = findWifiNetworkInterface(localIp);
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

            final Map<String, JSObject> foundMap = new ConcurrentHashMap<>();
            final Set<String> openShareIps = ConcurrentHashMap.newKeySet();
            final Set<String> liveIps = ConcurrentHashMap.newKeySet();
            final Set<String> priorityProbedIps = ConcurrentHashMap.newKeySet();
            final Map<String, String> netbiosNames = new ConcurrentHashMap<>();
            final Map<String, String> mdnsServiceByIp = new ConcurrentHashMap<>();
            final Map<String, String> pivotUdpNameByIp = new ConcurrentHashMap<>();
            final Map<String, String> pivotUdpTypeByIp = new ConcurrentHashMap<>();
            final Map<String, String> arpMacByIp = new ConcurrentHashMap<>(readArpNeighborMap(localIp));
            final String ownIpRef = localIp;
            final String subnetRef = subnet;

            final class Recorder {
                void add(String host, int port, String customName, String customProto, int latencyMs, String serviceType) {
                    if (host == null || host.isEmpty() || !isLanOrVpnIpv4(host)) return;
                    if (PivotWifiShareService.isRunning() && host.equals(ownIpRef) && port == PivotWifiShareService.getActivePort()) return;
                    if (host.equals(ownIpRef) && port == PivotWifiShareService.getActivePort()) return;
                    liveIps.add(host);
                    openShareIps.add(host);
                    foundMap.remove(host + ":0");
                    String key = host + ":" + port;
                    JSObject existing = foundMap.get(key);
                    if (existing != null) {
                        if (customName != null && !customName.isEmpty() && !customName.equals(existing.optString("name", ""))) {
                            existing.put("name", customName);
                            emitLanHostFound(existing);
                        }
                        return;
                    }
                    String proto = customProto != null ? customProto : mapPortToProtocol(port);
                    String label = customName;
                    if (label == null || label.isEmpty()) {
                        String pName = pivotUdpNameByIp.get(host);
                        String nb = netbiosNames.get(host);
                        if (port == 8765 && pName != null && !pName.isEmpty()) {
                            label = pName;
                        } else if (nb != null && (port == 445 || port == 139)) {
                            label = nb + " (SMB) · " + host;
                        } else if (nb != null) {
                            label = nb + " (" + proto + ") · " + host;
                        } else {
                            label = mapPortToLabel(host, port);
                        }
                    }
                    String dType = pivotUdpTypeByIp.get(host);
                    if (dType == null || dType.isEmpty()) {
                        dType = inferAndroidDeviceType(label, proto, port);
                    }
                    JSObject obj = new JSObject();
                    obj.put("id", key);
                    obj.put("host", host);
                    obj.put("port", port);
                    obj.put("name", label);
                    obj.put("protocol", proto);
                    obj.put("latencyMs", Math.max(1, latencyMs));
                    obj.put("corsReadable", port != 445 && port != 139 && port != 22 && port != 21 && port != 2121 && port != 3721 && port != 2221 && port != 9999);
                    obj.put("shareAvailable", true);
                    obj.put("deviceType", dType);
                    if (serviceType != null) obj.put("serviceType", serviceType);
                    if (foundMap.putIfAbsent(key, obj) == null) {
                        emitLanHostFound(obj);
                    }
                }
            }
            final Recorder recorder = new Recorder();

            // Build prioritized target IP list right away so UI scan starts immediately
            List<String> targetIps = new ArrayList<>();
            Set<String> seenIps = new HashSet<>();
            for (String arpIp : arpMacByIp.keySet()) {
                if (seenIps.add(arpIp)) {
                    targetIps.add(arpIp);
                    liveIps.add(arpIp);
                }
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

            final ExecutorService instantProbePool = Executors.newFixedThreadPool(12);
            final RunnableFunctionProbeHostHelper helperRef = new RunnableFunctionProbeHostHelper() {
                @Override
                public void probeImmediate(final String ip) {
                    if (ip == null || ip.equals(ownIpRef) || !isLanOrVpnIpv4(ip)) return;
                    liveIps.add(ip);
                    if (!priorityProbedIps.add(ip)) return;
                    instantProbePool.submit(() -> {
                        int[] quickPorts = new int[] { 8765, 445, 139, 21, 2121, 5005 };
                        for (int qp : quickPorts) {
                            if (qp == 139 && foundMap.containsKey(ip + ":445")) continue;
                            long t0 = System.currentTimeMillis();
                            if (qp == 21 || qp == 2121) {
                                if (probeFtpBanner(ip, qp, wifiNet)) {
                                    int lat = (int) Math.max(1, System.currentTimeMillis() - t0);
                                    recorder.add(ip, qp, null, "FTP", lat, null);
                                }
                                continue;
                            }
                            if (qp == 8765 || qp == 5005) {
                                String lbl = probeFileShareHttpLabel(ip, qp, wifiNet, false);
                                if (lbl != null) {
                                    int lat = (int) Math.max(1, System.currentTimeMillis() - t0);
                                    recorder.add(ip, qp, lbl, qp == 5005 ? "WebDAV" : "Wi-Fi (LAN)", lat, null);
                                }
                                continue;
                            }
                            try (Socket s = connectLanSocket(ip, qp, qp == 445 ? 850 : 500, wifiNet, true)) {
                                int lat = (int) Math.max(1, System.currentTimeMillis() - t0);
                                recorder.add(ip, qp, null, "SMB", lat, null);
                            } catch (Exception ignored) {
                            }
                        }
                    });
                }
            };

            WifiManager.MulticastLock multicastLock = null;
            try {
                WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    multicastLock = wm.createMulticastLock("PivotLanLock");
                    multicastLock.setReferenceCounted(false);
                    multicastLock.acquire();
                }
            } catch (Exception ignored) {
            }

            // 1. Concurrent UDP Discovery (SSDP + NetBIOS + Mobile/Share mDNS + WS-Discovery + Pivot UDP 8765)
            ExecutorService udpPool = Executors.newFixedThreadPool(5);
            CountDownLatch udpLatch = new CountDownLatch(5);

            // 1A: SSDP / UPnP M-SEARCH
            udpPool.submit(() -> {
                MulticastSocket ds = null;
                try {
                    ds = new MulticastSocket();
                    if (wifiIface != null) {
                        try { ds.setNetworkInterface(wifiIface); } catch (Exception ignored) {}
                    }
                    bindDatagramSocketToWifi(ds, wifiNet);
                    ds.setTimeToLive(4);
                    ds.setSoTimeout(450);
                    String msearch = "M-SEARCH * HTTP/1.1\\r\\nHOST: 239.255.255.250:1900\\r\\nMAN: \\"ssdp:discover\\"\\r\\nMX: 2\\r\\nST: ssdp:all\\r\\n\\r\\n";
                    byte[] payload = msearch.getBytes(StandardCharsets.UTF_8);
                    InetAddress group = InetAddress.getByName("239.255.255.250");
                    try {
                        ds.send(new DatagramPacket(payload, payload.length, group, 1900));
                    } catch (Exception boundSendEx) {
                        try { ds.close(); } catch (Exception ignored) {}
                        ds = new MulticastSocket();
                        ds.setTimeToLive(4);
                        ds.setSoTimeout(450);
                        ds.send(new DatagramPacket(payload, payload.length, group, 1900));
                    }

                    long deadline = System.currentTimeMillis() + 2000;
                    byte[] buf = new byte[2048];
                    while (System.currentTimeMillis() < deadline) {
                        try {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            ds.receive(p);
                            String senderIp = p.getAddress().getHostAddress();
                            if (senderIp == null || senderIp.equals(ownIpRef) || !isLanOrVpnIpv4(senderIp)) continue;
                            helperRef.probeImmediate(senderIp);
                        } catch (SocketTimeoutException ignored) {
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                    udpLatch.countDown();
                }
            });

            // 1B: NetBIOS Broadcast + Direct Unicast NBSTAT Sweep (discovers Windows PCs, Macs & Samba NAS on UDP 137)
            udpPool.submit(() -> {
                DatagramSocket ds = null;
                try {
                    ds = new DatagramSocket();
                    bindDatagramSocketToWifi(ds, wifiNet);
                    ds.setBroadcast(true);
                    ds.setSoTimeout(400);
                    byte[] q = buildNbstatQueryPacket();
                    if (subnetRef != null) {
                        boolean switchedToUnbound = false;
                        try {
                            ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(subnetRef + ".255"), 137));
                        } catch (Exception boundEx) {
                            if (wifiNet != null) {
                                try { ds.close(); } catch (Exception ignored) {}
                                ds = new DatagramSocket();
                                ds.setBroadcast(true);
                                ds.setSoTimeout(400);
                                switchedToUnbound = true;
                                try {
                                    ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(subnetRef + ".255"), 137));
                                } catch (Exception ignored) {}
                            }
                        }
                        for (int octet = 1; octet <= 254; octet++) {
                            String ip = subnetRef + "." + octet;
                            if (ip.equals(ownIpRef)) continue;
                            try {
                                ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(ip), 137));
                                if ((octet & 15) == 0) {
                                    Thread.sleep(2);
                                }
                            } catch (Exception sendEx) {
                                if (!switchedToUnbound && wifiNet != null) {
                                    switchedToUnbound = true;
                                    try { ds.close(); } catch (Exception ignored) {}
                                    ds = new DatagramSocket();
                                    ds.setBroadcast(true);
                                    ds.setSoTimeout(400);
                                    try {
                                        ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(ip), 137));
                                    } catch (Exception ignored) {}
                                }
                            }
                        }
                        try {
                            ds.send(new DatagramPacket(q, q.length, InetAddress.getByName(subnetRef + ".255"), 137));
                        } catch (Exception ignored) {}
                    }

                    long deadline = System.currentTimeMillis() + 2400;
                    byte[] buf = new byte[1024];
                    while (System.currentTimeMillis() < deadline) {
                        try {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            ds.receive(p);
                            String senderIp = p.getAddress().getHostAddress();
                            if (senderIp == null || senderIp.equals(ownIpRef) || !isLanOrVpnIpv4(senderIp)) continue;
                            String nb = parseNbstatResponseName(buf, p.getLength());
                            if (nb != null && !nb.isEmpty()) {
                                netbiosNames.put(senderIp, nb);
                                JSObject existingSmb = foundMap.get(senderIp + ":445");
                                if (existingSmb != null) {
                                    recorder.add(senderIp, 445, nb + " (SMB) · " + senderIp, "SMB", existingSmb.optInt("latencyMs", 10), null);
                                }
                            }
                            helperRef.probeImmediate(senderIp);
                        } catch (SocketTimeoutException ignored) {
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                    udpLatch.countDown();
                }
            });

            // 1C: Raw UDP mDNS PTR Query (File shares + Apple/Android mobile services)
            udpPool.submit(() -> {
                MulticastSocket ms = null;
                try {
                    ms = new MulticastSocket();
                    if (wifiIface != null) {
                        try { ms.setNetworkInterface(wifiIface); } catch (Exception ignored) {}
                    }
                    bindDatagramSocketToWifi(ms, wifiNet);
                    ms.setTimeToLive(255);
                    ms.setSoTimeout(450);
                    InetAddress mdnsGroup = InetAddress.getByName("224.0.0.251");
                    byte[] query = buildMdnsPtrQuery(new String[] {
                        "_pivot._tcp.local",
                        "_smb._tcp.local",
                        "_webdav._tcp.local",
                        "_ftp._tcp.local",
                        "_afpovertcp._tcp.local",
                        "_workstation._tcp.local",
                        "_apple-mobdev2._tcp.local",
                        "_companion-link._tcp.local",
                        "_airplay._tcp.local",
                        "_adb-tls-connect._tcp.local",
                        "_adb-tls-pairing._tcp.local",
                        "_kdeconnect._tcp.local",
                        "_http._tcp.local"
                    });
                    try {
                        ms.send(new DatagramPacket(query, query.length, mdnsGroup, 5353));
                    } catch (Exception boundMdnsEx) {
                        try { ms.close(); } catch (Exception ignored) {}
                        ms = new MulticastSocket();
                        ms.setTimeToLive(255);
                        ms.setSoTimeout(450);
                        ms.send(new DatagramPacket(query, query.length, mdnsGroup, 5353));
                    }

                    long deadline = System.currentTimeMillis() + 2200;
                    byte[] buf = new byte[4096];
                    Map<String, String> mdnsTargetToIp = new HashMap<>();
                    List<String[]> mdnsSrvs = new ArrayList<>();

                    while (System.currentTimeMillis() < deadline) {
                        try {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            ms.receive(p);
                            String senderIp = p.getAddress().getHostAddress();
                            if (senderIp != null && !senderIp.equals(ownIpRef) && isLanOrVpnIpv4(senderIp)) {
                                helperRef.probeImmediate(senderIp);
                            }
                            int len = p.getLength();
                            if (len < 12) continue;
                            int qdCount = ((buf[4] & 0xFF) << 8) | (buf[5] & 0xFF);
                            int anCount = ((buf[6] & 0xFF) << 8) | (buf[7] & 0xFF);
                            int nsCount = ((buf[8] & 0xFF) << 8) | (buf[9] & 0xFF);
                            int arCount = ((buf[10] & 0xFF) << 8) | (buf[11] & 0xFF);
                            int pos = 12;
                            for (int i = 0; i < qdCount && pos < len; i++) {
                                StringBuilder tmp = new StringBuilder();
                                pos = readDnsName(buf, len, pos, tmp) + 4;
                            }
                            int totalRr = anCount + nsCount + arCount;
                            for (int i = 0; i < totalRr && pos + 10 <= len; i++) {
                                StringBuilder rrName = new StringBuilder();
                                pos = readDnsName(buf, len, pos, rrName);
                                if (pos + 10 > len) break;
                                int rrType = ((buf[pos] & 0xFF) << 8) | (buf[pos + 1] & 0xFF);
                                int rdLen = ((buf[pos + 8] & 0xFF) << 8) | (buf[pos + 9] & 0xFF);
                                int rdataPos = pos + 10;
                                pos = rdataPos + rdLen;
                                if (pos > len) break;
                                if (rrType == 1 && rdLen == 4) {
                                    String ipStr = (buf[rdataPos] & 0xFF) + "." + (buf[rdataPos + 1] & 0xFF) + "." + (buf[rdataPos + 2] & 0xFF) + "." + (buf[rdataPos + 3] & 0xFF);
                                    if (isLanOrVpnIpv4(ipStr) && !ipStr.equals(ownIpRef)) {
                                        liveIps.add(ipStr);
                                        String rrStr = rrName.toString();
                                        mdnsTargetToIp.put(rrStr.toLowerCase(Locale.ROOT), ipStr);
                                        String cleanHost = rrStr.replaceAll("\\\\.local\\\\.?$", "").trim();
                                        if (!cleanHost.isEmpty() && !netbiosNames.containsKey(ipStr)) {
                                            netbiosNames.put(ipStr, cleanHost);
                                        }
                                    }
                                } else if (rrType == 33 && rdLen > 6) {
                                    int srvPort = ((buf[rdataPos + 4] & 0xFF) << 8) | (buf[rdataPos + 5] & 0xFF);
                                    StringBuilder target = new StringBuilder();
                                    readDnsName(buf, len, rdataPos + 6, target);
                                    if (srvPort > 0) {
                                        mdnsSrvs.add(new String[] { rrName.toString(), target.toString().toLowerCase(Locale.ROOT), String.valueOf(srvPort) });
                                    }
                                }
                            }
                        } catch (SocketTimeoutException ignored) {
                        }
                    }

                    for (String[] srv : mdnsSrvs) {
                        String srvName = srv[0];
                        String target = srv[1];
                        int srvPort = Integer.parseInt(srv[2]);
                        String ip = mdnsTargetToIp.get(target);
                        if (ip != null && !ip.equals(ownIpRef)) {
                            mdnsServiceByIp.put(ip, (mdnsServiceByIp.getOrDefault(ip, "") + " " + srvName).trim());
                            String friendly = srvName;
                            int dotTcp = srvName.indexOf("._");
                            if (dotTcp > 0) friendly = srvName.substring(0, dotTcp);
                            String proto = null;
                            if (srvName.contains("._smb")) proto = "SMB";
                            else if (srvName.contains("._ftp")) proto = "FTP";
                            else if (srvName.contains("._webdav")) proto = "WebDAV";
                            else if (srvName.contains("._pivot")) proto = "Wi-Fi (LAN)";
                            if (proto != null) {
                                recorder.add(ip, srvPort, friendly + " (" + proto + ") · " + ip, proto, 10, srvName);
                            } else if (!friendly.isEmpty() && !netbiosNames.containsKey(ip)) {
                                netbiosNames.put(ip, friendly);
                            }
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ms != null) {
                        try { ms.close(); } catch (Exception ignored) {}
                    }
                    udpLatch.countDown();
                }
            });

            // 1D: WS-Discovery Probe (239.255.255.250:3702)
            udpPool.submit(() -> {
                MulticastSocket ds = null;
                try {
                    ds = new MulticastSocket();
                    if (wifiIface != null) {
                        try { ds.setNetworkInterface(wifiIface); } catch (Exception ignored) {}
                    }
                    bindDatagramSocketToWifi(ds, wifiNet);
                    ds.setTimeToLive(4);
                    ds.setSoTimeout(450);
                    String msgId1 = "urn:uuid:" + java.util.UUID.randomUUID().toString();
                    String wsdEmpty = "<?xml version=\\"1.0\\" encoding=\\"utf-8\\"?>"
                        + "<soap:Envelope xmlns:soap=\\"http://www.w3.org/2003/05/soap-envelope\\" "
                        + "xmlns:wsa=\\"http://schemas.xmlsoap.org/ws/2004/08/addressing\\" "
                        + "xmlns:wsd=\\"http://schemas.xmlsoap.org/ws/2005/04/discovery\\">"
                        + "<soap:Header>"
                        + "<wsa:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</wsa:To>"
                        + "<wsa:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</wsa:Action>"
                        + "<wsa:MessageID>" + msgId1 + "</wsa:MessageID>"
                        + "</soap:Header>"
                        + "<soap:Body><wsd:Probe/></soap:Body>"
                        + "</soap:Envelope>";
                    String msgId2 = "urn:uuid:" + java.util.UUID.randomUUID().toString();
                    String wsdDev = "<?xml version=\\"1.0\\" encoding=\\"utf-8\\"?>"
                        + "<soap:Envelope xmlns:soap=\\"http://www.w3.org/2003/05/soap-envelope\\" "
                        + "xmlns:wsa=\\"http://schemas.xmlsoap.org/ws/2004/08/addressing\\" "
                        + "xmlns:wsd=\\"http://schemas.xmlsoap.org/ws/2005/04/discovery\\" "
                        + "xmlns:wsdp=\\"http://schemas.xmlsoap.org/ws/2006/02/devprof\\">"
                        + "<soap:Header>"
                        + "<wsa:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</wsa:To>"
                        + "<wsa:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</wsa:Action>"
                        + "<wsa:MessageID>" + msgId2 + "</wsa:MessageID>"
                        + "</soap:Header>"
                        + "<soap:Body><wsd:Probe><wsd:Types>wsdp:Device</wsd:Types></wsd:Probe></soap:Body>"
                        + "</soap:Envelope>";
                    byte[] payload1 = wsdEmpty.getBytes(StandardCharsets.UTF_8);
                    byte[] payload2 = wsdDev.getBytes(StandardCharsets.UTF_8);
                    InetAddress group = InetAddress.getByName("239.255.255.250");
                    try {
                        ds.send(new DatagramPacket(payload1, payload1.length, group, 3702));
                        ds.send(new DatagramPacket(payload2, payload2.length, group, 3702));
                    } catch (Exception boundWsdEx) {
                        try { ds.close(); } catch (Exception ignored) {}
                        ds = new MulticastSocket();
                        ds.setTimeToLive(4);
                        ds.setSoTimeout(450);
                        ds.send(new DatagramPacket(payload1, payload1.length, group, 3702));
                        ds.send(new DatagramPacket(payload2, payload2.length, group, 3702));
                    }

                    long deadline = System.currentTimeMillis() + 2400;
                    byte[] buf = new byte[4096];
                    Pattern wsdIpPat = Pattern.compile("https?://([0-9]+\\\\.[0-9]+\\\\.[0-9]+\\\\.[0-9]+)");
                    while (System.currentTimeMillis() < deadline) {
                        try {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            ds.receive(p);
                            String senderIp = p.getAddress().getHostAddress();
                            if (senderIp != null && !senderIp.equals(ownIpRef) && isLanOrVpnIpv4(senderIp)) {
                                helperRef.probeImmediate(senderIp);
                            }
                            String xml = new String(buf, 0, p.getLength(), StandardCharsets.UTF_8);
                            Matcher xm = wsdIpPat.matcher(xml);
                            while (xm.find()) {
                                String xIp = xm.group(1);
                                if (xIp != null && !xIp.equals(ownIpRef) && isLanOrVpnIpv4(xIp)) {
                                    helperRef.probeImmediate(xIp);
                                }
                            }
                        } catch (SocketTimeoutException ignored) {
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                    udpLatch.countDown();
                }
            });

            // 1E: Pivot UDP 8765 Broadcast & Unicast Discovery (discovers Pivot background mobile/PC services immediately)
            udpPool.submit(() -> {
                DatagramSocket ds = null;
                try {
                    ds = new DatagramSocket();
                    bindDatagramSocketToWifi(ds, wifiNet);
                    ds.setBroadcast(true);
                    ds.setSoTimeout(400);
                    byte[] pingBytes = "PIVOT".getBytes(StandardCharsets.UTF_8);
                    if (subnetRef != null) {
                        try {
                            ds.send(new DatagramPacket(pingBytes, pingBytes.length, InetAddress.getByName(subnetRef + ".255"), 8765));
                        } catch (Exception ignored) {}
                        for (int octet = 1; octet <= 254; octet++) {
                            String ip = subnetRef + "." + octet;
                            if (ip.equals(ownIpRef)) continue;
                            try {
                                ds.send(new DatagramPacket(pingBytes, pingBytes.length, InetAddress.getByName(ip), 8765));
                                if ((octet & 15) == 0) Thread.sleep(2);
                            } catch (Exception ignored) {}
                        }
                    }
                    long deadline = System.currentTimeMillis() + 2200;
                    byte[] buf = new byte[1024];
                    while (System.currentTimeMillis() < deadline) {
                        try {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            ds.receive(p);
                            String senderIp = p.getAddress().getHostAddress();
                            if (senderIp == null || senderIp.equals(ownIpRef) || !isLanOrVpnIpv4(senderIp)) continue;
                            String body = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim();
                            if (body.startsWith("{")) {
                                JSONObject json = new JSONObject(body);
                                if (json.optBoolean("pivot", false)) {
                                    String dName = json.optString("deviceName", "").trim();
                                    String dType = json.optString("deviceType", "mobile").trim();
                                    int dPort = json.optInt("port", 8765);
                                    if (!dName.isEmpty()) pivotUdpNameByIp.put(senderIp, dName);
                                    if (!dType.isEmpty()) pivotUdpTypeByIp.put(senderIp, dType);
                                    liveIps.add(senderIp);
                                    helperRef.probeImmediate(senderIp);
                                    if (dPort > 0) {
                                        String lbl = probeFileShareHttpLabel(senderIp, dPort, wifiNet, false);
                                        if (lbl != null || !dName.isEmpty()) {
                                            recorder.add(senderIp, dPort, lbl != null ? lbl : dName, "Wi-Fi (LAN)", 8, null);
                                        }
                                    }
                                }
                            }
                        } catch (SocketTimeoutException ignored) {
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                    udpLatch.countDown();
                }
            });

            // 2. Phase A1: Clean dedicated TCP scan for Windows / NAS SMB (port 445)
            if (!targetIps.isEmpty()) {
                ExecutorService poolA1 = Executors.newFixedThreadPool(24);
                CountDownLatch latchA1 = new CountDownLatch(targetIps.size());
                AtomicInteger completedIps1 = new AtomicInteger(0);

                for (final String host : targetIps) {
                    poolA1.submit(() -> {
                        try {
                            long t0 = System.currentTimeMillis();
                            try (Socket s = connectLanSocket(host, 445, 850, wifiNet, false)) {
                                int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                recorder.add(host, 445, null, "SMB", latency, null);
                            } catch (java.net.ConnectException refusedEx) {
                                liveIps.add(host);
                            } catch (Exception ignored) {
                            }
                        } finally {
                            int done = completedIps1.incrementAndGet();
                            if (done == 1 || done % 6 == 0 || done == totalHosts) {
                                emitLanScanProgress(Math.max(1, done / 2), totalHosts, ownIpRef, subnetRef);
                            }
                            latchA1.countDown();
                        }
                    });
                }
                try {
                    latchA1.await(11, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                }
                poolA1.shutdownNow();

                // Safety net: if VPN wifiNet binding silently dropped SYNs and found 0 SMB hosts, retry 445 via default routing
                boolean anySmbFound = false;
                for (String k : foundMap.keySet()) {
                    if (k.endsWith(":445")) {
                        anySmbFound = true;
                        break;
                    }
                }
                if (!anySmbFound && wifiNet != null) {
                    ExecutorService poolSmbRetry = Executors.newFixedThreadPool(24);
                    CountDownLatch latchSmbRetry = new CountDownLatch(targetIps.size());
                    for (final String host : targetIps) {
                        poolSmbRetry.submit(() -> {
                            try {
                                long t0 = System.currentTimeMillis();
                                try (Socket s = connectLanSocket(host, 445, 700, null, false)) {
                                    int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                    recorder.add(host, 445, null, "SMB", latency, null);
                                } catch (java.net.ConnectException refusedEx) {
                                    liveIps.add(host);
                                } catch (Exception ignored) {
                                }
                            } finally {
                                latchSmbRetry.countDown();
                            }
                        });
                    }
                    try {
                        latchSmbRetry.await(9, TimeUnit.SECONDS);
                    } catch (InterruptedException ignored) {
                    }
                    poolSmbRetry.shutdownNow();
                }

                // Phase A2: Pivot Share (8765) + FTP (2121/21) + WebDAV (5005)
                final int[] secondaryPrimaryPorts = new int[] { 8765, 2121, 21, 5005 };
                final int totalTasks2 = targetIps.size() * secondaryPrimaryPorts.length;
                ExecutorService poolA2 = Executors.newFixedThreadPool(36);
                CountDownLatch latchA2 = new CountDownLatch(totalTasks2);
                AtomicInteger completedIps2 = new AtomicInteger(0);
                final Map<String, AtomicInteger> perIpRem2 = new ConcurrentHashMap<>();
                for (String ip : targetIps) {
                    perIpRem2.put(ip, new AtomicInteger(secondaryPrimaryPorts.length));
                }

                for (final String host : targetIps) {
                    for (final int port : secondaryPrimaryPorts) {
                        poolA2.submit(() -> {
                            try {
                                long t0 = System.currentTimeMillis();
                                if (port == 2121 || port == 21) {
                                    if (probeFtpBanner(host, port, wifiNet)) {
                                        int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                        recorder.add(host, port, null, "FTP", latency, null);
                                    }
                                } else {
                                    try (Socket s = connectLanSocket(host, port, 380, wifiNet, false)) {
                                        int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                        if (port == 8765) {
                                            String lbl = probeFileShareHttpLabel(host, port, wifiNet, false);
                                            if (lbl != null) {
                                                recorder.add(host, port, lbl, "Wi-Fi (LAN)", latency, null);
                                            }
                                        } else {
                                            recorder.add(host, port, null, "WebDAV", latency, null);
                                        }
                                    } catch (java.net.ConnectException refusedEx) {
                                        liveIps.add(host);
                                    } catch (Exception ignored) {
                                    }
                                }
                            } finally {
                                AtomicInteger rem = perIpRem2.get(host);
                                if (rem != null && rem.decrementAndGet() == 0) {
                                    int done = completedIps2.incrementAndGet();
                                    if (done == 1 || done % 8 == 0 || done == totalHosts) {
                                        emitLanScanProgress((totalHosts / 2) + (done / 2), totalHosts, ownIpRef, subnetRef);
                                    }
                                }
                                latchA2.countDown();
                            }
                        });
                    }
                }
                try {
                    latchA2.await(6, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                }
                poolA2.shutdownNow();
            }

            try { udpLatch.await(400, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
            udpPool.shutdownNow();
            instantProbePool.shutdown();
            try { instantProbePool.awaitTermination(1500, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
            instantProbePool.shutdownNow();

            // Refresh ARP cache after subnet sweep to catch newly resolved phones/devices
            Map<String, String> freshArp = readArpNeighborMap(ownIpRef);
            for (Map.Entry<String, String> ent : freshArp.entrySet()) {
                liveIps.add(ent.getKey());
                if (!ent.getValue().isEmpty() || !arpMacByIp.containsKey(ent.getKey())) {
                    arpMacByIp.put(ent.getKey(), ent.getValue());
                }
            }

            // 4. Phase B: Name resolution + deep-probe + passive mobile/Wi-Fi classification
            if (!liveIps.isEmpty()) {
                final int[] secondaryPorts = new int[] {
                    445, 139, 5000, 5001, 5006, 8080, 9999, 3721, 2221
                };
                ExecutorService poolB = Executors.newFixedThreadPool(24);
                CountDownLatch latchB = new CountDownLatch(liveIps.size());
                for (final String liveHost : liveIps) {
                    poolB.submit(() -> {
                        try {
                            String friendly = netbiosNames.get(liveHost);
                            if (friendly == null || friendly.isEmpty()) {
                                friendly = resolveFriendlyHostName(liveHost, wifiNet);
                                if (friendly != null && !friendly.isEmpty()) {
                                    netbiosNames.put(liveHost, friendly);
                                }
                            }
                            if (friendly != null && !friendly.isEmpty()) {
                                JSObject existingSmb = foundMap.get(liveHost + ":445");
                                if (existingSmb != null) {
                                    recorder.add(liveHost, 445, friendly + " (SMB) · " + liveHost, "SMB", existingSmb.optInt("latencyMs", 10), null);
                                }
                            }
                            for (int port : secondaryPorts) {
                                if (port == 445 && foundMap.containsKey(liveHost + ":445")) continue;
                                if (port == 139 && foundMap.containsKey(liveHost + ":445")) continue;
                                long t0 = System.currentTimeMillis();
                                if (port == 9999 || port == 3721 || port == 2221) {
                                    if (probeFtpBanner(liveHost, port, wifiNet)) {
                                        int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                        recorder.add(liveHost, port, null, "FTP", latency, null);
                                    }
                                    continue;
                                }
                                if (port == 8080 || port == 5000 || port == 5001) {
                                    String label = probeFileShareHttpLabel(liveHost, port, wifiNet, true);
                                    if (label != null) {
                                        int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                        recorder.add(liveHost, port, label, label.startsWith("WebDAV") ? "WebDAV" : "Wi-Fi (LAN)", latency, null);
                                    }
                                    continue;
                                }
                                try (Socket s = connectLanSocket(liveHost, port, port == 445 ? 850 : 350, wifiNet, true)) {
                                    int latency = (int) Math.max(1, System.currentTimeMillis() - t0);
                                    recorder.add(liveHost, port, null, null, latency, null);
                                } catch (Exception ignored) {
                                }
                            }

                            // If no file share port was open on this live host, probe passive mobile ports & emit it
                            if (!openShareIps.contains(liveHost) && !liveHost.equals(ownIpRef)) {
                                int openMobilePort = 0;
                                for (int mp : new int[] { 62078, 5555, 1716 }) {
                                    try (Socket ms = connectLanSocket(liveHost, mp, 380, wifiNet, false)) {
                                        openMobilePort = mp;
                                        break;
                                    } catch (Exception ignored) {
                                    }
                                }

                                String mac = arpMacByIp.getOrDefault(liveHost, "");
                                String vendor = identifyAndroidMobileVendor(mac);
                                boolean laaMac = isLocallyAdministeredMac(mac);
                                String mdnsSvcs = mdnsServiceByIp.getOrDefault(liveHost, "").toLowerCase(Locale.ROOT);
                                String pName = pivotUdpNameByIp.get(liveHost);
                                String pType = pivotUdpTypeByIp.get(liveHost);
                                boolean hasAppleMdns = mdnsSvcs.contains("_apple-mobdev2") || mdnsSvcs.contains("_companion-link") || mdnsSvcs.contains("_airplay");
                                boolean hasAndroidMdns = mdnsSvcs.contains("_adb-tls") || mdnsSvcs.contains("_kdeconnect");
                                boolean isGateway = liveHost.endsWith(".1") || liveHost.endsWith(".254");
                                String devType = "device";
                                String displayLabel = friendly != null && !friendly.isEmpty() ? friendly : null;
                                String hintText = !mac.isEmpty() ? "Détecté sur le réseau Wi-Fi (ARP)" : "Appareil actif sur le Wi-Fi";

                                if (pName != null && !pName.isEmpty()) {
                                    devType = (pType != null && !pType.isEmpty()) ? pType : "mobile";
                                    displayLabel = pName;
                                    hintText = "Application Pivot détectée (partage fermé)";
                                } else if (openMobilePort == 62078 || hasAppleMdns) {
                                    devType = "mobile";
                                    if (displayLabel == null) displayLabel = "iPhone / iPad";
                                    hintText = openMobilePort == 62078 ? "iPhone / iPad détecté sur le Wi-Fi (Apple)" : "Appareil Apple détecté (mDNS)";
                                } else if (openMobilePort == 5555 || openMobilePort == 1716 || hasAndroidMdns) {
                                    devType = "mobile";
                                    if (displayLabel == null) displayLabel = vendor != null ? ("Mobile " + vendor) : "Mobile Android";
                                    hintText = openMobilePort == 5555 ? "Android détecté (ADB Wi-Fi)" : "Mobile Android détecté sur le Wi-Fi";
                                } else if (isMobileDeviceName(displayLabel)) {
                                    devType = "mobile";
                                    hintText = vendor != null ? ("Mobile " + vendor + " détecté sur le Wi-Fi") : "Mobile détecté sur le Wi-Fi";
                                } else if (vendor != null) {
                                    devType = "mobile";
                                    if (displayLabel == null) displayLabel = "Apple".equals(vendor) ? "iPhone / Appareil Apple" : ("Mobile " + vendor);
                                    hintText = "Détecté sur le Wi-Fi (" + vendor + ")";
                                } else if (laaMac && !isGateway) {
                                    devType = "mobile";
                                    if (displayLabel == null) displayLabel = "Mobile Wi-Fi · " + liveHost;
                                    hintText = "Mobile détecté (adresse Wi-Fi privée)";
                                } else {
                                    if (displayLabel == null) displayLabel = "Appareil Wi-Fi · " + liveHost;
                                }

                                if (!(isGateway && !"mobile".equals(devType) && pName == null)) {
                                    String passiveKey = liveHost + ":0";
                                    JSObject pObj = new JSObject();
                                    pObj.put("id", passiveKey);
                                    pObj.put("host", liveHost);
                                    pObj.put("port", 0);
                                    pObj.put("name", displayLabel);
                                    pObj.put("protocol", "Wi-Fi (LAN)");
                                    pObj.put("latencyMs", 5);
                                    pObj.put("corsReadable", false);
                                    pObj.put("shareAvailable", false);
                                    pObj.put("deviceType", devType);
                                    pObj.put("hint", hintText);
                                    if (!mac.isEmpty()) pObj.put("macAddress", mac);
                                    if (foundMap.putIfAbsent(passiveKey, pObj) == null) {
                                        emitLanHostFound(pObj);
                                    }
                                }
                            }
                        } finally {
                            latchB.countDown();
                        }
                    });
                }
                try {
                    latchB.await(6, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                }
                poolB.shutdownNow();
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
            res.put("permissionDenied", false);
            call.resolve(res);
        }).start();
    }

    private interface RunnableFunctionProbeHostHelper {
        void probeImmediate(String ip);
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

    private Socket connectFtpPassiveDataSocket(String ctrlHost, InetSocketAddress dataAddr, int timeoutMs, Network wifiNet) throws Exception {
        String dataHost = dataAddr.getHostString();
        int dataPort = dataAddr.getPort();
        String cleanCtrlHost = sanitizeRemoteHost(ctrlHost);
        // When connecting via Tailscale (100.x or *.ts.net), FTP servers often report their local 192.168/127.0.0.1/0.0.0.0 IP in PASV.
        boolean pasvUnroutable = dataHost == null || dataHost.isEmpty() || dataHost.equals("0.0.0.0") || dataHost.startsWith("127.");
        if (!pasvUnroutable && !dataHost.equalsIgnoreCase(cleanCtrlHost)) {
            try {
                return connectLanSocket(dataHost, dataPort, Math.min(timeoutMs, 2500), wifiNet, true);
            } catch (Exception ignored) {
                // Fall back to the control host (Tailscale IP / DNS) on the same PASV data port
            }
        }
        return connectLanSocket(cleanCtrlHost, dataPort, timeoutMs, wifiNet, true);
    }

    private Socket openAndLoginFtpSingle(String host, int port, String u, String p, Network wifiNet, BufferedReader[] outReader, OutputStream[] outCtrl) throws Exception {
        Socket ctrl = connectLanSocket(host, port, 5000, wifiNet, true);
        try {
            ctrl.setSoTimeout(10000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(ctrl.getInputStream(), StandardCharsets.UTF_8));
            OutputStream ctrlOut = ctrl.getOutputStream();
            readFtpResponse(reader);
            ctrlOut.write(("USER " + u + "\\r\\n").getBytes(StandardCharsets.UTF_8));
            ctrlOut.flush();
            String uResp = readFtpResponse(reader);
            if (uResp.startsWith("331")) {
                ctrlOut.write(("PASS " + p + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                ctrlOut.flush();
                String pResp = readFtpResponse(reader);
                if (!pResp.startsWith("230") && !pResp.startsWith("200")) {
                    throw new Exception("AUTH_REQUIRED: Authentification FTP refusée : " + pResp);
                }
            } else if (uResp.startsWith("5")) {
                throw new Exception("AUTH_REQUIRED: Identifiant FTP refusé : " + uResp);
            }
            ctrlOut.write("TYPE I\\r\\n".getBytes(StandardCharsets.UTF_8));
            ctrlOut.flush();
            readFtpResponse(reader);
            outReader[0] = reader;
            outCtrl[0] = ctrlOut;
            return ctrl;
        } catch (Exception ex) {
            try { ctrl.close(); } catch (Exception ignored) {}
            throw ex;
        }
    }

    private Socket connectAndLoginFtp(String host, int port, String user, String pass, boolean anonymous, Network wifiNet, BufferedReader[] outReader, OutputStream[] outCtrl) throws Exception {
        String cleanUser = user == null ? "" : user.trim();
        String cleanPass = pass == null ? "" : pass;
        boolean isAnon = anonymous || cleanUser.isEmpty() || cleanUser.equalsIgnoreCase("invité") || cleanUser.equalsIgnoreCase("anonymous") || cleanUser.equalsIgnoreCase("guest");
        if (!isAnon) {
            return openAndLoginFtpSingle(host, port, cleanUser, cleanPass, wifiNet, outReader, outCtrl);
        }
        String[][] attempts = new String[][] {
            { "anonymous", "" },
            { "anonymous", "pivot@local" },
            { "guest", "" },
            { "ftp", "" }
        };
        Exception lastEx = null;
        for (String[] pair : attempts) {
            try {
                return openAndLoginFtpSingle(host, port, pair[0], pair[1], wifiNet, outReader, outCtrl);
            } catch (Exception ex) {
                lastEx = ex;
                String msg = ex.getMessage() != null ? ex.getMessage() : "";
                if (!msg.startsWith("AUTH_REQUIRED:")) {
                    throw ex;
                }
            }
        }
        throw lastEx != null ? lastEx : new Exception("AUTH_REQUIRED: Ce serveur FTP exige un identifiant et un mot de passe.");
    }

    @PluginMethod
    public void browseFtp(PluginCall call) {
        String host = sanitizeRemoteHost(call.getString("host", ""));
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String path = call.getString("path", "/");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                BufferedReader reader = rArr[0];
                OutputStream ctrlOut = oArr[0];
                if (path != null && !path.isEmpty() && !path.equals("/")) {
                    ctrlOut.write(("CWD " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    ctrlOut.flush();
                    readFtpResponse(reader);
                }
                InetSocketAddress dataAddr = openFtpPassiveSocket(reader, ctrlOut);
                try (Socket dataSock = connectFtpPassiveDataSocket(host, dataAddr, 5000, wifiNet)) {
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
                String rawMsg = ex.getMessage() != null ? ex.getMessage() : "";
                if (rawMsg.startsWith("AUTH_REQUIRED:")) {
                    call.reject(rawMsg);
                } else {
                    call.reject(formatLanConnectionError(ex, host, port, "Erreur FTP"));
                }
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void downloadFtpFile(PluginCall call) {
        String host = sanitizeRemoteHost(call.getString("host", ""));
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String path = call.getString("path", "");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                try (Socket dataSock = connectFtpPassiveDataSocket(host, dataAddr, 5000, wifiNet)) {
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
                call.reject(formatLanConnectionError(ex, host, port, "Erreur téléchargement FTP"));
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void uploadFtpFile(PluginCall call) {
        String host = sanitizeRemoteHost(call.getString("host", ""));
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String path = call.getString("path", "");
        String dataBase64 = call.getString("dataBase64", "");
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                try (Socket dataSock = connectFtpPassiveDataSocket(host, dataAddr, 5000, wifiNet)) {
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
                call.reject(formatLanConnectionError(ex, host, port, "Erreur envoi FTP"));
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void createFtpFolder(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String path = call.getString("path", "").trim();
        if (host.isEmpty() || path.isEmpty()) {
            call.reject("Chemin du dossier FTP requis.");
            return;
        }
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                oArr[0].write(("MKD " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                oArr[0].flush();
                String resp = readFtpResponse(rArr[0]);
                if (resp.startsWith("5")) {
                    call.reject("Création dossier FTP refusée : " + resp);
                    return;
                }
                JSObject res = new JSObject();
                res.put("created", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur création dossier FTP"));
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    private void deleteFtpDirectoryRecursive(
        BufferedReader reader,
        OutputStream ctrlOut,
        Network wifiNet,
        String dirPath
    ) throws Exception {
        ctrlOut.write(("CWD " + dirPath + "\\r\\n").getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        String cwdResp = readFtpResponse(reader);
        if (!cwdResp.startsWith("5")) {
            InetSocketAddress dataAddr = openFtpPassiveSocket(reader, ctrlOut);
            List<String[]> children = new ArrayList<>();
            try (Socket dataSock = connectLanSocket(dataAddr.getHostString(), dataAddr.getPort(), 5000, wifiNet, true)) {
                ctrlOut.write("LIST\\r\\n".getBytes(StandardCharsets.UTF_8));
                ctrlOut.flush();
                readFtpResponse(reader);
                BufferedReader dataReader = new BufferedReader(new InputStreamReader(dataSock.getInputStream(), StandardCharsets.UTF_8));
                String line;
                while ((line = dataReader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.isEmpty()) continue;
                    String[] tokens = trimmed.split("\\\\s+", 9);
                    if (tokens.length < 9) continue;
                    String name = tokens[8];
                    if (name.equals(".") || name.equals("..")) continue;
                    children.add(new String[] { name, trimmed.startsWith("d") ? "1" : "0" });
                }
            }
            readFtpResponse(reader);
            String prefix = dirPath.replaceAll("/+$", "");
            for (String[] child : children) {
                String childPath = prefix + "/" + child[0];
                if ("1".equals(child[1])) {
                    deleteFtpDirectoryRecursive(reader, ctrlOut, wifiNet, childPath);
                } else {
                    ctrlOut.write(("DELE " + childPath + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    ctrlOut.flush();
                    readFtpResponse(reader);
                }
            }
        }
        ctrlOut.write("CWD /\\r\\n".getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        readFtpResponse(reader);
        ctrlOut.write(("RMD " + dirPath + "\\r\\n").getBytes(StandardCharsets.UTF_8));
        ctrlOut.flush();
        String rmdResp = readFtpResponse(reader);
        if (rmdResp.startsWith("5")) {
            throw new Exception("Suppression dossier FTP refusée : " + rmdResp);
        }
    }

    @PluginMethod
    public void deleteFtpPath(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String path = call.getString("path", "").trim();
        boolean isDirectory = Boolean.TRUE.equals(call.getBoolean("isDirectory", false));
        if (host.isEmpty() || path.isEmpty() || path.equals("/")) {
            call.reject("Chemin FTP invalide.");
            return;
        }
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                if (isDirectory) {
                    deleteFtpDirectoryRecursive(rArr[0], oArr[0], wifiNet, path);
                } else {
                    oArr[0].write(("DELE " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String resp = readFtpResponse(rArr[0]);
                    if (resp.startsWith("5")) {
                        call.reject("Suppression FTP refusée : " + resp);
                        return;
                    }
                }
                JSObject res = new JSObject();
                res.put("deleted", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur suppression FTP"));
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void renameFtpPath(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 21);
        String user = call.getString("username", "anonymous");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String fromPath = call.getString("fromPath", "").trim();
        String toPath = call.getString("toPath", "").trim();
        if (host.isEmpty() || fromPath.isEmpty() || toPath.isEmpty()) {
            call.reject("Chemins FTP requis pour renommer ou déplacer.");
            return;
        }
        if (fromPath.contains("\\r") || fromPath.contains("\\n") || toPath.contains("\\r") || toPath.contains("\\n")) {
            call.reject("Nom de fichier FTP invalide.");
            return;
        }
        new Thread(() -> {
            Socket ctrl = null;
            try {
                Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                oArr[0].write(("RNFR " + fromPath + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                oArr[0].flush();
                String r1 = readFtpResponse(rArr[0]);
                if (r1.startsWith("5") || r1.startsWith("4")) {
                    call.reject("Source FTP introuvable : " + r1);
                    return;
                }
                oArr[0].write(("RNTO " + toPath + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                oArr[0].flush();
                String r2 = readFtpResponse(rArr[0]);
                if (r2.startsWith("5") || r2.startsWith("4")) {
                    call.reject("Déplacement / renommage FTP refusé : " + r2);
                    return;
                }
                JSObject res = new JSObject();
                res.put("renamed", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur renommage FTP"));
            } catch (Throwable ex) {
                String msg = ex.getMessage();
                call.reject("Erreur renommage FTP : " + (msg != null && !msg.isEmpty() ? msg : ex.getClass().getSimpleName()));
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Throwable ignored) {}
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
        allowedMethods.add("MOVE");
        allowedMethods.add("COPY");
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

                    Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
                    Socket sock;
                    if ("https".equals(proto)) {
                        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                        Socket raw = connectLanSocket(host, port, 15000, wifiNet, true);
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
                        sock = connectLanSocket(host, port, 15000, wifiNet, true);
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
    // Native SMB2/SMB3 Client (via SMBJ + Rapid7 DCE-RPC)
    // =========================================================================

    private SmbConfig buildSmbConfig(int soTimeoutSec, int dialectMode, SocketFactory socketFactory) {
        SmbConfig.Builder builder = SmbConfig.builder()
            .withTimeout(10, TimeUnit.SECONDS)
            .withSoTimeout(soTimeoutSec, TimeUnit.SECONDS)
            .withSecurityProvider(new BCSecurityProvider())
            .withSigningRequired(false)
            .withEncryptData(false)
            .withDfsEnabled(false);

        if (dialectMode == 1) {
            // Pure SMB2 fallback for routers/devices with incomplete SMB3 implementation
            builder.withMultiProtocolNegotiate(false)
                .withDialects(SMB2Dialect.SMB_2_1, SMB2Dialect.SMB_2_0_2);
        } else if (dialectMode == 2) {
            // Legacy SMB1->SMB2 multi-protocol negotiate fallback
            builder.withMultiProtocolNegotiate(true)
                .withDialects(
                    SMB2Dialect.SMB_3_1_1,
                    SMB2Dialect.SMB_3_0_2,
                    SMB2Dialect.SMB_3_0,
                    SMB2Dialect.SMB_2_1,
                    SMB2Dialect.SMB_2_0_2
                );
        } else {
            // Mode 0 (default): Pure SMB2/SMB3 negotiate (compatible with Windows 11/Samba where SMB1 is disabled)
            builder.withMultiProtocolNegotiate(false)
                .withDialects(
                    SMB2Dialect.SMB_3_1_1,
                    SMB2Dialect.SMB_3_0_2,
                    SMB2Dialect.SMB_3_0,
                    SMB2Dialect.SMB_2_1,
                    SMB2Dialect.SMB_2_0_2
                );
        }

        if (socketFactory != null) {
            builder.withSocketFactory(socketFactory);
        }
        return builder.build();
    }

    private Connection openSmbConnectionWithConfig(
        SMBClient[] outClient,
        String rawHost,
        int port,
        int soTimeoutSec,
        Network wifiNet,
        int dialectMode
    ) throws Exception {
        String host = sanitizeRemoteHost(rawHost);
        int targetPort = port > 0 ? port : 445;
        boolean isTailscaleHost =
            isTailscaleCgnatIpv4(host) ||
            host.toLowerCase(Locale.ROOT).endsWith(".ts.net");
        if (isTailscaleHost) {
            Network tsNet = findTailscaleVpnNetwork();
            if (tsNet != null) {
                SMBClient tsClient = null;
                try {
                    SmbConfig tsCfg = buildSmbConfig(soTimeoutSec, dialectMode, tsNet.getSocketFactory());
                    tsClient = new SMBClient(tsCfg);
                    Connection conn = tsClient.connect(host, targetPort);
                    outClient[0] = tsClient;
                    return conn;
                } catch (Exception firstEx) {
                    if (tsClient != null) {
                        try { tsClient.close(); } catch (Exception ignored) {}
                    }
                }
            }
        } else if (wifiNet != null && isPrivateLanIpv4(host)) {
            SMBClient wifiClient = null;
            try {
                // Use a fast 3s connect timeout when VPN (e.g. Tailscale subnet router) is active so remote subnet routes fall back immediately
                SmbConfig wifiCfg = buildSmbConfig(soTimeoutSec, dialectMode, wifiNet.getSocketFactory());
                wifiClient = new SMBClient(wifiCfg);
                Connection conn = wifiClient.connect(host, targetPort);
                outClient[0] = wifiClient;
                return conn;
            } catch (Exception firstEx) {
                if (wifiClient != null) {
                    try { wifiClient.close(); } catch (Exception ignored) {}
                }
            }
        }
        SMBClient defaultClient = new SMBClient(buildSmbConfig(soTimeoutSec, dialectMode, null));
        try {
            Connection conn = defaultClient.connect(host, targetPort);
            outClient[0] = defaultClient;
            return conn;
        } catch (Exception ex) {
            try { defaultClient.close(); } catch (Exception ignored) {}
            throw ex;
        }
    }

    private boolean isTransportOrReachabilityException(Throwable ex) {
        Throwable cur = ex;
        while (cur != null) {
            if (cur instanceof SocketTimeoutException || cur instanceof java.net.ConnectException) return true;
            String msg = cur.getMessage() != null ? cur.getMessage().toLowerCase(Locale.ROOT) : "";
            if (msg.contains("failed to connect")
                || msg.contains("timed out")
                || msg.contains("ehostunreach")
                || msg.contains("enetunreach")
                || msg.contains("econnrefused")
                || msg.contains("connection refused")) {
                return true;
            }
            cur = cur.getCause();
        }
        return false;
    }

    private boolean isSmbAuthRejection(Throwable ex) {
        Throwable cur = ex;
        while (cur != null) {
            if (cur instanceof SMBApiException) {
                String m = cur.getMessage() != null ? cur.getMessage().toUpperCase(Locale.ROOT) : "";
                if (m.contains("STATUS_LOGON_FAILURE")
                    || m.contains("STATUS_ACCESS_DENIED")
                    || m.contains("STATUS_ACCOUNT_DISABLED")
                    || m.contains("STATUS_WRONG_PASSWORD")
                    || m.contains("STATUS_NO_SUCH_USER")
                    || m.contains("STATUS_ACCOUNT_RESTRICTION")
                    || m.contains("STATUS_PASSWORD_EXPIRED")
                    || m.contains("STATUS_LOGON_TYPE_NOT_GRANTED")
                    || m.contains("STATUS_ACCOUNT_LOCKED_OUT")
                    || m.contains("0XC000006D")
                    || m.contains("0XC0000022")
                    || m.contains("0XC0000072")
                    || m.contains("0XC000006A")
                    || m.contains("0XC0000064")) {
                    return true;
                }
            }
            String m = cur.getMessage() != null ? cur.getMessage().toUpperCase(Locale.ROOT) : "";
            if (m.contains("STATUS_LOGON_FAILURE")
                || m.contains("STATUS_ACCESS_DENIED")
                || m.contains("STATUS_ACCOUNT_DISABLED")
                || m.contains("STATUS_WRONG_PASSWORD")
                || m.contains("STATUS_NO_SUCH_USER")
                || m.contains("STATUS_ACCOUNT_RESTRICTION")
                || m.contains("LOGON_FAILURE")) {
                return true;
            }
            cur = cur.getCause();
        }
        return false;
    }

    private String extractRootDetail(Throwable ex) {
        if (ex == null) return "";
        Throwable cur = ex;
        String best = ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName();
        while (cur != null) {
            if (cur.getMessage() != null && !cur.getMessage().trim().isEmpty()) {
                best = cur.getMessage().trim();
            }
            cur = cur.getCause();
        }
        return best;
    }

    private boolean isPasswordlessUserFlag(String user, boolean anonymous) {
        String cleanUser = user == null ? "" : user.trim();
        String lowerUser = cleanUser.toLowerCase(Locale.ROOT);
        return anonymous
            || cleanUser.isEmpty()
            || lowerUser.equals("invité")
            || lowerUser.equals("invite")
            || lowerUser.equals("anonymous")
            || lowerUser.equals("guest")
            || lowerUser.equals("tout le monde")
            || lowerUser.equals("everyone");
    }

    private AuthenticationContext[] buildPasswordlessContexts() {
        return new AuthenticationContext[] {
            AuthenticationContext.guest(),
            new AuthenticationContext("Guest", new char[0], ""),
            AuthenticationContext.anonymous(),
            new AuthenticationContext("", new char[0], ""),
            new AuthenticationContext("Guest", new char[0], "WORKGROUP"),
            new AuthenticationContext("guest", new char[0], ""),
            new AuthenticationContext("Invité", new char[0], ""),
            new AuthenticationContext("anonymous", new char[0], ""),
            new AuthenticationContext("nobody", new char[0], ""),
            new AuthenticationContext("Everyone", new char[0], ""),
            new AuthenticationContext("Tout le monde", new char[0], "")
        };
    }

    private Session openAndAuthenticateSmb(
        SMBClient[] outClient,
        Connection[] outConn,
        String host,
        int port,
        int soTimeoutSec,
        Network wifiNet,
        String user,
        String pass,
        boolean anonymous
    ) throws Exception {
        String cleanUser = user == null ? "" : user.trim();
        String cleanPass = pass == null ? "" : pass;
        boolean useAnon = isPasswordlessUserFlag(cleanUser, anonymous);

        if (!useAnon) {
            String domain = "";
            String account = cleanUser;
            int bs = cleanUser.indexOf('\\\\');
            if (bs > 0) {
                domain = cleanUser.substring(0, bs);
                account = cleanUser.substring(bs + 1);
            } else {
                int at = cleanUser.indexOf('@');
                if (at > 0) {
                    account = cleanUser.substring(0, at);
                    domain = cleanUser.substring(at + 1);
                }
            }
            Exception credEx = null;
            for (int dialectMode : new int[] { 0, 1, 2 }) {
                SMBClient[] tmpClient = new SMBClient[1];
                Connection conn = null;
                try {
                    conn = openSmbConnectionWithConfig(tmpClient, host, port, soTimeoutSec, wifiNet, dialectMode);
                    Session s = conn.authenticate(new AuthenticationContext(account, cleanPass.toCharArray(), domain));
                    outClient[0] = tmpClient[0];
                    outConn[0] = conn;
                    return s;
                } catch (Exception ex) {
                    if (conn != null) {
                        try { conn.close(); } catch (Exception ignored) {}
                    }
                    if (tmpClient[0] != null) {
                        try { tmpClient[0].close(); } catch (Exception ignored) {}
                    }
                    if (isTransportOrReachabilityException(ex)) {
                        throw ex;
                    }
                    credEx = ex;
                    if (isSmbAuthRejection(ex)) {
                        break;
                    }
                }
            }
            // If user supplied a username with empty password and that failed, try passwordless guest/anonymous before giving up
            if (!cleanPass.isEmpty()) {
                String detail = extractRootDetail(credEx);
                if (isSmbAuthRejection(credEx)) {
                    throw new Exception("AUTH_REQUIRED: Identifiant ou mot de passe SMB refusé (" + detail + ").");
                }
                throw new Exception("Connexion SMB impossible vers " + host + (detail.isEmpty() ? "." : " (" + detail + ")."));
            }
        }

        // Passwordless / Guest / Anonymous: try each context on a BRAND-NEW Connection so a failed NTLM state never taints the next attempt.
        AuthenticationContext[] fullContexts = buildPasswordlessContexts();
        AuthenticationContext[] fallbackContexts = new AuthenticationContext[] {
            AuthenticationContext.guest(),
            AuthenticationContext.anonymous(),
            new AuthenticationContext("", new char[0], ""),
            new AuthenticationContext("Guest", new char[0], "WORKGROUP")
        };

        Exception lastAuthEx = null;
        boolean sawAuthRejection = false;
        int[] dialectModes = new int[] { 0, 1, 2 };
        for (int dialectMode : dialectModes) {
            AuthenticationContext[] list = (dialectMode == 0 || !sawAuthRejection) ? fullContexts : fallbackContexts;
            for (AuthenticationContext ctx : list) {
                SMBClient[] tmpClient = new SMBClient[1];
                Connection conn = null;
                try {
                    conn = openSmbConnectionWithConfig(tmpClient, host, port, soTimeoutSec, wifiNet, dialectMode);
                    Session session = conn.authenticate(ctx);
                    outClient[0] = tmpClient[0];
                    outConn[0] = conn;
                    return session;
                } catch (Exception ex) {
                    if (conn != null) {
                        try { conn.close(); } catch (Exception ignored) {}
                    }
                    if (tmpClient[0] != null) {
                        try { tmpClient[0].close(); } catch (Exception ignored) {}
                    }
                    if (isTransportOrReachabilityException(ex)) {
                        throw ex;
                    }
                    if (isSmbAuthRejection(ex)) {
                        sawAuthRejection = true;
                    }
                    lastAuthEx = ex;
                }
            }
        }

        String detail = extractRootDetail(lastAuthEx);
        if (sawAuthRejection) {
            throw new Exception(
                "AUTH_REQUIRED: " + host + " exige une identification SMB même sans mot de passe créé"
                    + (detail.isEmpty() ? "" : " (" + detail + ")")
                    + ". Sur Windows 10/11, ouvrez Paramètres réseau avancés → Paramètres de partage avancés → Tous les réseaux → Désactivez « Partage protégé par mot de passe » (et vérifiez « Tout le monde » dans Propriétés du dossier → Partage), ou connectez-vous avec votre compte Windows (mot de passe, pas code PIN)."
            );
        }
        throw new Exception(
            "Échec de négociation SMB avec " + host + (detail.isEmpty() ? "." : " (" + detail + ").")
        );
    }

    private List<String> listSmbShareNames(Session session) {
        List<String> shareNames = new ArrayList<>();
        try {
            RPCTransport transport = SMBTransportFactories.SRVSVC.getTransport(session);
            ServerService serverService = new ServerService(transport);
            try {
                List<NetShareInfo1> shares1 = serverService.getShares1();
                for (NetShareInfo1 sh : shares1) {
                    String sName = sh.getNetName() != null ? sh.getNetName().toString() : "";
                    if (!sName.isEmpty() && !sName.endsWith("$") && !shareNames.contains(sName)) {
                        shareNames.add(sName);
                    }
                }
            } catch (Exception lvl1Ex) {
                List<NetShareInfo0> shares0 = serverService.getShares0();
                for (NetShareInfo0 sh : shares0) {
                    String sName = sh.getNetName() != null ? sh.getNetName().toString() : "";
                    if (!sName.isEmpty() && !sName.endsWith("$") && !shareNames.contains(sName)) {
                        shareNames.add(sName);
                    }
                }
            }
        } catch (Exception rpcEx) {
            // Fallback: probe standard share names (FR + EN) if IPC$ enumeration is restricted in Guest/Anonymous mode
            String[] commonShares = new String[] {
                "Public", "Users", "Utilisateurs", "Shared", "Share", "Partage",
                "Documents", "Downloads", "Téléchargements", "Telechargements",
                "Pictures", "Images", "Photos", "Desktop", "Bureau", "Media",
                "Videos", "Vidéos", "Movies", "Films", "Music", "Musique",
                "Data", "Files", "Fichiers", "Freebox", "Disque dur", "NAS", "Disk", "USB", "SharedDocs"
            };
            for (String cand : commonShares) {
                try (Share testShare = session.connectShare(cand)) {
                    if (testShare instanceof DiskShare && !shareNames.contains(cand)) {
                        shareNames.add(cand);
                    }
                } catch (Exception ignored) {
                }
            }
        }
        return shareNames;
    }

    private String formatLanConnectionError(Exception ex, String host, int port, String contextLabel) {
        String cleanHost = sanitizeRemoteHost(host);
        String raw = ex != null && ex.getMessage() != null ? ex.getMessage() : "";
        String lower = raw.toLowerCase(Locale.ROOT);
        if (raw.startsWith("AUTH_REQUIRED:")) {
            return raw;
        }
        if (ex instanceof java.net.UnknownHostException || lower.contains("unknownhost") || lower.contains("unable to resolve host")) {
            return "Nom d'hôte introuvable (" + cleanHost + "). Si vous utilisez Tailscale, vérifiez que Tailscale VPN est connecté et que MagicDNS est activé, ou utilisez l'adresse IP Tailscale (100.x.y.z).";
        }
        if (ex instanceof SocketTimeoutException || lower.contains("failed to connect") || lower.contains("timed out") || lower.contains("ehostunreach") || lower.contains("enetunreach")) {
            if (isTailscaleCgnatIpv4(cleanHost) || cleanHost.toLowerCase(Locale.ROOT).endsWith(".ts.net")) {
                return "Impossible de joindre l'appareil Tailscale (" + cleanHost + "). Vérifiez que Tailscale VPN est actif sur les deux appareils, que le pare-feu Windows/Linux autorise le partage sur le réseau Tailscale (port " + port + "), et que vos ACL Tailscale l'autorisent.";
            }
            return "Impossible de joindre " + cleanHost + " sur le Wi-Fi ou Tailscale. Vérifiez que le PC ou serveur est allumé (même Wi-Fi ou Tailscale actif), que le pare-feu autorise le port " + port + ", et que le dernier fichier .apk est installé avec l’accès réseau local autorisé.";
        }
        if (ex instanceof java.net.ConnectException || lower.contains("econnrefused") || lower.contains("connection refused")) {
            return "Connexion refusée par " + cleanHost + " (port " + port + " fermé). Vérifiez que le partage de fichiers Windows / NAS est activé et autorisé par le pare-feu sur le réseau local / Tailscale.";
        }
        if (!raw.isEmpty()) {
            return contextLabel + " : " + raw;
        }
        return contextLabel + " impossible vers " + cleanHost + ".";
    }

    @PluginMethod
    public void browseSmb(PluginCall call) {
        String host = sanitizeRemoteHost(call.getString("host", ""));
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawPath = call.getString("path", "/");
        String explicitShare = call.getString("shareName", "");

        if (host.isEmpty()) {
            call.reject("Adresse IP SMB requise.");
            return;
        }

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    15,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                String cleanPath = rawPath == null ? "" : rawPath.replaceAll("^/+|/+$", "");
                if (cleanPath.isEmpty() && explicitShare != null && !explicitShare.trim().isEmpty()) {
                    cleanPath = explicitShare.trim().replaceAll("^/+|/+$", "");
                }

                JSArray items = new JSArray();
                if (cleanPath.isEmpty()) {
                    List<String> shareNames = listSmbShareNames(session);
                    // On Windows/Samba, Guest vs Anonymous can authenticate yet see 0 shares on IPC$; retry the alternate passwordless identity if empty
                    if (shareNames.isEmpty() && isPasswordlessUserFlag(user, anonymous)) {
                        AuthenticationContext[] altContexts = new AuthenticationContext[] {
                            AuthenticationContext.anonymous(),
                            new AuthenticationContext("", new char[0], ""),
                            new AuthenticationContext("Guest", new char[0], "WORKGROUP")
                        };
                        for (AuthenticationContext altCtx : altContexts) {
                            SMBClient[] altClient = new SMBClient[1];
                            Connection altConn = null;
                            try {
                                altConn = openSmbConnectionWithConfig(altClient, host, port, 10, wifiNet, 0);
                                Session altSession = altConn.authenticate(altCtx);
                                List<String> altShares = listSmbShareNames(altSession);
                                if (!altShares.isEmpty()) {
                                    shareNames = altShares;
                                    try { altConn.close(); } catch (Exception ignored) {}
                                    try { if (altClient[0] != null) altClient[0].close(); } catch (Exception ignored) {}
                                    break;
                                }
                            } catch (Exception ignored) {
                            } finally {
                                if (altConn != null) {
                                    try { altConn.close(); } catch (Exception ignored) {}
                                }
                                if (altClient[0] != null) {
                                    try { altClient[0].close(); } catch (Exception ignored) {}
                                }
                            }
                        }
                    }

                    for (String sName : shareNames) {
                        JSObject obj = new JSObject();
                        obj.put("name", sName);
                        obj.put("path", "/" + sName);
                        obj.put("isDirectory", true);
                        obj.put("isShare", true);
                        items.put(obj);
                    }

                    JSObject res = new JSObject();
                    res.put("items", items);
                    if (items.length() == 0) {
                        res.put("shareListingWarning", "Connexion réussie, mais cet appareil masque la liste automatique des dossiers partagés. Saisissez le nom exact du partage (ex : Public, Users) ci-dessus.");
                    }
                    call.resolve(res);
                    return;
                }

                String[] parts = cleanPath.split("/", 2);
                String shareName = parts[0];
                String relDir = parts.length > 1 ? parts[1].replace('/', '\\\\') : "";

                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Le partage « " + shareName + " » n'est pas un dossier de fichiers.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    for (FileIdBothDirectoryInformation info : diskShare.list(relDir)) {
                        String fname = info.getFileName();
                        if (fname == null || fname.equals(".") || fname.equals("..")) continue;
                        boolean isDir = (info.getFileAttributes() & 0x10L) != 0;
                        long size = info.getEndOfFile();
                        String itemPath = "/" + shareName + (relDir.isEmpty() ? "" : "/" + relDir.replace('\\\\', '/')) + "/" + fname;

                        JSObject obj = new JSObject();
                        obj.put("name", fname);
                        obj.put("path", itemPath);
                        obj.put("isDirectory", isDir);
                        obj.put("size", size);
                        items.put(obj);
                    }
                } catch (SMBApiException shareEx) {
                    if (isSmbAuthRejection(shareEx)) {
                        throw new Exception(
                            "AUTH_REQUIRED: Accès refusé au partage « " + shareName + " » (" + extractRootDetail(shareEx) + "). Vérifiez que « Tout le monde » a l'autorisation Lecture dans Propriétés du dossier → Partage → Partage avancé → Autorisations (et désactivez « Partage protégé par mot de passe » sous Windows)."
                        );
                    }
                    throw shareEx;
                }

                JSObject res = new JSObject();
                res.put("items", items);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Connexion SMB"));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Exception ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void downloadSmbFile(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawPath = call.getString("path", "");

        String cleanPath = rawPath == null ? "" : rawPath.replaceAll("^/+|/+$", "");
        String[] parts = cleanPath.split("/", 2);
        if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
            call.reject("Chemin de fichier SMB invalide.");
            return;
        }
        String shareName = parts[0];
        String relFile = parts[1].replace('/', '\\\\');

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    20,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Partage SMB invalide.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    try (com.hierynomus.smbj.share.File smbFile = diskShare.openFile(
                        relFile,
                        EnumSet.of(AccessMask.GENERIC_READ),
                        EnumSet.of(FileAttributes.FILE_ATTRIBUTE_NORMAL),
                        SMB2ShareAccess.ALL,
                        SMB2CreateDisposition.FILE_OPEN,
                        EnumSet.of(SMB2CreateOptions.FILE_SEQUENTIAL_ONLY)
                    );
                         InputStream is = smbFile.getInputStream()) {
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] chunk = new byte[65536];
                        int n;
                        while ((n = is.read(chunk)) != -1) {
                            buf.write(chunk, 0, n);
                        }
                        byte[] data = buf.toByteArray();
                        JSObject res = new JSObject();
                        res.put("dataBase64", Base64.encodeToString(data, Base64.NO_WRAP));
                        res.put("size", data.length);
                        call.resolve(res);
                    }
                }
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur téléchargement SMB"));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Exception ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void uploadSmbFile(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawPath = call.getString("path", "");
        String dataBase64 = call.getString("dataBase64", "");

        String cleanPath = rawPath == null ? "" : rawPath.replaceAll("^/+|/+$", "");
        String[] parts = cleanPath.split("/", 2);
        if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
            call.reject("Ouvrez un dossier SMB avant d'envoyer un fichier.");
            return;
        }
        String shareName = parts[0];
        String relFile = parts[1].replace('/', '\\\\');

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    20,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Partage SMB invalide.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    try (com.hierynomus.smbj.share.File smbFile = diskShare.openFile(
                        relFile,
                        EnumSet.of(AccessMask.GENERIC_WRITE, AccessMask.GENERIC_READ),
                        EnumSet.of(FileAttributes.FILE_ATTRIBUTE_NORMAL),
                        SMB2ShareAccess.ALL,
                        SMB2CreateDisposition.FILE_OVERWRITE_IF,
                        null
                    );
                         OutputStream os = smbFile.getOutputStream()) {
                        os.write(bytes);
                        os.flush();
                    }
                }
                JSObject res = new JSObject();
                res.put("uploaded", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur envoi SMB"));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Exception ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void createSmbFolder(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawPath = call.getString("path", "");

        String cleanPath = rawPath == null ? "" : rawPath.replaceAll("^/+|/+$", "");
        String[] parts = cleanPath.split("/", 2);
        if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
            call.reject("Ouvrez d'abord un partage SMB avant de créer un dossier.");
            return;
        }
        String shareName = parts[0];
        String relDir = parts[1].replace('/', '\\\\');

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    15,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Partage SMB invalide.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    String[] segments = relDir.split("\\\\\\\\");
                    StringBuilder acc = new StringBuilder();
                    for (String seg : segments) {
                        if (seg == null || seg.isEmpty()) continue;
                        if (acc.length() > 0) acc.append("\\\\");
                        acc.append(seg);
                        String cur = acc.toString();
                        if (!diskShare.folderExists(cur)) {
                            diskShare.mkdir(cur);
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("created", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur création dossier SMB"));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Exception ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void deleteSmbPath(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawPath = call.getString("path", "");
        boolean isDirectory = Boolean.TRUE.equals(call.getBoolean("isDirectory", false));

        String cleanPath = rawPath == null ? "" : rawPath.replaceAll("^/+|/+$", "");
        String[] parts = cleanPath.split("/", 2);
        if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
            call.reject("Impossible de supprimer la racine du partage SMB.");
            return;
        }
        String shareName = parts[0];
        String relTarget = parts[1].replace('/', '\\\\');

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    20,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Partage SMB invalide.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    if (isDirectory || diskShare.folderExists(relTarget)) {
                        diskShare.rmdir(relTarget, true);
                    } else {
                        diskShare.rm(relTarget);
                    }
                }
                JSObject res = new JSObject();
                res.put("deleted", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur suppression SMB"));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Exception ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void renameSmbPath(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 445);
        String user = call.getString("username", "");
        String pass = call.getString("password", "");
        boolean anonymous = Boolean.TRUE.equals(call.getBoolean("anonymous", false));
        String rawFrom = call.getString("fromPath", "");
        String rawTo = call.getString("toPath", "");

        String cleanFrom = rawFrom == null ? "" : rawFrom.replaceAll("^/+|/+$", "");
        String cleanTo = rawTo == null ? "" : rawTo.replaceAll("^/+|/+$", "");
        String[] fromParts = cleanFrom.split("/", 2);
        String[] toParts = cleanTo.split("/", 2);
        if (host.isEmpty() || fromParts.length < 2 || toParts.length < 2 || fromParts[1].isEmpty() || toParts[1].isEmpty()) {
            call.reject("Chemins SMB invalides pour renommer ou déplacer.");
            return;
        }
        if (!fromParts[0].equalsIgnoreCase(toParts[0])) {
            call.reject("Le déplacement SMB direct doit rester dans le même partage réseau.");
            return;
        }
        String shareName = fromParts[0];
        String relFrom = fromParts[1].replace('/', '\\\\');
        String relTo = toParts[1].replace('/', '\\\\');
        if (relFrom.equals(relTo)) {
            JSObject sameRes = new JSObject();
            sameRes.put("renamed", true);
            call.resolve(sameRes);
            return;
        }
        final boolean replaceIfExist = relFrom.equalsIgnoreCase(relTo);

        new Thread(() -> {
            Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(
                    clientHolder,
                    connHolder,
                    host,
                    port,
                    20,
                    wifiNet,
                    user,
                    pass,
                    anonymous
                );
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) {
                        call.reject("Partage SMB invalide.");
                        return;
                    }
                    DiskShare diskShare = (DiskShare) rawShare;
                    EnumSet<SMB2ShareAccess> shareAccess = EnumSet.of(
                        SMB2ShareAccess.FILE_SHARE_READ,
                        SMB2ShareAccess.FILE_SHARE_WRITE,
                        SMB2ShareAccess.FILE_SHARE_DELETE
                    );
                    if (diskShare.folderExists(relFrom)) {
                        try (Directory smbDir = diskShare.openDirectory(
                            relFrom,
                            EnumSet.of(AccessMask.DELETE, AccessMask.GENERIC_READ),
                            null,
                            shareAccess,
                            SMB2CreateDisposition.FILE_OPEN,
                            null
                        )) {
                            smbDir.rename(relTo, replaceIfExist);
                        }
                    } else {
                        try (com.hierynomus.smbj.share.File smbFile = diskShare.openFile(
                            relFrom,
                            EnumSet.of(AccessMask.DELETE, AccessMask.GENERIC_READ),
                            null,
                            shareAccess,
                            SMB2CreateDisposition.FILE_OPEN,
                            null
                        )) {
                            smbFile.rename(relTo, replaceIfExist);
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("renamed", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(formatLanConnectionError(ex, host, port, "Erreur déplacement / renommage SMB"));
            } catch (Throwable ex) {
                String msg = ex.getMessage();
                call.reject("Erreur déplacement / renommage SMB : " + (msg != null && !msg.isEmpty() ? msg : ex.getClass().getSimpleName()));
            } finally {
                if (connHolder[0] != null) {
                    try { connHolder[0].close(); } catch (Throwable ignored) {}
                }
                if (clientHolder[0] != null) {
                    try { clientHolder[0].close(); } catch (Throwable ignored) {}
                }
            }
        }).start();
    }

    // =========================================================================
    // Native Streaming File Transfers (Zero Size Limit, Direct Java Pipes)
    // =========================================================================

    private void ensureSmbDirectories(DiskShare diskShare, String relFile) throws Exception {
        int lastSlash = relFile.lastIndexOf('\\\\');
        if (lastSlash <= 0) return;
        String dirPart = relFile.substring(0, lastSlash);
        String[] segments = dirPart.split("\\\\\\\\");
        StringBuilder acc = new StringBuilder();
        for (String seg : segments) {
            if (seg == null || seg.isEmpty()) continue;
            if (acc.length() > 0) acc.append("\\\\");
            acc.append(seg);
            String cur = acc.toString();
            if (!diskShare.folderExists(cur)) {
                diskShare.mkdir(cur);
            }
        }
    }

    private void ensureFtpDirectories(BufferedReader reader, OutputStream ctrlOut, String fullFilePath) {
        int lastSlash = fullFilePath.lastIndexOf('/');
        if (lastSlash <= 0) return;
        String dirPart = fullFilePath.substring(0, lastSlash);
        String[] segments = dirPart.split("/");
        StringBuilder acc = new StringBuilder();
        for (String seg : segments) {
            if (seg == null || seg.isEmpty()) continue;
            acc.append("/").append(seg);
            try {
                ctrlOut.write(("MKD " + acc.toString() + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                ctrlOut.flush();
                readFtpResponse(reader);
            } catch (Exception ignored) {
            }
        }
    }

    private interface StreamProgressListener {
        void onProgress(long bytesDone, long totalBytes);
    }

    private static String extractTransferDisplayName(JSObject endpoint, String fallback) {
        if (endpoint != null) {
            String p = endpoint.optString("path", "");
            if (p != null && !p.trim().isEmpty()) {
                String clean = p.replace('\\\\', '/');
                while (clean.endsWith("/") && clean.length() > 1) clean = clean.substring(0, clean.length() - 1);
                int idx = clean.lastIndexOf('/');
                String leaf = idx >= 0 ? clean.substring(idx + 1) : clean;
                if (!leaf.trim().isEmpty()) return leaf.trim();
            }
            String u = endpoint.optString("url", "");
            if (u != null && !u.trim().isEmpty()) {
                try {
                    String path = Uri.parse(u).getLastPathSegment();
                    if (path != null && !path.trim().isEmpty()) return path.trim();
                } catch (Throwable ignored) {}
            }
        }
        return (fallback != null && !fallback.trim().isEmpty()) ? fallback.trim() : "Fichier";
    }

    private long copyStreamChunks(InputStream in, OutputStream out) throws Exception {
        return copyStreamChunks(in, out, null, -1L);
    }

    private long copyStreamChunks(InputStream in, OutputStream out, StreamProgressListener listener, long totalBytes) throws Exception {
        byte[] buf = new byte[65536];
        long total = 0;
        long lastReportMs = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
            total += n;
            if (listener != null) {
                long now = System.currentTimeMillis();
                if (now - lastReportMs >= 450L) {
                    lastReportMs = now;
                    try { listener.onProgress(total, totalBytes); } catch (Throwable ignored) {}
                }
            }
        }
        out.flush();
        if (listener != null) {
            try { listener.onProgress(total, totalBytes); } catch (Throwable ignored) {}
        }
        return total;
    }

    private HttpURLConnection openHttpStreamingConnection(String rawUrl, String method, JSObject headersObj, Network wifiNet) throws Exception {
        URL url = new URL(rawUrl);
        HttpURLConnection conn;
        String urlHost = sanitizeRemoteHost(url.getHost());
        int urlPort = url.getPort() > 0 ? url.getPort() : ("https".equalsIgnoreCase(url.getProtocol()) ? 443 : 80);
        boolean tryWifiFirst = wifiNet != null && isPrivateLanIpv4(urlHost);
        if (tryWifiFirst) {
            boolean reachableViaWifi = false;
            try (Socket probe = wifiNet.getSocketFactory().createSocket()) {
                probe.connect(new InetSocketAddress(urlHost, urlPort), 1500);
                reachableViaWifi = true;
            } catch (Exception ignored) {
                reachableViaWifi = false;
            }
            if (reachableViaWifi) {
                try {
                    conn = (HttpURLConnection) wifiNet.openConnection(url);
                    conn.setRequestMethod(method);
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(180000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setUseCaches(false);
                    if (headersObj != null) {
                        Iterator<String> keys = headersObj.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            String v = headersObj.optString(k, null);
                            if (v != null && !k.equalsIgnoreCase("content-length") && !k.equalsIgnoreCase("host")) {
                                conn.setRequestProperty(k, v);
                            }
                        }
                    }
                    return conn;
                } catch (Exception ignored) {
                    // Fall back to default/VPN network below
                }
            }
        }
        conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(180000);
        conn.setInstanceFollowRedirects(true);
        conn.setUseCaches(false);
        if (headersObj != null) {
            Iterator<String> keys = headersObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = headersObj.optString(k, null);
                if (v != null && !k.equalsIgnoreCase("content-length") && !k.equalsIgnoreCase("host")) {
                    conn.setRequestProperty(k, v);
                }
            }
        }
        return conn;
    }

    private long streamToRemoteTarget(JSObject dst, InputStream sourceIn, long knownSize) throws Exception {
        return streamToRemoteTarget(dst, sourceIn, knownSize, null);
    }

    private long streamToRemoteTarget(JSObject dst, InputStream sourceIn, long knownSize, StreamProgressListener progressListener) throws Exception {
        String protocol = dst.optString("protocol", "wifi-lan").toLowerCase(Locale.ROOT);
        Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;

        if (protocol.equals("smb")) {
            String host = sanitizeRemoteHost(dst.optString("host", ""));
            int port = dst.optInt("port", 445);
            String user = dst.optString("username", "");
            String pass = dst.optString("password", "");
            boolean anonymous = dst.optBoolean("anonymous", false);
            String rawPath = dst.optString("path", "").replaceAll("^/+|/+$", "");
            String[] parts = rawPath.split("/", 2);
            if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
                throw new Exception("Chemin SMB de destination invalide.");
            }
            String shareName = parts[0];
            String relFile = parts[1].replace('/', '\\\\');
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(clientHolder, connHolder, host, port, 120, wifiNet, user, pass, anonymous);
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) throw new Exception("Partage SMB invalide.");
                    DiskShare diskShare = (DiskShare) rawShare;
                    ensureSmbDirectories(diskShare, relFile);
                    try (com.hierynomus.smbj.share.File smbFile = diskShare.openFile(
                        relFile,
                        EnumSet.of(AccessMask.GENERIC_WRITE, AccessMask.GENERIC_READ),
                        EnumSet.of(FileAttributes.FILE_ATTRIBUTE_NORMAL),
                        SMB2ShareAccess.ALL,
                        SMB2CreateDisposition.FILE_OVERWRITE_IF,
                        null
                    ); OutputStream os = smbFile.getOutputStream()) {
                        return copyStreamChunks(sourceIn, os, progressListener, knownSize);
                    }
                }
            } finally {
                if (connHolder[0] != null) try { connHolder[0].close(); } catch (Exception ignored) {}
                if (clientHolder[0] != null) try { clientHolder[0].close(); } catch (Exception ignored) {}
            }
        }

        if (protocol.equals("ftp")) {
            String host = sanitizeRemoteHost(dst.optString("host", ""));
            int port = dst.optInt("port", 21);
            String user = dst.optString("username", "anonymous");
            String pass = dst.optString("password", "");
            boolean anonymous = dst.optBoolean("anonymous", false);
            String path = dst.optString("path", "");
            Socket ctrl = null;
            try {
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                ensureFtpDirectories(rArr[0], oArr[0], path);
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                long written;
                try (Socket dataSock = connectFtpPassiveDataSocket(host, dataAddr, 10000, wifiNet)) {
                    dataSock.setSoTimeout(180000);
                    oArr[0].write(("STOR " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String resp = readFtpResponse(rArr[0]);
                    if (resp.startsWith("5")) throw new Exception("Envoi FTP refusé : " + resp);
                    written = copyStreamChunks(sourceIn, dataSock.getOutputStream(), progressListener, knownSize);
                }
                readFtpResponse(rArr[0]);
                return written;
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }

        // Default HTTP / Wi-Fi LAN / WebDAV
        String url = dst.optString("url", "");
        String method = dst.optString("method", protocol.equals("webdav") ? "PUT" : "POST").toUpperCase(Locale.ROOT);
        JSObject headersObj = dst.getJSObject("headers");
        HttpURLConnection conn = openHttpStreamingConnection(url, method, headersObj, wifiNet);
        conn.setDoOutput(true);
        if (knownSize >= 0) {
            conn.setFixedLengthStreamingMode(knownSize);
        } else {
            conn.setChunkedStreamingMode(65536);
        }
        long written;
        try (OutputStream os = conn.getOutputStream()) {
            written = copyStreamChunks(sourceIn, os, progressListener, knownSize);
        }
        int status = conn.getResponseCode();
        conn.disconnect();
        if (status >= 400) {
            throw new Exception("Erreur serveur distant HTTP " + status);
        }
        return written;
    }

    @PluginMethod
    public void transferDeviceToRemote(PluginCall call) {
        String sourcePath = call.getString("sourcePath", "");
        String sourceUri = call.getString("sourceUri", "");
        JSObject dst = call.getObject("dest");
        if (dst == null) {
            call.reject("Destination distante requise.");
            return;
        }
        final Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
        final String fallbackName = (sourcePath != null && !sourcePath.isEmpty()) ? new File(sourcePath).getName() : "Fichier";
        final String displayName = extractTransferDisplayName(dst, fallbackName);
        final String streamId = "stream-d2r-" + System.nanoTime();
        new Thread(() -> {
            InputStream is = null;
            long knownSize = -1L;
            boolean streamStarted = false;
            try {
                if (sourceUri != null && sourceUri.startsWith("content://") && appCtx != null) {
                    Uri u = Uri.parse(sourceUri);
                    is = appCtx.getContentResolver().openInputStream(u);
                    try (Cursor c = appCtx.getContentResolver().query(u, new String[] { android.provider.OpenableColumns.SIZE }, null, null, null)) {
                        if (c != null && c.moveToFirst()) {
                            int idx = c.getColumnIndex(android.provider.OpenableColumns.SIZE);
                            if (idx >= 0) knownSize = c.getLong(idx);
                        }
                    } catch (Throwable ignored) {}
                }
                if (is == null && sourcePath != null && !sourcePath.isEmpty()) {
                    File f = new File(sourcePath);
                    if (f.exists() && f.canRead()) {
                        knownSize = f.length();
                        is = new FileInputStream(f);
                    }
                }
                if (is == null) {
                    call.reject("Fichier mobile introuvable ou illisible.");
                    return;
                }
                if (appCtx != null) {
                    streamStarted = true;
                    PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, 0L, knownSize);
                }
                final long totalRef = knownSize;
                long bytesSent = streamToRemoteTarget(dst, is, knownSize, (done, total) -> {
                    if (appCtx != null) {
                        PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, done, total > 0 ? total : totalRef);
                    }
                });
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Transfert terminé", displayName, false);
                }
                JSObject res = new JSObject();
                res.put("transferred", true);
                res.put("bytes", bytesSent);
                call.resolve(res);
            } catch (Throwable ex) {
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Échec du transfert", displayName + (ex.getMessage() != null ? " · " + ex.getMessage() : ""), true);
                }
                call.reject("Erreur transfert mobile vers serveur : " + (ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName()));
            } finally {
                if (is != null) try { is.close(); } catch (Exception ignored) {}
            }
        }).start();
    }

    @PluginMethod
    public void transferRemoteToDevice(PluginCall call) {
        JSObject src = call.getObject("source");
        String targetDirPath = call.getString("targetDirPath", "");
        String fileName = call.getString("fileName", "fichier");
        if (src == null) {
            call.reject("Source distante requise.");
            return;
        }
        final Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
        final String displayName = extractTransferDisplayName(src, fileName);
        final String streamId = "stream-r2d-" + System.nanoTime();
        new Thread(() -> {
            boolean streamStarted = false;
            try {
                File destDir = (targetDirPath == null || targetDirPath.trim().isEmpty())
                    ? new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Pivot")
                    : new File(targetDirPath);
                if (!destDir.exists()) destDir.mkdirs();
                File destFile = resolveUniqueDestFile(destDir, fileName);
                if (appCtx != null) {
                    streamStarted = true;
                    PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, 0L, -1L);
                }

                long bytesWritten = streamFromRemoteSource(src, (is, knownSize) -> {
                    if (appCtx != null) {
                        PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, 0L, knownSize);
                    }
                    try (FileOutputStream fos = new FileOutputStream(destFile)) {
                        return copyStreamChunks(is, fos, (done, total) -> {
                            if (appCtx != null) {
                                PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, done, total);
                            }
                        }, knownSize);
                    }
                });
                if (appCtx != null) {
                    MediaScannerConnection.scanFile(appCtx, new String[] { destFile.getAbsolutePath() }, null, null);
                }
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Transfert terminé", destFile.getName(), false);
                }
                JSObject res = new JSObject();
                res.put("transferred", true);
                res.put("path", destFile.getAbsolutePath());
                res.put("uri", Uri.fromFile(destFile).toString());
                res.put("bytes", bytesWritten);
                call.resolve(res);
            } catch (Throwable ex) {
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Échec du transfert", displayName + (ex.getMessage() != null ? " · " + ex.getMessage() : ""), true);
                }
                call.reject("Erreur transfert serveur vers mobile : " + (ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName()));
            }
        }).start();
    }

    private interface RemoteStreamConsumer {
        long accept(InputStream in, long knownSize) throws Exception;
    }

    private long streamFromRemoteSource(JSObject src, RemoteStreamConsumer consumer) throws Exception {
        String protocol = src.optString("protocol", "wifi-lan").toLowerCase(Locale.ROOT);
        Network wifiNet = isVpnActive() ? findWifiOrEthernetNetwork() : null;

        if (protocol.equals("smb")) {
            String host = sanitizeRemoteHost(src.optString("host", ""));
            int port = src.optInt("port", 445);
            String user = src.optString("username", "");
            String pass = src.optString("password", "");
            boolean anonymous = src.optBoolean("anonymous", false);
            String rawPath = src.optString("path", "").replaceAll("^/+|/+$", "");
            String[] parts = rawPath.split("/", 2);
            if (host.isEmpty() || parts.length < 2 || parts[1].isEmpty()) {
                throw new Exception("Chemin SMB source invalide.");
            }
            String shareName = parts[0];
            String relFile = parts[1].replace('/', '\\\\');
            SMBClient[] clientHolder = new SMBClient[1];
            Connection[] connHolder = new Connection[1];
            try {
                Session session = openAndAuthenticateSmb(clientHolder, connHolder, host, port, 120, wifiNet, user, pass, anonymous);
                try (Share rawShare = session.connectShare(shareName)) {
                    if (!(rawShare instanceof DiskShare)) throw new Exception("Partage SMB invalide.");
                    DiskShare diskShare = (DiskShare) rawShare;
                    long knownSize = -1L;
                    try {
                        knownSize = diskShare.getFileInformation(relFile).getStandardInformation().getEndOfFile();
                    } catch (Exception ignored) {}
                    try (com.hierynomus.smbj.share.File smbFile = diskShare.openFile(
                        relFile,
                        EnumSet.of(AccessMask.GENERIC_READ),
                        EnumSet.of(FileAttributes.FILE_ATTRIBUTE_NORMAL),
                        SMB2ShareAccess.ALL,
                        SMB2CreateDisposition.FILE_OPEN,
                        EnumSet.of(SMB2CreateOptions.FILE_SEQUENTIAL_ONLY)
                    ); InputStream is = smbFile.getInputStream()) {
                        return consumer.accept(is, knownSize);
                    }
                }
            } finally {
                if (connHolder[0] != null) try { connHolder[0].close(); } catch (Exception ignored) {}
                if (clientHolder[0] != null) try { clientHolder[0].close(); } catch (Exception ignored) {}
            }
        }

        if (protocol.equals("ftp")) {
            String host = sanitizeRemoteHost(src.optString("host", ""));
            int port = src.optInt("port", 21);
            String user = src.optString("username", "anonymous");
            String pass = src.optString("password", "");
            boolean anonymous = src.optBoolean("anonymous", false);
            String path = src.optString("path", "");
            Socket ctrl = null;
            try {
                BufferedReader[] rArr = new BufferedReader[1];
                OutputStream[] oArr = new OutputStream[1];
                ctrl = connectAndLoginFtp(host, port, user, pass, anonymous, wifiNet, rArr, oArr);
                long knownSize = -1L;
                try {
                    oArr[0].write(("SIZE " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String sResp = readFtpResponse(rArr[0]);
                    if (sResp.startsWith("213 ")) {
                        knownSize = Long.parseLong(sResp.substring(4).trim());
                    }
                } catch (Exception ignored) {}
                InetSocketAddress dataAddr = openFtpPassiveSocket(rArr[0], oArr[0]);
                try (Socket dataSock = connectFtpPassiveDataSocket(host, dataAddr, 10000, wifiNet)) {
                    dataSock.setSoTimeout(180000);
                    oArr[0].write(("RETR " + path + "\\r\\n").getBytes(StandardCharsets.UTF_8));
                    oArr[0].flush();
                    String resp = readFtpResponse(rArr[0]);
                    if (resp.startsWith("5")) throw new Exception("Lecture FTP refusée : " + resp);
                    return consumer.accept(dataSock.getInputStream(), knownSize);
                }
            } finally {
                if (ctrl != null) try { ctrl.close(); } catch (Exception ignored) {}
            }
        }

        // HTTP / Wi-Fi LAN / WebDAV / Cloud signed GET URL
        String url = src.optString("url", "");
        JSObject headersObj = src.getJSObject("headers");
        HttpURLConnection conn = openHttpStreamingConnection(url, "GET", headersObj, wifiNet);
        int status = conn.getResponseCode();
        if (status >= 400) {
            conn.disconnect();
            throw new Exception("Erreur lecture source HTTP " + status);
        }
        long knownSize = conn.getContentLengthLong();
        try (InputStream is = conn.getInputStream()) {
            return consumer.accept(is, knownSize);
        } finally {
            conn.disconnect();
        }
    }

    @PluginMethod
    public void transferRemoteToRemote(PluginCall call) {
        JSObject src = call.getObject("source");
        JSObject dst = call.getObject("dest");
        if (src == null || dst == null) {
            call.reject("Source et destination requises.");
            return;
        }
        final Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
        final String displayName = extractTransferDisplayName(dst, extractTransferDisplayName(src, "Fichier"));
        final String streamId = "stream-r2r-" + System.nanoTime();
        new Thread(() -> {
            boolean streamStarted = false;
            try {
                if (appCtx != null) {
                    streamStarted = true;
                    PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, 0L, -1L);
                }
                long bytes = streamFromRemoteSource(src, (in, knownSize) -> {
                    if (appCtx != null) {
                        PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, 0L, knownSize);
                    }
                    return streamToRemoteTarget(dst, in, knownSize, (done, total) -> {
                        if (appCtx != null) {
                            PivotTransferService.updateStreamProgress(appCtx, streamId, displayName, done, total > 0 ? total : knownSize);
                        }
                    });
                });
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Transfert terminé", displayName, false);
                }
                JSObject res = new JSObject();
                res.put("transferred", true);
                res.put("bytes", bytes);
                call.resolve(res);
            } catch (Throwable ex) {
                if (streamStarted && appCtx != null) {
                    PivotTransferService.finishStream(appCtx, streamId, "Échec du transfert", displayName + (ex.getMessage() != null ? " · " + ex.getMessage() : ""), true);
                }
                call.reject("Erreur transfert serveur à serveur : " + (ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName()));
            }
        }).start();
    }

    private void deleteDirectoryTree(File fileOrDir) {
        if (fileOrDir == null || !fileOrDir.exists()) return;
        File[] children = fileOrDir.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteDirectoryTree(child);
            }
        }
        fileOrDir.delete();
    }

    private void copyDirectoryTree(File src, File dst) throws Exception {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) {
                throw new Exception("Impossible de créer le dossier : " + dst.getAbsolutePath());
            }
            File[] children = src.listFiles();
            if (children != null) {
                for (File child : children) {
                    copyDirectoryTree(child, new File(dst, child.getName()));
                }
            }
        } else {
            File parent = dst.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (InputStream in = new BufferedInputStream(new FileInputStream(src));
                 FileOutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                out.flush();
            }
        }
    }

    private void emitOtaProgress(String stage, int percent, String message) {
        try {
            JSObject ev = new JSObject();
            ev.put("stage", stage);
            ev.put("percent", percent);
            ev.put("message", message);
            notifyListeners("otaProgress", ev);
        } catch (Exception ignored) {
        }
    }

    private HttpURLConnection openOtaDownloadConnection(String urlStr) throws Exception {
        String current = urlStr;
        boolean triedLatestFallback = urlStr.contains("/releases/latest/download/");
        for (int hop = 0; hop < 10; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(25000);
            conn.setReadTimeout(60000);
            conn.setRequestMethod("GET");
            boolean isGitHubApi = current.contains("api.github.com");
            conn.setRequestProperty("Accept", isGitHubApi ? "application/octet-stream" : "*/*");
            conn.setRequestProperty("User-Agent", "Pivot-Android-OTA/1.0");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) {
                    throw new Exception("Redirection OTA invalide (" + code + ").");
                }
                current = new URL(new URL(current), loc.trim()).toString();
                continue;
            }
            if ((code == 404 || code == 410) && !triedLatestFallback && current.contains("github.com/Gavosta/Pivot/releases/download/")) {
                conn.disconnect();
                triedLatestFallback = true;
                current = "https://github.com/Gavosta/Pivot/releases/latest/download/pivot-web-bundle.zip";
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new Exception("Échec téléchargement OTA (HTTP " + code + ").");
            }
            String ctype = conn.getContentType();
            if (ctype != null && ctype.toLowerCase(Locale.ROOT).contains("text/html")) {
                conn.disconnect();
                throw new Exception("Réponse HTML reçue au lieu du paquet OTA.");
            }
            return conn;
        }
        throw new Exception("Trop de redirections OTA.");
    }

    @PluginMethod
    public void installOtaBundle(PluginCall call) {
        final String url = call.getString("url", "").trim();
        final String rawTag = call.getString("tag", "ota").trim();
        if (url.isEmpty()) {
            call.reject("URL du paquet OTA requise.");
            return;
        }
        final String safeTag = rawTag.replaceAll("[^a-zA-Z0-9._-]", "_");
        final String folderName = safeTag.isEmpty() ? ("ota-" + System.currentTimeMillis()) : safeTag;

        new Thread(() -> {
            File tmpZip = new File(getContext().getCacheDir(), "pivot-ota-" + System.currentTimeMillis() + ".zip");
            File bundlesRoot = new File(getContext().getFilesDir(), "ota-bundles");
            File stagingDir = new File(bundlesRoot, ".staging-" + System.currentTimeMillis());
            File finalDir = new File(bundlesRoot, folderName);
            HttpURLConnection conn = null;
            try {
                if (!bundlesRoot.exists()) bundlesRoot.mkdirs();
                deleteDirectoryTree(stagingDir);
                stagingDir.mkdirs();

                emitOtaProgress("downloading", 10, "Connexion au serveur de mise à jour...");
                conn = openOtaDownloadConnection(url);
                long totalBytes = conn.getContentLengthLong();
                long downloadedBytes = 0L;
                long lastEmitAt = 0L;
                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tmpZip)) {
                    byte[] buf = new byte[32768];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        downloadedBytes += read;
                        long now = System.currentTimeMillis();
                        if (now - lastEmitAt >= 200) {
                            lastEmitAt = now;
                            int pct = totalBytes > 0
                                ? (int) Math.min(65, 10 + (downloadedBytes * 55L) / totalBytes)
                                : 35;
                            emitOtaProgress("downloading", pct, "Téléchargement de la mise à jour...");
                        }
                    }
                    out.flush();
                }
                conn.disconnect();
                conn = null;

                if (tmpZip.length() < 512) {
                    throw new Exception("Paquet OTA vide ou incomplet.");
                }
                try (FileInputStream hdrIn = new FileInputStream(tmpZip)) {
                    int b0 = hdrIn.read();
                    int b1 = hdrIn.read();
                    if (b0 != 0x50 || b1 != 0x4B) {
                        throw new Exception("Le fichier téléchargé n’est pas une archive ZIP valide.");
                    }
                }

                emitOtaProgress("extracting", 70, "Extraction des fichiers de mise à jour...");
                String stagingCanonical = stagingDir.getCanonicalPath();
                int extractedFiles = 0;
                try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(tmpZip)))) {
                    ZipEntry entry;
                    byte[] zbuf = new byte[32768];
                    while ((entry = zis.getNextEntry()) != null) {
                        String entryName = entry.getName().replace('\\\\', '/').replaceAll("^/+", "");
                        while (entryName.startsWith("./")) {
                            entryName = entryName.substring(2);
                        }
                        if (entryName.isEmpty() || entryName.equals(".")) continue;
                        if (Arrays.asList(entryName.split("/")).contains("..")) {
                            throw new Exception("Chemin ZIP invalide : " + entryName);
                        }
                        File outFile = new File(stagingDir, entryName);
                        String outCanonical = outFile.getCanonicalPath();
                        if (!outCanonical.startsWith(stagingCanonical + File.separator) && !outCanonical.equals(stagingCanonical)) {
                            throw new Exception("Chemin ZIP invalide : " + entryName);
                        }
                        if (entry.isDirectory()) {
                            outFile.mkdirs();
                        } else {
                            File parent = outFile.getParentFile();
                            if (parent != null && !parent.exists()) parent.mkdirs();
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                int n;
                                while ((n = zis.read(zbuf)) != -1) {
                                    fos.write(zbuf, 0, n);
                                }
                                fos.flush();
                            }
                            extractedFiles++;
                        }
                        zis.closeEntry();
                    }
                }

                if (extractedFiles == 0) {
                    throw new Exception("Archive OTA vide.");
                }

                // Unwrap single nested folder (e.g., dist/) if index.html is nested 1 level down
                File rootIndex = new File(stagingDir, "index.html");
                File contentSourceDir = stagingDir;
                if (!rootIndex.exists()) {
                    File[] topEntries = stagingDir.listFiles();
                    if (topEntries != null && topEntries.length == 1 && topEntries[0].isDirectory()) {
                        File nestedIndex = new File(topEntries[0], "index.html");
                        if (nestedIndex.exists()) {
                            contentSourceDir = topEntries[0];
                        }
                    }
                }
                File verifiedIndex = new File(contentSourceDir, "index.html");
                if (!verifiedIndex.exists() || verifiedIndex.length() < 64) {
                    throw new Exception("Paquet OTA invalide : index.html introuvable.");
                }

                emitOtaProgress("applying", 88, "Activation de la nouvelle version...");
                deleteDirectoryTree(finalDir);
                if (!contentSourceDir.renameTo(finalDir)) {
                    copyDirectoryTree(contentSourceDir, finalDir);
                }
                if (!new File(finalDir, "index.html").exists()) {
                    throw new Exception("Impossible de finaliser le dossier OTA.");
                }
                deleteDirectoryTree(stagingDir);

                // Clean up older OTA bundle folders
                File[] existing = bundlesRoot.listFiles();
                if (existing != null) {
                    for (File dir : existing) {
                        if (!dir.getName().equals(finalDir.getName())) {
                            deleteDirectoryTree(dir);
                        }
                    }
                }

                final String finalBasePath = finalDir.getCanonicalPath();
                SharedPreferences prefs = getContext().getSharedPreferences("CapWebViewSettings", Activity.MODE_PRIVATE);
                prefs.edit().putString("serverBasePath", finalBasePath).commit();

                emitOtaProgress("done", 100, "Mise à jour installée ! Redémarrage...");

                final JSObject res = new JSObject();
                res.put("installed", true);
                res.put("basePath", finalBasePath);
                res.put("fileCount", extractedFiles);

                final Activity act = getActivity();
                if (act != null) {
                    act.runOnUiThread(() -> {
                        try {
                            WebView wv = getBridge().getWebView();
                            if (wv != null) {
                                wv.clearCache(true);
                                wv.clearFormData();
                                wv.clearHistory();
                            }
                            call.resolve(res);
                            if (wv != null) {
                                wv.postDelayed(() -> {
                                    try {
                                        getBridge().setServerBasePath(finalBasePath);
                                    } catch (Exception ignored) {
                                    }
                                }, 180);
                            } else {
                                getBridge().setServerBasePath(finalBasePath);
                            }
                        } catch (Exception ignored) {
                            call.resolve(res);
                        }
                    });
                } else {
                    call.resolve(res);
                }
            } catch (Exception ex) {
                deleteDirectoryTree(stagingDir);
                call.reject("Installation OTA impossible : " + ex.getMessage());
            } finally {
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignored) {}
                }
                if (tmpZip.exists()) {
                    tmpZip.delete();
                }
            }
        }).start();
    }

    private static final class CleanerItemRecord {
        String id;
        String name;
        String path;
        long size;
        long modifiedAt;
        boolean isDirectory;
        String categoryId;
        String reason;
        boolean defaultSelected;
    }

    private static final class DirMeasureResult {
        long totalBytes = 0L;
        int fileCount = 0;
        long latestModified = 0L;
    }

    private DirMeasureResult measureAndroidDirSafe(File root, long deadlineMs, int maxEntries) {
        DirMeasureResult out = new DirMeasureResult();
        List<File> stack = new ArrayList<>();
        stack.add(root);
        int seen = 0;
        while (!stack.isEmpty() && seen < maxEntries && System.currentTimeMillis() < deadlineMs) {
            File cur = stack.remove(stack.size() - 1);
            File[] children = cur.listFiles();
            if (children == null) continue;
            for (File ch : children) {
                if (seen >= maxEntries || System.currentTimeMillis() >= deadlineMs) break;
                seen++;
                try {
                    if (!ch.getCanonicalPath().equals(ch.getAbsolutePath()) && ch.isDirectory()) {
                        continue;
                    }
                } catch (Exception ignored) {
                }
                if (ch.isDirectory()) {
                    stack.add(ch);
                } else if (ch.isFile()) {
                    long len = ch.length();
                    if (len > 0) out.totalBytes += len;
                    out.fileCount++;
                    long lm = ch.lastModified();
                    if (lm > out.latestModified) out.latestModified = lm;
                }
            }
        }
        if (out.latestModified <= 0) out.latestModified = System.currentTimeMillis();
        return out;
    }

    private boolean isProtectedAndroidCleanerPath(String rawPath) {
        if (rawPath == null || rawPath.trim().isEmpty()) return true;
        String trimmed = rawPath.trim();
        if (trimmed.equals("/") || trimmed.length() < 6) return true;
        String lower = trimmed.toLowerCase(Locale.US);
        if (lower.contains("ota-bundles") || lower.contains("pivot-user-backup")) return true;
        File extRoot = Environment.getExternalStorageDirectory();
        if (extRoot != null && trimmed.equals(extRoot.getAbsolutePath())) return true;
        if (getContext() != null) {
            String filesRoot = getContext().getFilesDir().getAbsolutePath();
            if (trimmed.equals(filesRoot)) return true;
        }
        String[] protectedSubdirs = new String[] {
            "/dcim", "/pictures", "/movies", "/music", "/documents", "/download", "/downloads", "/android", "/android/data", "/android/obb"
        };
        if (extRoot != null) {
            String baseLower = extRoot.getAbsolutePath().toLowerCase(Locale.US);
            for (String sub : protectedSubdirs) {
                if (lower.equals(baseLower + sub)) return true;
            }
        }
        return false;
    }

    private void addCleanerRecord(
        Map<String, List<CleanerItemRecord>> buckets,
        Set<String> seenPaths,
        String catId,
        String name,
        String path,
        long size,
        long modifiedAt,
        boolean isDirectory,
        String reason,
        boolean defaultSelected
    ) {
        if (path == null || seenPaths.contains(path) || isProtectedAndroidCleanerPath(path)) return;
        seenPaths.add(path);
        CleanerItemRecord rec = new CleanerItemRecord();
        rec.id = "and-" + Integer.toHexString(path.hashCode()) + "-" + Math.max(0L, size);
        rec.name = (name == null || name.isEmpty()) ? path : name;
        rec.path = path;
        rec.size = Math.max(0L, size);
        rec.modifiedAt = modifiedAt > 0 ? modifiedAt : System.currentTimeMillis();
        rec.isDirectory = isDirectory;
        rec.categoryId = catId;
        rec.reason = reason;
        rec.defaultSelected = defaultSelected;
        buckets.get(catId).add(rec);
    }

    @PluginMethod
    public void scanDeepStorageJunk(PluginCall call) {
        new Thread(() -> {
            try {
                boolean allFilesAccess = Build.VERSION.SDK_INT < 30 || Environment.isExternalStorageManager();
                long deadlineMs = System.currentTimeMillis() + 8500L;

                Map<String, List<CleanerItemRecord>> buckets = new HashMap<>();
                buckets.put("app_cache", new ArrayList<>());
                buckets.put("thumbnails", new ArrayList<>());
                buckets.put("temp_logs", new ArrayList<>());
                buckets.put("apks_installers", new ArrayList<>());
                buckets.put("duplicates_large", new ArrayList<>());
                buckets.put("empty_items", new ArrayList<>());

                Set<String> seenPaths = new HashSet<>();

                // 1. Pivot internal & external cache directories (excluding ota-bundles)
                List<File> ownCacheRoots = new ArrayList<>();
                if (getContext().getCacheDir() != null) ownCacheRoots.add(getContext().getCacheDir());
                if (getContext().getExternalCacheDir() != null) ownCacheRoots.add(getContext().getExternalCacheDir());
                for (File cRoot : ownCacheRoots) {
                    File[] children = cRoot.listFiles();
                    if (children == null) continue;
                    for (File ch : children) {
                        if (ch.getName().contains("ota-bundles")) continue;
                        if (ch.isDirectory()) {
                            DirMeasureResult m = measureAndroidDirSafe(ch, deadlineMs, 6000);
                            if (m.totalBytes > 0) {
                                addCleanerRecord(buckets, seenPaths, "app_cache", "Cache Pivot — " + ch.getName(), ch.getAbsolutePath(), m.totalBytes, m.latestModified, true, m.fileCount + " fichier(s) en cache", true);
                            }
                        } else if (ch.isFile() && ch.length() > 0) {
                            addCleanerRecord(buckets, seenPaths, "app_cache", ch.getName(), ch.getAbsolutePath(), ch.length(), ch.lastModified(), false, "Cache interne Pivot", true);
                        }
                    }
                }

                // 2. External storage scan (caches, thumbnails, temp/logs, APKs, duplicates, empty items)
                File primaryRoot = Environment.getExternalStorageDirectory();
                if (primaryRoot != null && primaryRoot.exists()) {
                    // Explicit Android/data/*/cache scan where readable
                    File androidData = new File(primaryRoot, "Android/data");
                    if (androidData.exists() && androidData.isDirectory()) {
                        File[] appDirs = androidData.listFiles();
                        if (appDirs != null) {
                            for (File appDir : appDirs) {
                                if (System.currentTimeMillis() >= deadlineMs) break;
                                if (!appDir.isDirectory()) continue;
                                File cacheSub = new File(appDir, "cache");
                                if (cacheSub.exists() && cacheSub.isDirectory()) {
                                    DirMeasureResult m = measureAndroidDirSafe(cacheSub, deadlineMs, 4000);
                                    if (m.totalBytes > 4096) {
                                        addCleanerRecord(buckets, seenPaths, "app_cache", "Cache " + appDir.getName(), cacheSub.getAbsolutePath(), m.totalBytes, m.latestModified, true, m.fileCount + " fichier(s) en cache", true);
                                    }
                                }
                                File codeCacheSub = new File(appDir, "code_cache");
                                if (codeCacheSub.exists() && codeCacheSub.isDirectory()) {
                                    DirMeasureResult m = measureAndroidDirSafe(codeCacheSub, deadlineMs, 3000);
                                    if (m.totalBytes > 4096) {
                                        addCleanerRecord(buckets, seenPaths, "app_cache", "Code Cache " + appDir.getName(), codeCacheSub.getAbsolutePath(), m.totalBytes, m.latestModified, true, m.fileCount + " fichier(s)", true);
                                    }
                                }
                            }
                        }
                    }

                    // Iterative walk across external storage (excluding /Android/data and /Android/obb contents already handled)
                    List<File> dirQueue = new ArrayList<>();
                    List<Integer> depthQueue = new ArrayList<>();
                    dirQueue.add(primaryRoot);
                    depthQueue.add(0);

                    String androidDataPath = new File(primaryRoot, "Android/data").getAbsolutePath();
                    String androidObbPath = new File(primaryRoot, "Android/obb").getAbsolutePath();

                    while (!dirQueue.isEmpty() && System.currentTimeMillis() < deadlineMs) {
                        File cur = dirQueue.remove(0);
                        int depth = depthQueue.remove(0);
                        String curAbs = cur.getAbsolutePath();
                        if (curAbs.equals(androidDataPath) || curAbs.equals(androidObbPath)) continue;

                        File[] children = cur.listFiles();
                        if (children == null) {
                            continue;
                        }
                        if (children.length == 0 && depth > 0 && !isProtectedAndroidCleanerPath(curAbs)) {
                            addCleanerRecord(buckets, seenPaths, "empty_items", cur.getName(), curAbs, 0L, cur.lastModified(), true, "Dossier vide", true);
                            continue;
                        }

                        for (File ch : children) {
                            if (System.currentTimeMillis() >= deadlineMs) break;
                            String name = ch.getName();
                            String lower = name.toLowerCase(Locale.US);
                            String chAbs = ch.getAbsolutePath();

                            if (ch.isDirectory()) {
                                if (lower.equals(".thumbnails") || lower.equals(".thumbs") || lower.equals("thumbs")) {
                                    DirMeasureResult m = measureAndroidDirSafe(ch, deadlineMs, 6000);
                                    if (m.totalBytes > 0 || m.fileCount > 0) {
                                        addCleanerRecord(buckets, seenPaths, "thumbnails", "Miniatures (" + (cur.getName().isEmpty() ? "Stockage" : cur.getName()) + ")", chAbs, m.totalBytes, m.latestModified, true, m.fileCount + " miniature(s)", true);
                                    }
                                    continue;
                                }
                                if (lower.equals(".cache") || lower.equals("cache") || lower.equals("tmp") || lower.equals("temp")) {
                                    if (depth >= 1) {
                                        DirMeasureResult m = measureAndroidDirSafe(ch, deadlineMs, 4000);
                                        if (m.totalBytes > 4096) {
                                            addCleanerRecord(buckets, seenPaths, "app_cache", cur.getName() + "/" + name, chAbs, m.totalBytes, m.latestModified, true, m.fileCount + " fichier(s)", true);
                                        }
                                        continue;
                                    }
                                }
                                if (depth < 7 && !chAbs.equals(androidDataPath) && !chAbs.equals(androidObbPath)) {
                                    dirQueue.add(ch);
                                    depthQueue.add(depth + 1);
                                }
                            } else if (ch.isFile()) {
                                if (lower.endsWith(".ini")) continue;
                                long size = Math.max(0L, ch.length());
                                long lm = ch.lastModified();
                                if (size == 0L) {
                                    addCleanerRecord(buckets, seenPaths, "empty_items", name, chAbs, 0L, lm, false, "Fichier vide (0 octet)", true);
                                } else if (lower.startsWith(".trashed-") || lower.equals("thumbs.db") || lower.equals(".ds_store") || lower.endsWith(".thm")) {
                                    addCleanerRecord(buckets, seenPaths, "thumbnails", name, chAbs, size, lm, false, "Miniature / corbeille système", true);
                                } else if (lower.endsWith(".tmp") || lower.endsWith(".temp") || lower.endsWith(".log") || lower.endsWith(".dmp") || lower.endsWith(".bak") || lower.endsWith(".crdownload") || lower.endsWith(".part") || lower.endsWith(".partial")) {
                                    addCleanerRecord(buckets, seenPaths, "temp_logs", name, chAbs, size, lm, false, "Temporaire / journal / incomplet", true);
                                } else if (lower.endsWith(".apk") || lower.endsWith(".xapk") || lower.endsWith(".apks") || lower.endsWith(".aab") || lower.endsWith(".obb")) {
                                    addCleanerRecord(buckets, seenPaths, "apks_installers", name, chAbs, size, lm, false, "Installateur Android (" + cur.getName() + ")", false);
                                } else if (name.matches(".*\\\\(\\\\d+\\\\)\\\\.[^.]+$") || lower.matches(".*-\\\\s*copie(\\\\s*\\\\(\\\\d+\\\\))?\\\\.[^.]+$") || ((lower.endsWith(".iso") || lower.endsWith(".img") || lower.endsWith(".bin")) && size > 50L * 1024L * 1024L)) {
                                    addCleanerRecord(buckets, seenPaths, "duplicates_large", name, chAbs, size, lm, false, name.matches(".*\\\\(\\\\d+\\\\)\\\\.[^.]+$") ? "Copie en double probable" : "Gros fichier image disque", false);
                                }
                            }
                        }
                    }
                }

                // Category metadata descriptors
                String[][] catDefs = new String[][] {
                    { "app_cache", "Caches d’applications & Pivot", "Caches temporaires des applications (sans supprimer vos comptes ni vos médias).", "safe", "1" },
                    { "thumbnails", "Miniatures & fichiers cachés", "Vignettes de galerie et éléments résiduels (.thumbnails, .trashed).", "safe", "1" },
                    { "temp_logs", "Temporaires, journaux & incomplets", "Fichiers .tmp, .log, .bak et téléchargements interrompus.", "safe", "1" },
                    { "apks_installers", "Installateurs & paquets (.APK)", "Fichiers d’installation APK déjà téléchargés (vérifiez avant de supprimer).", "review", "0" },
                    { "duplicates_large", "Doublons & gros résidus", "Fichiers en double (1), (2) et gros fichiers image disque.", "review", "0" },
                    { "empty_items", "Dossiers vides & fichiers 0 octet", "Éléments vides qui encombrent vos répertoires.", "safe", "1" }
                };

                List<JSObject> categoryObjects = new ArrayList<>();
                final Map<String, Long> categoryTotals = new HashMap<>();
                long grandTotal = 0L;
                int totalCount = 0;

                for (String[] def : catDefs) {
                    String catId = def[0];
                    List<CleanerItemRecord> list = buckets.get(catId);
                    if (list == null || list.isEmpty()) continue;

                    // Sort items DESCENDING by size
                    Collections.sort(list, (a, b) -> Long.compare(b.size, a.size));
                    int limit = Math.min(250, list.size());
                    JSArray itemsArr = new JSArray();
                    long catBytes = 0L;
                    for (int i = 0; i < limit; i++) {
                        CleanerItemRecord it = list.get(i);
                        catBytes += it.size;
                        JSObject obj = new JSObject();
                        obj.put("id", it.id);
                        obj.put("name", it.name);
                        obj.put("path", it.path);
                        obj.put("size", it.size);
                        obj.put("modifiedAt", it.modifiedAt);
                        obj.put("isDirectory", it.isDirectory);
                        obj.put("categoryId", it.categoryId);
                        obj.put("source", "android");
                        obj.put("reason", it.reason);
                        obj.put("defaultSelected", it.defaultSelected);
                        itemsArr.put(obj);
                    }

                    JSObject catObj = new JSObject();
                    catObj.put("id", catId);
                    catObj.put("title", def[1]);
                    catObj.put("description", def[2]);
                    catObj.put("safetyLevel", def[3]);
                    catObj.put("defaultSelected", "1".equals(def[4]));
                    catObj.put("totalBytes", catBytes);
                    catObj.put("itemCount", limit);
                    catObj.put("items", itemsArr);
                    categoryObjects.add(catObj);
                    categoryTotals.put(catId, catBytes);
                    grandTotal += catBytes;
                    totalCount += limit;
                }

                // Sort categories DESCENDING by totalBytes
                Collections.sort(categoryObjects, (a, b) -> {
                    String ida = a.optString("id", "");
                    String idb = b.optString("id", "");
                    long sa = categoryTotals.containsKey(ida) ? categoryTotals.get(ida) : 0L;
                    long sb = categoryTotals.containsKey(idb) ? categoryTotals.get(idb) : 0L;
                    return Long.compare(sb, sa);
                });

                JSArray catsArr = new JSArray();
                for (JSObject c : categoryObjects) catsArr.put(c);

                JSObject res = new JSObject();
                res.put("scannedAt", System.currentTimeMillis());
                res.put("allFilesAccess", allFilesAccess);
                res.put("totalReclaimableBytes", grandTotal);
                res.put("totalItems", totalCount);
                res.put("categories", catsArr);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erreur lors de l’analyse du stockage : " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void deleteDeepStorageItems(PluginCall call) {
        JSArray items = call.getArray("items");
        new Thread(() -> {
            int deletedCount = 0;
            int failedCount = 0;
            long freedBytes = 0L;
            JSArray errors = new JSArray();
            List<String> scanPaths = new ArrayList<>();

            if (items != null) {
                for (int i = 0; i < items.length(); i++) {
                    JSONObject obj = items.optJSONObject(i);
                    if (obj == null) continue;
                    String path = obj.optString("path", "");
                    long declaredSize = obj.optLong("size", 0L);
                    if (path.isEmpty() || isProtectedAndroidCleanerPath(path)) {
                        failedCount++;
                        continue;
                    }
                    File target = new File(path);
                    if (!target.exists()) {
                        removeMediaStoreEntryForPath(path);
                        deletedCount++;
                        freedBytes += Math.max(0L, declaredSize);
                        continue;
                    }
                    try {
                        if (target.isDirectory()) {
                            deleteDirectoryTree(target);
                            if (!target.exists()) {
                                deletedCount++;
                                freedBytes += Math.max(0L, declaredSize);
                            } else {
                                failedCount++;
                            }
                        } else {
                            long realLen = target.length();
                            if (target.delete()) {
                                removeMediaStoreEntryForPath(path);
                                deletedCount++;
                                freedBytes += realLen > 0 ? realLen : Math.max(0L, declaredSize);
                                scanPaths.add(path);
                            } else {
                                failedCount++;
                                if (errors.length() < 8) {
                                    errors.put(target.getName() + " : accès refusé");
                                }
                            }
                        }
                    } catch (Exception ex) {
                        failedCount++;
                        if (errors.length() < 8) {
                            errors.put(target.getName() + " : " + ex.getMessage());
                        }
                    }
                }
            }

            if (!scanPaths.isEmpty()) {
                try {
                    MediaScannerConnection.scanFile(
                        getContext(),
                        scanPaths.toArray(new String[0]),
                        null,
                        null
                    );
                } catch (Exception ignored) {
                }
            }

            JSObject res = new JSObject();
            res.put("deletedCount", deletedCount);
            res.put("failedCount", failedCount);
            res.put("freedBytes", freedBytes);
            res.put("errors", errors);
            call.resolve(res);
        }).start();
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        JSObject res = new JSObject();
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                Context ctx = getContext();
                if (ctx != null && ContextCompat.checkSelfPermission(ctx, "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    android.app.Activity act = getActivity();
                    if (act != null) {
                        android.content.SharedPreferences prefs = ctx.getSharedPreferences("pivot_notif_prefs", Context.MODE_PRIVATE);
                        boolean alreadyAsked = prefs.getBoolean("asked_post_notif", false);
                        if (!alreadyAsked) {
                            prefs.edit().putBoolean("asked_post_notif", true).apply();
                            act.runOnUiThread(() -> {
                                try {
                                    androidx.core.app.ActivityCompat.requestPermissions(act, new String[] { "android.permission.POST_NOTIFICATIONS" }, 4421);
                                } catch (Throwable ignored) {}
                            });
                        }
                    }
                    res.put("granted", false);
                    call.resolve(res);
                    return;
                }
            }
            res.put("granted", true);
            call.resolve(res);
        } catch (Throwable ex) {
            res.put("granted", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void updateTransferNotification(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx != null) {
                String id = call.getString("id", "default");
                String title = call.getString("title", "Transfert Pivot en cours");
                String text = call.getString("text", "Transfert...");
                int percent = call.getInt("percent", 0);
                boolean indeterminate = Boolean.TRUE.equals(call.getBoolean("indeterminate", false));
                String speedText = call.getString("speedText", "");
                String etaText = call.getString("etaText", "");
                PivotTransferService.update(ctx.getApplicationContext(), id, title, text, percent, indeterminate, speedText, etaText);
            }
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void finishTransferNotification(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx != null) {
                String id = call.getString("id", "default");
                String title = call.getString("title", "Transfert terminé");
                String text = call.getString("text", "");
                boolean isError = Boolean.TRUE.equals(call.getBoolean("isError", false));
                PivotTransferService.finish(ctx.getApplicationContext(), id, title, text, isError);
            }
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void cancelTransferNotification(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx != null) {
                String id = call.getString("id", "default");
                PivotTransferService.cancel(ctx.getApplicationContext(), id);
            }
        } catch (Throwable ignored) {}
        call.resolve();
    }
}
`;

const pivotTransferServiceJava = `package com.pivot.explorateur;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.content.ContextCompat;

import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

public class PivotTransferService extends Service {
    public static final String CHANNEL_PROGRESS = "pivot_transfers";
    public static final String CHANNEL_DONE = "pivot_transfers_done";
    private static final int ONGOING_NOTIF_ID = 2041;
    private static final int DONE_NOTIF_ID = 2042;
    private static final Object LOCK = new Object();

    private static volatile PivotTransferService activeInstance;
    private static volatile boolean taskWasRemoved = false;
    private static PowerManager.WakeLock wakeLock;

    private static final class TransferInfo {
        final String id;
        String title;
        String text;
        String speedText;
        String etaText;
        int percent;
        boolean indeterminate;
        long updatedAt;

        TransferInfo(String id, String title, String text, int percent, boolean indeterminate, String speedText, String etaText) {
            this.id = id;
            this.title = title;
            this.text = text;
            this.percent = Math.max(0, Math.min(100, percent));
            this.indeterminate = indeterminate;
            this.speedText = speedText != null ? speedText : "";
            this.etaText = etaText != null ? etaText : "";
            this.updatedAt = System.currentTimeMillis();
        }
    }

    private static final ConcurrentHashMap<String, TransferInfo> activeTransfers = new ConcurrentHashMap<>();
    private static final ConcurrentHashMap<String, TransferInfo> activeStreams = new ConcurrentHashMap<>();

    private static void ensureChannels(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < 26) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel chProg = new NotificationChannel(
                CHANNEL_PROGRESS,
                "Transferts en cours",
                NotificationManager.IMPORTANCE_LOW
            );
            chProg.setDescription("Affiche la progression des copies et déplacements de fichiers Pivot");
            chProg.setShowBadge(false);
            chProg.enableVibration(false);
            chProg.setSound(null, null);
            nm.createNotificationChannel(chProg);

            NotificationChannel chDone = new NotificationChannel(
                CHANNEL_DONE,
                "Transferts terminés",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            chDone.setDescription("Indique lorsqu'un transfert Pivot est terminé ou a échoué");
            chDone.setShowBadge(true);
            nm.createNotificationChannel(chDone);
        } catch (Throwable ignored) {}
    }

    private static void acquireWakeLock(Context ctx) {
        synchronized (LOCK) {
            try {
                if (wakeLock == null && ctx != null) {
                    PowerManager pm = (PowerManager) ctx.getApplicationContext().getSystemService(Context.POWER_SERVICE);
                    if (pm != null) {
                        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Pivot::TransferWakeLock");
                        wakeLock.setReferenceCounted(false);
                    }
                }
                if (wakeLock != null && !wakeLock.isHeld()) {
                    wakeLock.acquire(2L * 60L * 60L * 1000L);
                }
            } catch (Throwable ignored) {}
        }
    }

    private static void releaseWakeLockIfIdle() {
        synchronized (LOCK) {
            try {
                if (activeTransfers.isEmpty() && activeStreams.isEmpty() && wakeLock != null && wakeLock.isHeld()) {
                    wakeLock.release();
                }
            } catch (Throwable ignored) {}
        }
    }

    private static PendingIntent buildLaunchIntent(Context ctx, int reqCode) {
        try {
            Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (launchIntent == null) return null;
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            return PendingIntent.getActivity(ctx, reqCode, launchIntent, piFlags);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static int resolveSmallIcon(Context ctx) {
        try {
            int icon = ctx.getApplicationInfo().icon;
            if (icon != 0) return icon;
        } catch (Throwable ignored) {}
        return android.R.drawable.stat_sys_download;
    }

    private static String formatBytesShort(long bytes) {
        if (bytes < 1024L) return bytes + " o";
        double kb = bytes / 1024.0;
        if (kb < 1024.0) return String.format(Locale.FRANCE, "%.1f Ko", kb);
        double mb = kb / 1024.0;
        if (mb < 1024.0) return String.format(Locale.FRANCE, "%.1f Mo", mb);
        double gb = mb / 1024.0;
        return String.format(Locale.FRANCE, "%.2f Go", gb);
    }

    private static TransferInfo pickPrimaryState() {
        TransferInfo newestStream = null;
        for (TransferInfo s : activeStreams.values()) {
            if (newestStream == null || s.updatedAt > newestStream.updatedAt) {
                newestStream = s;
            }
        }
        TransferInfo newestTask = null;
        for (TransferInfo t : activeTransfers.values()) {
            if (newestTask == null || t.updatedAt > newestTask.updatedAt) {
                newestTask = t;
            }
        }
        if (newestTask != null && newestStream != null) {
            String title = newestTask.title;
            String text = newestStream.text;
            int pct = newestStream.indeterminate ? newestTask.percent : newestStream.percent;
            boolean ind = newestStream.indeterminate && newestTask.indeterminate;
            return new TransferInfo(newestTask.id, title, text, pct, ind, newestTask.speedText, newestTask.etaText);
        }
        if (newestStream != null) return newestStream;
        return newestTask;
    }

    private static Notification buildOngoingNotification(Context ctx, TransferInfo state) {
        ensureChannels(ctx);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(ctx, CHANNEL_PROGRESS)
            : new Notification.Builder(ctx);
        String safeTitle = (state != null && state.title != null && !state.title.trim().isEmpty())
            ? state.title.trim()
            : "Transfert Pivot en cours";
        String safeText = (state != null && state.text != null && !state.text.trim().isEmpty())
            ? state.text.trim()
            : "Préparation du transfert...";
        int pct = state != null ? Math.max(0, Math.min(100, state.percent)) : 0;
        boolean ind = state != null && state.indeterminate;
        String speed = (state != null && state.speedText != null) ? state.speedText.trim() : "";
        String eta = (state != null && state.etaText != null) ? state.etaText.trim() : "";

        StringBuilder sub = new StringBuilder();
        if (!ind) {
            sub.append(pct).append(" %");
        }
        if (!speed.isEmpty()) {
            if (sub.length() > 0) sub.append(" · ");
            sub.append(speed);
        }
        if (!eta.isEmpty()) {
            if (sub.length() > 0) sub.append(" · ");
            sub.append("Reste ").append(eta);
        }

        builder.setContentTitle(safeTitle)
            .setContentText(safeText)
            .setStyle(new Notification.BigTextStyle().bigText(safeText))
            .setSmallIcon(resolveSmallIcon(ctx))
            .setOngoing(false)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, pct, ind);
        if (Build.VERSION.SDK_INT >= 24 && sub.length() > 0) {
            builder.setSubText(sub.toString());
        }
        if (Build.VERSION.SDK_INT >= 31) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        PendingIntent pi = buildLaunchIntent(ctx, 204);
        if (pi != null) builder.setContentIntent(pi);
        return builder.build();
    }

    private static void postDoneNotification(Context ctx, String title, String text, boolean isError) {
        if (ctx == null) return;
        try {
            ensureChannels(ctx);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_DONE)
                : new Notification.Builder(ctx);
            builder.setContentTitle(title != null && !title.trim().isEmpty() ? title.trim() : (isError ? "Échec du transfert" : "Transfert terminé"))
                .setContentText(text != null ? text.trim() : "")
                .setSmallIcon(isError ? android.R.drawable.stat_notify_error : android.R.drawable.stat_sys_download_done)
                .setAutoCancel(true)
                .setOngoing(false);
            PendingIntent pi = buildLaunchIntent(ctx, 205);
            if (pi != null) builder.setContentIntent(pi);
            nm.notify(DONE_NOTIF_ID, builder.build());
        } catch (Throwable ignored) {}
    }

    private static void ensureServiceRunningOrNotify(Context ctx) {
        if (ctx == null) return;
        Context appCtx = ctx.getApplicationContext();
        TransferInfo state = pickPrimaryState();
        if (state == null) return;
        acquireWakeLock(appCtx);

        PivotTransferService inst = activeInstance;
        if (inst != null) {
            try {
                Notification notif = buildOngoingNotification(appCtx, state);
                NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(ONGOING_NOTIF_ID, notif);
                }
                return;
            } catch (Throwable ignored) {}
        }

        try {
            Intent svcIntent = new Intent(appCtx, PivotTransferService.class);
            ContextCompat.startForegroundService(appCtx, svcIntent);
        } catch (Throwable ignored) {
            try {
                Intent svcIntent = new Intent(appCtx, PivotTransferService.class);
                appCtx.startService(svcIntent);
            } catch (Throwable ignored2) {
                try {
                    NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) {
                        nm.notify(ONGOING_NOTIF_ID, buildOngoingNotification(appCtx, state));
                    }
                } catch (Throwable ignored3) {}
            }
        }
    }

    public static void stopAllAndClearNotifications(Context ctx) {
        activeTransfers.clear();
        activeStreams.clear();
        taskWasRemoved = false;
        releaseWakeLockIfIdle();
        PivotTransferService inst = activeInstance;
        if (inst != null) {
            try {
                if (Build.VERSION.SDK_INT >= 24) {
                    inst.stopForeground(Service.STOP_FOREGROUND_REMOVE);
                } else {
                    inst.stopForeground(true);
                }
                inst.stopSelf();
            } catch (Throwable ignored) {}
        } else if (ctx != null) {
            try {
                ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), PivotTransferService.class));
            } catch (Throwable ignored) {}
        }
        if (ctx != null) {
            try {
                NotificationManager nm = (NotificationManager) ctx.getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(ONGOING_NOTIF_ID);
                    nm.cancel(DONE_NOTIF_ID);
                }
            } catch (Throwable ignored) {}
        }
    }

    private static void stopServiceIfIdle(Context ctx, String doneTitle, String doneText, boolean isError, boolean postDone) {
        if (!activeTransfers.isEmpty() || !activeStreams.isEmpty()) {
            ensureServiceRunningOrNotify(ctx);
            return;
        }
        releaseWakeLockIfIdle();
        PivotTransferService inst = activeInstance;
        if (inst != null) {
            try {
                if (Build.VERSION.SDK_INT >= 24) {
                    inst.stopForeground(Service.STOP_FOREGROUND_REMOVE);
                } else {
                    inst.stopForeground(true);
                }
                inst.stopSelf();
            } catch (Throwable ignored) {}
        } else if (ctx != null) {
            try {
                ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), PivotTransferService.class));
            } catch (Throwable ignored) {}
        }
        if (ctx != null) {
            try {
                NotificationManager nm = (NotificationManager) ctx.getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(ONGOING_NOTIF_ID);
                    nm.cancel(DONE_NOTIF_ID);
                }
            } catch (Throwable ignored) {}
        }
    }

    public static void update(Context ctx, String id, String title, String text, int percent, boolean indeterminate) {
        update(ctx, id, title, text, percent, indeterminate, "", "");
    }

    public static void update(Context ctx, String id, String title, String text, int percent, boolean indeterminate, String speedText, String etaText) {
        if (ctx == null) return;
        taskWasRemoved = false;
        String key = (id != null && !id.trim().isEmpty()) ? id.trim() : "default";
        TransferInfo info = activeTransfers.get(key);
        if (info == null) {
            info = new TransferInfo(key, title, text, percent, indeterminate, speedText, etaText);
            activeTransfers.put(key, info);
        } else {
            info.title = title;
            info.text = text;
            info.percent = Math.max(0, Math.min(100, percent));
            info.indeterminate = indeterminate;
            info.speedText = speedText != null ? speedText : "";
            info.etaText = etaText != null ? etaText : "";
            info.updatedAt = System.currentTimeMillis();
        }
        ensureServiceRunningOrNotify(ctx);
    }

    public static void finish(Context ctx, String id, String title, String text, boolean isError) {
        String key = (id != null && !id.trim().isEmpty()) ? id.trim() : "default";
        activeTransfers.remove(key);
        stopServiceIfIdle(ctx, title, text, isError, true);
    }

    public static void cancel(Context ctx, String id) {
        String key = (id != null && !id.trim().isEmpty()) ? id.trim() : "default";
        activeTransfers.remove(key);
        stopServiceIfIdle(ctx, null, null, false, false);
    }

    public static void updateStreamProgress(Context ctx, String streamId, String fileName, long bytesDone, long totalBytes) {
        if (ctx == null) return;
        String key = (streamId != null && !streamId.trim().isEmpty()) ? streamId.trim() : "stream";
        boolean ind = totalBytes <= 0L;
        int pct = ind ? 0 : (int) Math.max(0L, Math.min(99L, Math.round((bytesDone * 100.0) / totalBytes)));
        String label = (fileName != null && !fileName.trim().isEmpty()) ? fileName.trim() : "Fichier";
        String text = ind
            ? (label + " · " + formatBytesShort(bytesDone))
            : (label + " · " + formatBytesShort(bytesDone) + " / " + formatBytesShort(totalBytes));
        String title = activeTransfers.size() > 1
            ? (activeTransfers.size() + " transferts en cours")
            : ("Transfert Pivot · " + (ind ? "en cours" : (pct + " %")));
        TransferInfo info = activeStreams.get(key);
        if (info == null) {
            info = new TransferInfo(key, title, text, pct, ind, "", "");
            activeStreams.put(key, info);
        } else {
            info.title = title;
            info.text = text;
            info.percent = pct;
            info.indeterminate = ind;
            info.updatedAt = System.currentTimeMillis();
        }
        ensureServiceRunningOrNotify(ctx);
    }

    public static void finishStream(Context ctx, String streamId, String title, String text, boolean isError) {
        String key = (streamId != null && !streamId.trim().isEmpty()) ? streamId.trim() : "stream";
        activeStreams.remove(key);
        if (taskWasRemoved && activeStreams.isEmpty()) {
            // App Activity was swiped away from Recents: clear orphaned JS task states and notify completion
            activeTransfers.clear();
            taskWasRemoved = false;
            stopServiceIfIdle(ctx, title, text, isError, true);
            return;
        }
        stopServiceIfIdle(ctx, title, text, isError, true);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeInstance = this;
        Context appCtx = getApplicationContext();
        TransferInfo state = pickPrimaryState();
        try {
            Notification notif = buildOngoingNotification(appCtx, state);
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ONGOING_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(ONGOING_NOTIF_ID, notif);
            }
        } catch (Throwable ignored) {}

        if (state == null) {
            stopServiceIfIdle(appCtx, null, null, false, false);
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopAllAndClearNotifications(getApplicationContext());
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        try {
            if (Build.VERSION.SDK_INT >= 24) {
                stopForeground(Service.STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {}
        try {
            NotificationManager nm = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(ONGOING_NOTIF_ID);
                nm.cancel(DONE_NOTIF_ID);
            }
        } catch (Throwable ignored) {}
        releaseWakeLockIfIdle();
        super.onDestroy();
    }
}
`;

const pivotWifiShareServiceJava = `package com.pivot.explorateur;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.ServiceInfo;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class PivotWifiShareService extends Service {

    public interface ChangeListener {
        void onShareFilesChanged();
    }

    public static final String PREFS_NAME = "pivot_wifi_prefs";
    public static final String KEY_MANUAL_STOPPED = "manual_stopped";
    public static final String KEY_PORT = "wifi_share_port";
    public static final String EXTRA_PORT = "port";
    private static final String CHANNEL_ID = "pivot_wifi_share";
    private static final int NOTIF_ID = 4087;

    private static final Object LOCK = new Object();
    private static volatile PivotWifiShareService activeInstance = null;
    private static volatile ServerSocket wifiShareSocket = null;
    private static volatile DatagramSocket udpDiscoverySocket = null;
    private static volatile boolean wifiShareRunning = false;
    private static volatile int wifiSharePort = 8765;
    private static volatile ExecutorService wifiShareExecutor = null;
    private static volatile WifiManager.WifiLock wifiLock = null;
    private static volatile NsdManager nsdManager = null;
    private static volatile NsdManager.RegistrationListener nsdRegistrationListener = null;
    private static final Map<String, JSObject> sharedFileIndex = new ConcurrentHashMap<>();
    private static volatile ChangeListener changeListener = null;

    public static void setChangeListener(ChangeListener listener) {
        changeListener = listener;
    }

    private static void notifyShareChanged() {
        ChangeListener listener = changeListener;
        if (listener != null) {
            try {
                listener.onShareFilesChanged();
            } catch (Exception ignored) {
            }
        }
    }

    public static boolean isRunning() {
        return wifiShareRunning && wifiShareSocket != null && !wifiShareSocket.isClosed();
    }

    public static int getActivePort() {
        return wifiSharePort;
    }

    public static boolean isManualStopped(Context ctx) {
        if (ctx == null) return false;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getBoolean(KEY_MANUAL_STOPPED, false);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void setManualStopped(Context ctx, boolean stopped) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(KEY_MANUAL_STOPPED, stopped).apply();
        } catch (Exception ignored) {
        }
    }

    public static int getSavedPort(Context ctx) {
        if (ctx == null) return 8765;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            int saved = prefs.getInt(KEY_PORT, 8765);
            return (saved > 0 && saved <= 65535) ? saved : 8765;
        } catch (Exception ignored) {
            return 8765;
        }
    }

    private static void savePort(Context ctx, int port) {
        if (ctx == null || port <= 0 || port > 65535) return;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putInt(KEY_PORT, port).apply();
        } catch (Exception ignored) {
        }
    }

    public static void ensureStartedIfEnabled(Context ctx) {
        if (ctx == null) return;
        if (isManualStopped(ctx)) return;
        startDaemonAndService(ctx, getSavedPort(ctx), false);
    }

    public static boolean startDaemonAndService(Context ctx, int requestedPort, boolean clearManualStop) {
        if (ctx == null) return false;
        Context appCtx = ctx.getApplicationContext();
        if (clearManualStop) {
            setManualStopped(appCtx, false);
        } else if (isManualStopped(appCtx)) {
            return false;
        }
        int portToUse = (requestedPort > 0 && requestedPort <= 65535) ? requestedPort : 8765;
        savePort(appCtx, portToUse);
        boolean daemonOk = startDaemonInternal(appCtx, portToUse);
        try {
            Intent svcIntent = new Intent(appCtx, PivotWifiShareService.class);
            svcIntent.putExtra(EXTRA_PORT, portToUse);
            ContextCompat.startForegroundService(appCtx, svcIntent);
        } catch (Throwable ignored) {
            try {
                Intent svcIntent = new Intent(appCtx, PivotWifiShareService.class);
                svcIntent.putExtra(EXTRA_PORT, portToUse);
                appCtx.startService(svcIntent);
            } catch (Throwable ignored2) {
            }
        }
        return daemonOk;
    }

    public static void stopAll(Context ctx, boolean markManualStop) {
        if (ctx != null && markManualStop) {
            setManualStopped(ctx.getApplicationContext(), true);
        }
        stopDaemonInternal();
        PivotWifiShareService inst = activeInstance;
        if (inst != null) {
            try {
                if (Build.VERSION.SDK_INT >= 24) {
                    inst.stopForeground(Service.STOP_FOREGROUND_REMOVE);
                } else {
                    inst.stopForeground(true);
                }
                inst.stopSelf();
            } catch (Exception ignored) {
            }
        } else if (ctx != null) {
            try {
                ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), PivotWifiShareService.class));
            } catch (Exception ignored) {
            }
        }
        if (ctx != null) {
            try {
                NotificationManager nm = (NotificationManager) ctx.getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(NOTIF_ID);
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeInstance = this;
        Context appCtx = getApplicationContext();
        if (isManualStopped(appCtx)) {
            stopDaemonInternal();
            stopSelf();
            return START_NOT_STICKY;
        }
        int port = getSavedPort(appCtx);
        if (intent != null && intent.hasExtra(EXTRA_PORT)) {
            int p = intent.getIntExtra(EXTRA_PORT, port);
            if (p > 0 && p <= 65535) port = p;
        }
        startForegroundSafe(appCtx, port);
        final int finalPort = port;
        new Thread(() -> {
            startDaemonInternal(appCtx, finalPort);
            if (activeInstance == this && isRunning()) {
                startForegroundSafe(appCtx, wifiSharePort);
            }
        }).start();
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopAll(getApplicationContext(), false);
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        try {
            if (Build.VERSION.SDK_INT >= 24) {
                stopForeground(Service.STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {
        }
        try {
            NotificationManager nm = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(NOTIF_ID);
            }
        } catch (Throwable ignored) {
        }
        stopDaemonInternal();
        super.onDestroy();
    }

    private void startForegroundSafe(Context appCtx, int port) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Partage Wi-Fi Pivot",
                        NotificationManager.IMPORTANCE_LOW
                    );
                    ch.setDescription("Affiche la disponibilité du partage de fichiers local pendant que Pivot est ouvert");
                    ch.setShowBadge(false);
                    nm.createNotificationChannel(ch);
                }
            }

            Intent launchIntent = appCtx.getPackageManager().getLaunchIntentForPackage(appCtx.getPackageName());
            PendingIntent pi = null;
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
                pi = PendingIntent.getActivity(appCtx, 101, launchIntent, piFlags);
            }

            String ip = getDeviceLocalIpv4(appCtx);
            String subtitle = ip != null
                ? ("Détectable sur Wi-Fi (" + ip + ":" + port + ")")
                : "Détectable sur le réseau local";

            int iconRes = getApplicationInfo().icon != 0
                ? getApplicationInfo().icon
                : android.R.drawable.stat_sys_upload_done;

            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
            builder.setContentTitle("Pivot · Partage réseau actif")
                .setContentText(subtitle)
                .setSmallIcon(iconRes)
                .setOngoing(false)
                .setAutoCancel(true);
            if (pi != null) {
                builder.setContentIntent(pi);
            }
            Notification notif = builder.build();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Throwable ignored) {
        }
    }

    private static boolean startDaemonInternal(Context appCtx, int requestedPort) {
        synchronized (LOCK) {
            if (wifiShareRunning && wifiShareSocket != null && !wifiShareSocket.isClosed()) {
                if (sharedFileIndex.isEmpty()) {
                    new Thread(() -> refreshSharedFileIndex(appCtx)).start();
                }
                if (udpDiscoverySocket == null || udpDiscoverySocket.isClosed()) {
                    startUdpResponder(appCtx);
                }
                return true;
            }

            ServerSocket bound = null;
            int chosenPort = requestedPort;
            for (int p = requestedPort; p <= requestedPort + 8; p++) {
                try {
                    ServerSocket ss = new ServerSocket();
                    ss.setReuseAddress(true);
                    ss.bind(new InetSocketAddress(p));
                    bound = ss;
                    chosenPort = p;
                    break;
                } catch (Exception ignored) {
                }
            }
            if (bound == null) {
                return false;
            }

            wifiShareSocket = bound;
            wifiSharePort = chosenPort;
            wifiShareRunning = true;
            if (wifiShareExecutor == null || wifiShareExecutor.isShutdown()) {
                wifiShareExecutor = Executors.newFixedThreadPool(6);
            }

            acquireWifiLock(appCtx);
            registerNsdService(appCtx, chosenPort);
            startUdpResponder(appCtx);

            final ServerSocket activeSocket = bound;
            Thread acceptThread = new Thread(() -> {
                while (wifiShareRunning && !activeSocket.isClosed()) {
                    try {
                        Socket client = activeSocket.accept();
                        ExecutorService ex = wifiShareExecutor;
                        if (ex != null && !ex.isShutdown()) {
                            ex.submit(() -> handleWifiShareClient(appCtx, client));
                        } else {
                            client.close();
                        }
                    } catch (Exception ignored) {
                        break;
                    }
                }
            }, "PivotHttpAccept");
            acceptThread.setDaemon(true);
            acceptThread.start();

            Thread idxThread = new Thread(() -> refreshSharedFileIndex(appCtx), "PivotShareIndex");
            idxThread.setDaemon(true);
            idxThread.start();

            return true;
        }
    }

    private static void stopDaemonInternal() {
        synchronized (LOCK) {
            wifiShareRunning = false;
            if (wifiShareSocket != null) {
                try { wifiShareSocket.close(); } catch (Exception ignored) {}
                wifiShareSocket = null;
            }
            if (udpDiscoverySocket != null) {
                try { udpDiscoverySocket.close(); } catch (Exception ignored) {}
                udpDiscoverySocket = null;
            }
            if (wifiShareExecutor != null) {
                wifiShareExecutor.shutdownNow();
                wifiShareExecutor = null;
            }
            unregisterNsdService();
            releaseWifiLock();
        }
    }

    @SuppressWarnings("deprecation")
    private static void acquireWifiLock(Context appCtx) {
        try {
            if (wifiLock != null && wifiLock.isHeld()) return;
            WifiManager wm = (WifiManager) appCtx.getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int mode = Build.VERSION.SDK_INT >= 29
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "PivotWifiShareLock");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
        } catch (Throwable ignored) {
        }
    }

    private static void releaseWifiLock() {
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Throwable ignored) {
        }
        wifiLock = null;
    }

    private static void registerNsdService(Context appCtx, int port) {
        try {
            unregisterNsdService();
            NsdManager nm = (NsdManager) appCtx.getSystemService(Context.NSD_SERVICE);
            if (nm == null) return;
            nsdManager = nm;
            String rawModel = (Build.MODEL != null ? Build.MODEL.trim() : "Android").replaceAll("[^A-Za-z0-9 _-]", "");
            if (rawModel.isEmpty()) rawModel = "Mobile";
            String svcName = "Pivot-" + rawModel;
            if (svcName.length() > 48) svcName = svcName.substring(0, 48);

            NsdServiceInfo serviceInfo = new NsdServiceInfo();
            serviceInfo.setServiceName(svcName);
            serviceInfo.setServiceType("_pivot._tcp.");
            serviceInfo.setPort(port);
            if (Build.VERSION.SDK_INT >= 21) {
                try {
                    serviceInfo.setAttribute("device", getDeviceDisplayLabel());
                    serviceInfo.setAttribute("type", "mobile");
                } catch (Throwable ignored) {
                }
            }
            NsdManager.RegistrationListener listener = new NsdManager.RegistrationListener() {
                @Override public void onServiceRegistered(NsdServiceInfo info) {}
                @Override public void onRegistrationFailed(NsdServiceInfo info, int errorCode) {}
                @Override public void onServiceUnregistered(NsdServiceInfo info) {}
                @Override public void onUnregistrationFailed(NsdServiceInfo info, int errorCode) {}
            };
            nsdRegistrationListener = listener;
            nm.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener);
        } catch (Throwable ignored) {
        }
    }

    private static void unregisterNsdService() {
        NsdManager nm = nsdManager;
        NsdManager.RegistrationListener listener = nsdRegistrationListener;
        nsdRegistrationListener = null;
        if (nm != null && listener != null) {
            try {
                nm.unregisterService(listener);
            } catch (Throwable ignored) {
            }
        }
    }

    private static void startUdpResponder(Context appCtx) {
        try {
            if (udpDiscoverySocket != null && !udpDiscoverySocket.isClosed()) {
                udpDiscoverySocket.close();
            }
            DatagramSocket ds = new DatagramSocket(null);
            ds.setReuseAddress(true);
            ds.setBroadcast(true);
            ds.bind(new InetSocketAddress(8765));
            udpDiscoverySocket = ds;

            Thread udpThread = new Thread(() -> {
                byte[] buf = new byte[512];
                while (wifiShareRunning && !ds.isClosed()) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        ds.receive(pkt);
                        String msg = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                        if (msg.toUpperCase(Locale.ROOT).startsWith("PIVOT")) {
                            JSONObject reply = new JSONObject();
                            reply.put("pivot", true);
                            reply.put("deviceName", getDeviceDisplayLabel());
                            reply.put("brand", Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "");
                            reply.put("model", Build.MODEL != null ? Build.MODEL.trim() : "Android");
                            reply.put("deviceType", "mobile");
                            reply.put("port", wifiSharePort);
                            String localIp = getDeviceLocalIpv4(appCtx);
                            String tsIp = getDeviceTailscaleIpv4(appCtx);
                            if (localIp != null) reply.put("ip", localIp);
                            if (tsIp != null) reply.put("tailscaleIp", tsIp);
                            byte[] outBytes = reply.toString().getBytes(StandardCharsets.UTF_8);
                            ds.send(new DatagramPacket(outBytes, outBytes.length, pkt.getAddress(), pkt.getPort()));
                        }
                    } catch (Exception ignored) {
                        if (ds.isClosed() || !wifiShareRunning) break;
                    }
                }
            }, "PivotUdpResponder");
            udpThread.setDaemon(true);
            udpThread.start();
        } catch (Throwable ignored) {
        }
    }

    public static JSObject buildStatusObject(Context ctx) {
        JSObject ret = new JSObject();
        String ip = getDeviceLocalIpv4(ctx);
        String tailscaleIp = getDeviceTailscaleIpv4(ctx);
        boolean running = isRunning();
        ret.put("running", running);
        ret.put("ip", ip);
        ret.put("tailscaleIp", tailscaleIp);
        ret.put("port", wifiSharePort);
        ret.put("url", (running && ip != null) ? ("http://" + ip + ":" + wifiSharePort) : null);
        ret.put("deviceName", getDeviceDisplayLabel());
        ret.put("sharedCount", sharedFileIndex.size());
        return ret;
    }

    public static String getDeviceDisplayLabel() {
        String model = Build.MODEL != null ? Build.MODEL.trim() : "Android";
        String brand = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
        if (!brand.isEmpty() && !model.toLowerCase(Locale.ROOT).startsWith(brand.toLowerCase(Locale.ROOT))) {
            return "Pivot (" + brand + " " + model + ")";
        }
        return "Pivot (" + model + ")";
    }

    private static boolean isPrivateLanIpv4(String ip) {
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

    private static boolean isTailscaleCgnatIpv4(String ip) {
        if (ip == null || !ip.startsWith("100.")) return false;
        try {
            String[] parts = ip.split("\\\\.");
            if (parts.length == 4) {
                int second = Integer.parseInt(parts[1]);
                return second >= 64 && second <= 127;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private static String formatIntIpv4(int ipInt) {
        if (ipInt == 0) return null;
        return (ipInt & 0xff) + "." + ((ipInt >> 8) & 0xff) + "." + ((ipInt >> 16) & 0xff) + "." + ((ipInt >> 24) & 0xff);
    }

    public static String getDeviceTailscaleIpv4(Context ctx) {
        if (ctx != null) {
            try {
                ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null && Build.VERSION.SDK_INT >= 23) {
                    Network[] allNets = cm.getAllNetworks();
                    if (allNets != null) {
                        for (Network net : allNets) {
                            NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                                LinkProperties lp = cm.getLinkProperties(net);
                                if (lp != null) {
                                    for (LinkAddress la : lp.getLinkAddresses()) {
                                        InetAddress addr = la.getAddress();
                                        if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                                            String ip = addr.getHostAddress();
                                            if (isTailscaleCgnatIpv4(ip)) return ip;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                String ifaceName = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                if (iface.isVirtual() && !ifaceName.contains("tun") && !ifaceName.contains("tailscale") && !ifaceName.contains("wg")) {
                    continue;
                }
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (isTailscaleCgnatIpv4(ip)) return ip;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    public static String getDeviceLocalIpv4(Context ctx) {
        if (ctx != null) {
            try {
                ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null && Build.VERSION.SDK_INT >= 23) {
                    Network[] allNets = cm.getAllNetworks();
                    if (allNets != null) {
                        for (Network net : allNets) {
                            NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                            if (caps != null && (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                                || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) {
                                LinkProperties lp = cm.getLinkProperties(net);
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
                    }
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
                WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    WifiInfo wifiInfo = wm.getConnectionInfo();
                    if (wifiInfo != null) {
                        String ip = formatIntIpv4(wifiInfo.getIpAddress());
                        if (isPrivateLanIpv4(ip)) return ip;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        try {
            String fallback = null;
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                String ifaceName = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null) continue;
                    if (ifaceName.startsWith("wlan") || ifaceName.startsWith("swlan")
                        || ifaceName.startsWith("eth") || ifaceName.startsWith("ap")) {
                        if (isPrivateLanIpv4(ip)) return ip;
                    }
                    if (fallback == null && isPrivateLanIpv4(ip)) fallback = ip;
                }
            }
            if (fallback != null) return fallback;
        } catch (Exception ignored) {
        }
        return getDeviceTailscaleIpv4(ctx);
    }

    private static String detectKind(String name, String mime) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf") || m.equals("application/pdf")) return "pdf";
        if (lower.endsWith(".docx") || lower.endsWith(".doc") || lower.endsWith(".rtf") || lower.endsWith(".odt")
            || m.contains("wordprocessingml") || m.equals("application/msword")) return "word";
        if (lower.endsWith(".apk") || lower.endsWith(".xapk") || lower.endsWith(".aab")
            || m.equals("application/vnd.android.package-archive")) return "apk";
        if (m.startsWith("image/") || lower.matches(".*\\\\.(png|jpe?g|webp|gif|bmp|heic|heif|avif|svg|raw|dng|ico|tiff?)$")) return "image";
        if (m.startsWith("video/") || lower.matches(".*\\\\.(mp4|mkv|webm|mov|avi|3gp|m4v|ts|m2ts|vob|wmv|flv|mpeg|mpg)$")) return "video";
        if (m.startsWith("audio/") || lower.matches(".*\\\\.(mp3|wav|ogg|opus|m4a|flac|aac|wma|aiff|midi?|amr)$")) return "audio";
        if (lower.matches(".*\\\\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso|dmg|cab|zst)$")) return "archive";
        return "document";
    }

    private static String guessMimeType(String filename) {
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

    private static File resolveStorageVolumeDir(StorageVolume vol) {
        if (vol == null) return null;
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                File dir = vol.getDirectory();
                if (dir != null && dir.exists() && dir.isDirectory()) return dir;
            }
            java.lang.reflect.Method m = vol.getClass().getMethod("getPathFile");
            Object res = m.invoke(vol);
            if (res instanceof File) {
                File dir = (File) res;
                if (dir.exists() && dir.isDirectory()) return dir;
            }
        } catch (Exception ignored) {
            try {
                java.lang.reflect.Method mp = vol.getClass().getMethod("getPath");
                Object p = mp.invoke(vol);
                if (p instanceof String && !((String) p).isEmpty()) {
                    File dir = new File((String) p);
                    if (dir.exists() && dir.isDirectory()) return dir;
                }
            } catch (Exception ignored2) {}
        }
        return null;
    }

    private static String resolveStorageVolumeLabel(Context ctx, File volDir, boolean isPrimary) {
        if (isPrimary) return "Stockage interne";
        try {
            StorageManager sm = (StorageManager) ctx.getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= 24) {
                String targetCanon = volDir.getCanonicalPath();
                for (StorageVolume sv : sm.getStorageVolumes()) {
                    File svDir = resolveStorageVolumeDir(sv);
                    if (svDir != null && svDir.getCanonicalPath().equals(targetCanon)) {
                        String desc = sv.getDescription(ctx);
                        if (desc != null && !desc.trim().isEmpty()) return desc.trim();
                    }
                }
            }
        } catch (Exception ignored) {}
        String n = volDir.getName();
        return (n != null && !n.isEmpty()) ? ("Volume externe · " + n) : "Volume externe";
    }

    private static List<File> collectAllStorageRoots(Context ctx) {
        List<File> roots = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        File primary = Environment.getExternalStorageDirectory();
        if (primary != null && primary.exists() && primary.isDirectory()) {
            try {
                seen.add(primary.getCanonicalPath());
                roots.add(primary);
            } catch (Exception ignored) {
                seen.add(primary.getAbsolutePath());
                roots.add(primary);
            }
        }
        try {
            StorageManager sm = (StorageManager) ctx.getSystemService(Context.STORAGE_SERVICE);
            if (sm != null && Build.VERSION.SDK_INT >= 24) {
                for (StorageVolume sv : sm.getStorageVolumes()) {
                    File svDir = resolveStorageVolumeDir(sv);
                    if (svDir == null || !svDir.exists() || !svDir.isDirectory()) continue;
                    String canon = svDir.getCanonicalPath();
                    if (!seen.contains(canon)) {
                        seen.add(canon);
                        roots.add(svDir);
                    }
                }
            }
        } catch (Exception ignored) {}
        try {
            File[] extDirs = ctx.getExternalFilesDirs(null);
            if (extDirs != null) {
                for (File d : extDirs) {
                    if (d == null) continue;
                    String abs = d.getAbsolutePath();
                    int idx = abs.indexOf("/Android/");
                    if (idx > 0) {
                        File volRoot = new File(abs.substring(0, idx));
                        if (volRoot.exists() && volRoot.isDirectory()) {
                            String canon = volRoot.getCanonicalPath();
                            if (!seen.contains(canon)) {
                                seen.add(canon);
                                roots.add(volRoot);
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        try {
            File storageDir = new File("/storage");
            File[] entries = storageDir.listFiles();
            if (entries != null) {
                for (File f : entries) {
                    if (f == null || !f.isDirectory()) continue;
                    String n = f.getName();
                    if ("self".equals(n) || "emulated".equals(n) || !f.canRead()) continue;
                    String canon = f.getCanonicalPath();
                    if (!seen.contains(canon)) {
                        seen.add(canon);
                        roots.add(f);
                    }
                }
            }
        } catch (Exception ignored) {}
        return roots;
    }

    private static File resolveRootVolumeForDir(Context ctx, File dir) {
        File primary = Environment.getExternalStorageDirectory();
        if (dir == null) return primary;
        String abs = dir.getAbsolutePath();
        File best = null;
        for (File r : collectAllStorageRoots(ctx)) {
            String rp = r.getAbsolutePath();
            if (abs.equals(rp) || abs.startsWith(rp + "/")) {
                if (best == null || rp.length() > best.getAbsolutePath().length()) best = r;
            }
        }
        return best != null ? best : primary;
    }

    private static String extractFolderNameFromTreeId(String treeDocId) {
        if (treeDocId == null || treeDocId.isEmpty()) return "Dossier lié";
        int colon = treeDocId.lastIndexOf(':');
        String afterColon = colon >= 0 ? treeDocId.substring(colon + 1) : treeDocId;
        int slash = afterColon.lastIndexOf('/');
        String clean = slash >= 0 ? afterColon.substring(slash + 1) : afterColon;
        return clean.isEmpty() ? "Stockage lié" : clean;
    }

    private static void queryMediaStore(Context ctx, Uri collection, String forcedKind, JSArray out, Set<String> seenKeys, int limit) {
        ContentResolver resolver = ctx.getContentResolver();
        String[] projection = Build.VERSION.SDK_INT >= 30
            ? new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.IS_TRASHED, MediaStore.MediaColumns.IS_PENDING }
            : Build.VERSION.SDK_INT >= 29
            ? new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.IS_PENDING }
            : new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED };
        boolean canVerifyExistence = Build.VERSION.SDK_INT < 29 || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager());
        try (Cursor cursor = resolver.query(collection, projection, null, null, MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
            int nameCol = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
            int relCol = Build.VERSION.SDK_INT >= 29 ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
            int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int trashedCol = Build.VERSION.SDK_INT >= 30 ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_TRASHED) : -1;
            int pendingCol = Build.VERSION.SDK_INT >= 29 ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_PENDING) : -1;
            while (cursor.moveToNext() && out.length() < limit) {
                if (trashedCol >= 0 && cursor.getInt(trashedCol) != 0) continue;
                if (pendingCol >= 0 && cursor.getInt(pendingCol) != 0) continue;
                String path = dataCol >= 0 ? cursor.getString(dataCol) : null;
                String relPath = relCol >= 0 ? cursor.getString(relCol) : null;
                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                if ((name == null || name.isEmpty()) && path != null) name = new File(path).getName();
                if (name == null || name.isEmpty() || name.startsWith(".") || name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                String mimeLower = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
                if (mimeLower.equals("vnd.android.document/directory") || mimeLower.equals("inode/directory") || mimeLower.endsWith("/directory")) continue;
                if (path != null && !path.isEmpty()) {
                    if (path.contains("/.")) continue;
                    File fCheck = new File(path);
                    if (fCheck.exists()) {
                        if (fCheck.isDirectory()) continue;
                    } else if (canVerifyExistence) {
                        continue;
                    }
                }
                if (relPath != null && (relPath.startsWith(".") || relPath.contains("/."))) continue;
                if (forcedKind == null) {
                    boolean hasExt = name.lastIndexOf('.') > 0 && name.lastIndexOf('.') < name.length() - 1;
                    boolean hasKnownMime = mimeLower.startsWith("image/") || mimeLower.startsWith("video/")
                        || mimeLower.startsWith("audio/") || mimeLower.equals("application/pdf")
                        || mimeLower.equals("application/msword") || mimeLower.contains("wordprocessingml")
                        || mimeLower.equals("application/vnd.android.package-archive");
                    if (!hasExt && !hasKnownMime) continue;
                }
                String kind = forcedKind != null ? forcedKind : detectKind(name, mime);
                long id = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                long modSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                Uri itemUri = id > 0 ? ContentUris.withAppendedId(collection, id) : null;
                String parentFolder = "Stockage mobile";
                if (path != null && !path.isEmpty()) {
                    File parent = new File(path).getParentFile();
                    if (parent != null && parent.getName() != null && !parent.getName().isEmpty()) parentFolder = parent.getName();
                } else if (relPath != null && !relPath.isEmpty()) {
                    String cleanRel = relPath.replaceAll("/+$", "");
                    int lastSlash = cleanRel.lastIndexOf('/');
                    String seg = lastSlash >= 0 ? cleanRel.substring(lastSlash + 1) : cleanRel;
                    if (!seg.isEmpty()) parentFolder = seg;
                }
                if (parentFolder.startsWith(".")) continue;
                if (parentFolder.equals("0")) parentFolder = "Stockage interne";
                String dedupKey = (path != null && !path.isEmpty()) ? path : (itemUri != null ? itemUri.toString() : (collection.toString() + "/" + name + ":" + size));
                if (seenKeys.contains(dedupKey)) continue;
                seenKeys.add(dedupKey);
                String softKey = "meta:" + parentFolder.toLowerCase(Locale.ROOT) + "/" + name.toLowerCase(Locale.ROOT) + ":" + size;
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
        } catch (Exception ignored) {}
    }

    private static void walkDirectory(File dir, JSArray out, Set<String> seenKeys, int depth, int limit) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 18 || out.length() >= limit) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (out.length() >= limit) break;
            String fname = child.getName();
            if (fname == null || fname.equals(".") || fname.equals("..") || fname.startsWith(".")) continue;
            if (child.isDirectory()) {
                if (fname.equals(".thumbnails") || fname.equals("LOST.DIR")) continue;
                String absLower = child.getAbsolutePath().toLowerCase(Locale.ROOT);
                if (absLower.endsWith("/android/data") || absLower.endsWith("/android/obb")) {
                    File[] testList = child.listFiles();
                    if (testList == null || testList.length == 0) continue;
                }
                walkDirectory(child, out, seenKeys, depth + 1, limit);
            } else if (child.isFile()) {
                if (fname.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                String path = child.getAbsolutePath();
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
                obj.put("kind", detectKind(fname, ""));
                obj.put("size", size);
                obj.put("mimeType", guessMimeType(fname));
                obj.put("modifiedAt", child.lastModified());
                obj.put("parentFolder", parentName);
                out.put(obj);
            }
        }
    }

    private static void walkSafTree(ContentResolver resolver, Uri treeUri, String parentDocumentId, String folderName, JSArray out, Set<String> seenKeys, int depth, int limit) {
        if (depth > 18 || out.length() >= limit || parentDocumentId == null) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId);
        String[] projection = new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED };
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
                if (docId == null || name == null || name.isEmpty()) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkSafTree(resolver, treeUri, docId, name, out, seenKeys, depth + 1, limit);
                    continue;
                }
                if (name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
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
                obj.put("kind", detectKind(name, mime));
                obj.put("size", size);
                obj.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                obj.put("modifiedAt", modifiedAt > 0 ? modifiedAt : System.currentTimeMillis());
                obj.put("parentFolder", folderName);
                out.put(obj);
            }
        } catch (Exception ignored) {}
    }

    private static void queryMediaStoreDirectoryFallback(Context ctx, File targetDir, File rootVol, Map<String, int[]> outSubFolderCounts, List<JSObject> outExtraFiles, Set<String> seenFileKeys) {
        if (targetDir == null || rootVol == null) return;
        String rootAbs = rootVol.getAbsolutePath().replaceAll("/+$", "");
        String targetAbs = targetDir.getAbsolutePath().replaceAll("/+$", "");
        String relTarget;
        if (targetAbs.equals(rootAbs)) relTarget = "";
        else if (targetAbs.startsWith(rootAbs + "/")) relTarget = targetAbs.substring(rootAbs.length() + 1);
        else return;
        String relTargetLower = relTarget.toLowerCase(Locale.ROOT);
        ContentResolver resolver = ctx.getContentResolver();
        List<Uri> collections = new ArrayList<>();
        collections.add(MediaStore.Files.getContentUri("external"));
        if (Build.VERSION.SDK_INT >= 29) collections.add(MediaStore.Downloads.EXTERNAL_CONTENT_URI);
        String[] projection = Build.VERSION.SDK_INT >= 30
            ? new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.IS_TRASHED, MediaStore.MediaColumns.IS_PENDING }
            : Build.VERSION.SDK_INT >= 29
            ? new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.IS_PENDING }
            : new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.DATE_MODIFIED };
        boolean canVerifyExistence = Build.VERSION.SDK_INT < 29 || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager());
        for (Uri colUri : collections) {
            try (Cursor cursor = resolver.query(colUri, projection, null, null, null)) {
                if (cursor == null) continue;
                int idCol = cursor.getColumnIndex(MediaStore.MediaColumns._ID);
                int nameCol = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
                int dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
                int relCol = Build.VERSION.SDK_INT >= 29 ? cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH) : -1;
                int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
                int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
                int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
                int trashedCol = Build.VERSION.SDK_INT >= 30 ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_TRASHED) : -1;
                int pendingCol = Build.VERSION.SDK_INT >= 29 ? cursor.getColumnIndex(MediaStore.MediaColumns.IS_PENDING) : -1;
                while (cursor.moveToNext()) {
                    if (trashedCol >= 0 && cursor.getInt(trashedCol) != 0) continue;
                    if (pendingCol >= 0 && cursor.getInt(pendingCol) != 0) continue;
                    String dataPath = dataCol >= 0 ? cursor.getString(dataCol) : null;
                    if (dataPath != null && !dataPath.isEmpty()) {
                        if (!dataPath.startsWith(rootAbs + "/")) continue;
                        if (canVerifyExistence && !new File(dataPath).exists()) continue;
                    }
                    String relDir = relCol >= 0 ? cursor.getString(relCol) : null;
                    if (relDir != null) relDir = relDir.replace('\\\\', '/').replaceAll("^/+|/+$", "");
                    if ((relDir == null || relDir.isEmpty()) && dataPath != null && dataPath.startsWith(rootAbs + "/")) {
                        File parentF = new File(dataPath).getParentFile();
                        String pAbs = parentF != null ? parentF.getAbsolutePath().replaceAll("/+$", "") : "";
                        if (pAbs.equals(rootAbs)) relDir = "";
                        else if (pAbs.startsWith(rootAbs + "/")) relDir = pAbs.substring(rootAbs.length() + 1);
                    }
                    if (relDir == null) continue;
                    String relDirLower = relDir.toLowerCase(Locale.ROOT);
                    if (relTargetLower.isEmpty()) {
                        if (!relDir.isEmpty()) {
                            int slash = relDir.indexOf('/');
                            String seg = slash >= 0 ? relDir.substring(0, slash) : relDir;
                            if (!seg.isEmpty() && !seg.startsWith(".") && outSubFolderCounts != null) {
                                int[] cnt = outSubFolderCounts.get(seg);
                                if (cnt == null) { cnt = new int[] { 0, 0 }; outSubFolderCounts.put(seg, cnt); }
                                if (slash >= 0) cnt[0]++; else cnt[1]++;
                            }
                            continue;
                        }
                    } else if (relDirLower.startsWith(relTargetLower + "/")) {
                        String rem = relDir.substring(relTarget.length() + 1);
                        int slash = rem.indexOf('/');
                        String seg = slash >= 0 ? rem.substring(0, slash) : rem;
                        if (!seg.isEmpty() && !seg.startsWith(".") && outSubFolderCounts != null) {
                            int[] cnt = outSubFolderCounts.get(seg);
                            if (cnt == null) { cnt = new int[] { 0, 0 }; outSubFolderCounts.put(seg, cnt); }
                            if (slash >= 0) cnt[0]++; else cnt[1]++;
                        }
                        continue;
                    } else if (!relDirLower.equals(relTargetLower)) {
                        continue;
                    }
                    if (outExtraFiles == null) continue;
                    String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                    if ((name == null || name.isEmpty()) && dataPath != null) name = new File(dataPath).getName();
                    if (name == null || name.isEmpty() || name.startsWith(".") || name.toLowerCase(Locale.ROOT).endsWith(".ini")) continue;
                    long id = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                    long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                    long modSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                    String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                    Uri itemUri = id > 0 ? ContentUris.withAppendedId(colUri, id) : null;
                    String fPath = (dataPath != null && !dataPath.isEmpty()) ? dataPath : (targetAbs + "/" + name);
                    String nameKey = name.toLowerCase(Locale.ROOT);
                    if (seenFileKeys != null && (seenFileKeys.contains(fPath) || seenFileKeys.contains(nameKey))) continue;
                    if (seenFileKeys != null) { seenFileKeys.add(fPath); seenFileKeys.add(nameKey); }
                    JSObject item = new JSObject();
                    item.put("id", "device-" + fPath.hashCode() + "-" + name);
                    item.put("name", name);
                    item.put("path", fPath);
                    item.put("uri", itemUri != null ? itemUri.toString() : "");
                    item.put("kind", detectKind(name, mime));
                    item.put("size", size);
                    item.put("mimeType", (mime != null && !mime.isEmpty()) ? mime : guessMimeType(name));
                    item.put("modifiedAt", modSec > 0 ? modSec * 1000L : System.currentTimeMillis());
                    item.put("parentFolder", targetDir.getName());
                    outExtraFiles.add(item);
                }
            } catch (Exception ignored) {}
        }
    }

    private static void refreshSharedFileIndex(Context ctx) {
        JSArray files = new JSArray();
        Set<String> seenKeys = new HashSet<>();
        queryMediaStore(ctx, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenKeys, 3000);
        queryMediaStore(ctx, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenKeys, files.length() + 2000);
        queryMediaStore(ctx, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenKeys, files.length() + 2000);
        if (Build.VERSION.SDK_INT >= 29) {
            queryMediaStore(ctx, MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenKeys, files.length() + 3000);
        }
        queryMediaStore(ctx, MediaStore.Files.getContentUri("external"), null, files, seenKeys, files.length() + 4000);
        try {
            ContentResolver resolver = ctx.getContentResolver();
            List<UriPermission> persisted = resolver.getPersistedUriPermissions();
            int safMax = files.length() + 3000;
            for (UriPermission perm : persisted) {
                if (files.length() >= safMax) break;
                if (!perm.isReadPermission()) continue;
                Uri treeUri = perm.getUri();
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                walkSafTree(resolver, treeUri, rootDocId, extractFolderNameFromTreeId(rootDocId), files, seenKeys, 0, safMax);
            }
        } catch (Exception ignored) {}
        int dirMax = 15000;
        for (File volRoot : collectAllStorageRoots(ctx)) {
            if (files.length() >= dirMax) break;
            walkDirectory(volRoot, files, seenKeys, 0, dirMax);
        }
        sharedFileIndex.clear();
        for (int i = 0; i < files.length(); i++) {
            try {
                JSObject obj = new JSObject(files.getJSONObject(i).toString());
                String id = obj.getString("id");
                if (id != null && !id.isEmpty()) sharedFileIndex.put(id, obj);
            } catch (Exception ignored) {}
        }
    }

    private static void writeHttpResponse(OutputStream out, int status, String statusText, String contentType, byte[] body) throws Exception {
        String headers = "HTTP/1.1 " + status + " " + statusText + "\\r\\n"
            + "Content-Type: " + contentType + "\\r\\n"
            + "Content-Length: " + body.length + "\\r\\n"
            + "Accept-Ranges: bytes\\r\\n"
            + "Access-Control-Allow-Origin: *\\r\\n"
            + "Access-Control-Allow-Methods: GET, HEAD, POST, PUT, DELETE, OPTIONS\\r\\n"
            + "Access-Control-Allow-Headers: Content-Type, X-File-Name, X-Relative-Dir, Range\\r\\n"
            + "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\\r\\n"
            + "Server: Pivot-WiFi-Share/1.0\\r\\n"
            + "X-Pivot-Device: " + getDeviceDisplayLabel() + "\\r\\n"
            + "Connection: close\\r\\n\\r\\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        if (body.length > 0) out.write(body);
        out.flush();
    }

    private static String sanitizeWifiRelDir(String rawRel) {
        if (rawRel == null || rawRel.trim().isEmpty()) return "";
        String[] parts = rawRel.replace('\\\\', '/').split("/");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            String seg = p.trim();
            if (seg.isEmpty() || seg.equals(".") || seg.equals("..")) continue;
            if (sb.length() > 0) sb.append("/");
            sb.append(seg);
        }
        return sb.toString();
    }

    private static File resolveUniqueDestFile(File targetDir, String desiredName) {
        String safeName = (desiredName == null || desiredName.trim().isEmpty())
            ? "fichier"
            : desiredName.replace("/", "_").replace("\\\\", "_").trim();
        File candidate = new File(targetDir, safeName);
        if (!candidate.exists()) return candidate;
        int dot = safeName.lastIndexOf('.');
        String stem = dot > 0 ? safeName.substring(0, dot) : safeName;
        String ext = dot > 0 ? safeName.substring(dot) : "";
        for (int i = 1; i < 500; i++) {
            File alt = new File(targetDir, stem + " (" + i + ")" + ext);
            if (!alt.exists()) return alt;
        }
        return new File(targetDir, stem + "_" + System.currentTimeMillis() + ext);
    }

    private static long saveReceivedWifiStream(Context ctx, String fileName, String safeRelDir, InputStream in, long contentLength) throws Exception {
        byte[] chunk = new byte[65536];
        long written = 0;
        String relFolder = (safeRelDir != null && !safeRelDir.isEmpty()) ? ("Pivot/" + safeRelDir) : "Pivot";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver resolver = ctx.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, guessMimeType(fileName));
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + relFolder);
            Uri inserted = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (inserted != null) {
                try (OutputStream os = resolver.openOutputStream(inserted)) {
                    if (os != null) {
                        while (contentLength < 0 || written < contentLength) {
                            int toRead = contentLength < 0 ? chunk.length : (int) Math.min(chunk.length, contentLength - written);
                            int n = in.read(chunk, 0, toRead);
                            if (n == -1) break;
                            os.write(chunk, 0, n);
                            written += n;
                        }
                        os.flush();
                    }
                }
                return written;
            }
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), relFolder);
        if (!dir.exists()) dir.mkdirs();
        File target = resolveUniqueDestFile(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(target)) {
            while (contentLength < 0 || written < contentLength) {
                int toRead = contentLength < 0 ? chunk.length : (int) Math.min(chunk.length, contentLength - written);
                int n = in.read(chunk, 0, toRead);
                if (n == -1) break;
                fos.write(chunk, 0, n);
                written += n;
            }
            fos.flush();
        }
        MediaScannerConnection.scanFile(ctx, new String[] { target.getAbsolutePath() }, null, null);
        return written;
    }

    private static void handleWifiShareClient(Context ctx, Socket client) {
        try {
            client.setSoTimeout(120000);
            BufferedInputStream bis = new BufferedInputStream(client.getInputStream(), 65536);
            OutputStream out = client.getOutputStream();

            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int headerByte;
            int prev3 = 0, prev2 = 0, prev1 = 0;
            while ((headerByte = bis.read()) != -1) {
                headerBuf.write(headerByte);
                if (prev3 == '\\r' && prev2 == '\\n' && prev1 == '\\r' && headerByte == '\\n') break;
                prev3 = prev2; prev2 = prev1; prev1 = headerByte;
                if (headerBuf.size() > 32768) break;
            }

            String headerStr = headerBuf.toString(StandardCharsets.UTF_8.name());
            String[] lines = headerStr.split("\\r?\\n");
            if (lines.length == 0) { client.close(); return; }
            String[] reqLine = lines[0].split(" ");
            String method = reqLine.length > 0 ? reqLine[0].toUpperCase(Locale.ROOT) : "GET";
            String rawTarget = reqLine.length > 1 ? reqLine[1] : "/";

            if (method.equals("OPTIONS")) {
                writeHttpResponse(out, 204, "No Content", "text/plain", new byte[0]);
                client.close();
                return;
            }

            long contentLength = -1;
            String acceptHeader = "";
            String rangeHeader = null;
            String xFileName = null;
            String xRelDir = null;
            for (int i = 1; i < lines.length; i++) {
                int idx = lines[i].indexOf(':');
                if (idx <= 0) continue;
                String k = lines[i].substring(0, idx).trim().toLowerCase(Locale.ROOT);
                String v = lines[i].substring(idx + 1).trim();
                if (k.equals("content-length")) {
                    try { contentLength = Long.parseLong(v); } catch (Exception ignored) {}
                } else if (k.equals("accept")) acceptHeader = v.toLowerCase(Locale.ROOT);
                else if (k.equals("range")) rangeHeader = v.toLowerCase(Locale.ROOT);
                else if (k.equals("x-file-name")) xFileName = URLDecoder.decode(v, "UTF-8");
                else if (k.equals("x-relative-dir")) xRelDir = URLDecoder.decode(v, "UTF-8");
            }

            String reqPath = rawTarget;
            String queryStr = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                reqPath = rawTarget.substring(0, qIdx);
                queryStr = rawTarget.substring(qIdx + 1);
            }

            if ((xRelDir == null || xRelDir.isEmpty()) && !queryStr.isEmpty()) {
                for (String param : queryStr.split("&")) {
                    if (param.startsWith("relDir=")) xRelDir = URLDecoder.decode(param.substring(7), "UTF-8");
                }
            }
            String safeRelDir = sanitizeWifiRelDir(xRelDir);

            if (method.equals("POST") && reqPath.equals("/mkdir")) {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    safeRelDir.isEmpty() ? "Pivot" : ("Pivot/" + safeRelDir));
                if (!dir.exists()) dir.mkdirs();
                notifyShareChanged();
                JSObject ok = new JSObject();
                ok.put("created", true);
                ok.put("relDir", safeRelDir);
                writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", ok.toString().getBytes(StandardCharsets.UTF_8));
                client.close();
                return;
            }

            if (method.equals("POST") || method.equals("PUT")) {
                String fileName = xFileName;
                if ((fileName == null || fileName.isEmpty()) && !queryStr.isEmpty()) {
                    for (String param : queryStr.split("&")) {
                        if (param.startsWith("name=")) fileName = URLDecoder.decode(param.substring(5), "UTF-8");
                    }
                }
                if ((fileName == null || fileName.isEmpty()) && reqPath.length() > 1 && !reqPath.equals("/upload")) {
                    fileName = URLDecoder.decode(reqPath.substring(reqPath.lastIndexOf('/') + 1), "UTF-8");
                }
                if (fileName == null || fileName.isEmpty()) fileName = "transfert-" + System.currentTimeMillis() + ".bin";
                fileName = new File(fileName).getName();

                long savedBytes = saveReceivedWifiStream(ctx, fileName, safeRelDir, bis, contentLength);
                notifyShareChanged();
                JSObject ok = new JSObject();
                ok.put("saved", true);
                ok.put("name", fileName);
                ok.put("relDir", safeRelDir);
                ok.put("size", savedBytes);
                writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", ok.toString().getBytes(StandardCharsets.UTF_8));
                client.close();
                return;
            }

            if (reqPath.startsWith("/file/")) {
                if (sharedFileIndex.isEmpty()) refreshSharedFileIndex(ctx);
                String id = URLDecoder.decode(reqPath.substring(6), "UTF-8");
                JSObject meta = sharedFileIndex.get(id);
                if (meta == null) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                String path = meta.optString("path", "");
                String uriStr = meta.optString("uri", "");

                if (method.equals("DELETE")) {
                    boolean deleted = false;
                    if (path != null && !path.isEmpty()) {
                        File targetFile = new File(path);
                        if (targetFile.exists()) {
                            deleted = targetFile.delete();
                            if (deleted) {
                                try {
                                    ctx.getContentResolver().delete(MediaStore.Files.getContentUri("external"), MediaStore.MediaColumns.DATA + "=?", new String[] { targetFile.getAbsolutePath() });
                                } catch (Exception ignored) {}
                                MediaScannerConnection.scanFile(ctx, new String[] { targetFile.getAbsolutePath() }, null, null);
                            }
                        } else if (Build.VERSION.SDK_INT < 29 || (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager())) {
                            deleted = true;
                            try {
                                ctx.getContentResolver().delete(MediaStore.Files.getContentUri("external"), MediaStore.MediaColumns.DATA + "=?", new String[] { path });
                            } catch (Exception ignored) {}
                        }
                    }
                    if (!deleted && uriStr != null && uriStr.startsWith("content://")) {
                        try {
                            Uri parsedUri = Uri.parse(uriStr);
                            if (DocumentsContract.isDocumentUri(ctx, parsedUri)) deleted = DocumentsContract.deleteDocument(ctx.getContentResolver(), parsedUri);
                            else deleted = ctx.getContentResolver().delete(parsedUri, null, null) > 0;
                        } catch (Exception ignored) {}
                    }
                    if (!deleted) {
                        writeHttpResponse(out, 403, "Forbidden", "text/plain", "Cannot delete file".getBytes(StandardCharsets.UTF_8));
                        client.close();
                        return;
                    }
                    sharedFileIndex.remove(id);
                    notifyShareChanged();
                    JSObject ok = new JSObject();
                    ok.put("deleted", true);
                    writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", ok.toString().getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }

                String mime = meta.optString("mimeType", "application/octet-stream");
                long totalSize = meta.optLong("size", -1L);
                File localFile = (path != null && !path.isEmpty()) ? new File(path) : null;
                boolean canRandomRead = localFile != null && localFile.exists() && localFile.canRead();
                if (canRandomRead) totalSize = localFile.length();

                if (canRandomRead && rangeHeader != null && rangeHeader.startsWith("bytes=") && totalSize > 0) {
                    String rangeSpec = rangeHeader.substring(6).trim();
                    int dash = rangeSpec.indexOf('-');
                    long start = 0; long end = totalSize - 1;
                    if (dash >= 0) {
                        String sPart = rangeSpec.substring(0, dash).trim();
                        String ePart = rangeSpec.substring(dash + 1).trim();
                        try {
                            if (!sPart.isEmpty()) start = Long.parseLong(sPart);
                            if (!ePart.isEmpty()) end = Long.parseLong(ePart);
                        } catch (Exception ignored) {}
                    }
                    if (start < 0) start = 0;
                    if (end >= totalSize) end = totalSize - 1;
                    if (start > end) start = 0;
                    long partLen = (end - start) + 1;
                    String respHeaders = "HTTP/1.1 206 Partial Content\\r\\n"
                        + "Content-Type: " + mime + "\\r\\n"
                        + "Content-Length: " + partLen + "\\r\\n"
                        + "Content-Range: bytes " + start + "-" + end + "/" + totalSize + "\\r\\n"
                        + "Accept-Ranges: bytes\\r\\n"
                        + "Access-Control-Allow-Origin: *\\r\\n"
                        + "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\\r\\n"
                        + "Server: Pivot-WiFi-Share/1.0\\r\\n"
                        + "Connection: close\\r\\n\\r\\n";
                    out.write(respHeaders.getBytes(StandardCharsets.UTF_8));
                    if (!method.equals("HEAD")) {
                        try (RandomAccessFile raf = new RandomAccessFile(localFile, "r")) {
                            raf.seek(start);
                            byte[] chunk = new byte[65536];
                            long rem = partLen;
                            while (rem > 0) {
                                int toRead = (int) Math.min(chunk.length, rem);
                                int n = raf.read(chunk, 0, toRead);
                                if (n == -1) break;
                                out.write(chunk, 0, n);
                                rem -= n;
                            }
                        }
                    }
                    out.flush();
                    client.close();
                    return;
                }

                InputStream fis = null;
                if (canRandomRead) fis = new FileInputStream(localFile);
                else if (uriStr != null && uriStr.startsWith("content://")) {
                    try { fis = ctx.getContentResolver().openInputStream(Uri.parse(uriStr)); } catch (Exception ignored) {}
                }
                if (fis == null) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Unreadable".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 200 OK\\r\\n");
                hdr.append("Content-Type: ").append(mime).append("\\r\\n");
                if (totalSize >= 0) hdr.append("Content-Length: ").append(totalSize).append("\\r\\n");
                hdr.append("Accept-Ranges: bytes\\r\\n");
                hdr.append("Access-Control-Allow-Origin: *\\r\\n");
                hdr.append("Access-Control-Allow-Methods: GET, HEAD, POST, PUT, DELETE, OPTIONS\\r\\n");
                hdr.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\\r\\n");
                hdr.append("Server: Pivot-WiFi-Share/1.0\\r\\n");
                hdr.append("X-Pivot-Device: ").append(getDeviceDisplayLabel()).append("\\r\\n");
                hdr.append("Connection: close\\r\\n\\r\\n");
                out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));

                if (!method.equals("HEAD")) {
                    byte[] chunk = new byte[65536];
                    int n;
                    while ((n = fis.read(chunk)) != -1) out.write(chunk, 0, n);
                }
                fis.close();
                out.flush();
                client.close();
                return;
            }

            String ip = getDeviceLocalIpv4(ctx);
            String baseUrl = "http://" + (ip != null ? ip : "127.0.0.1") + ":" + wifiSharePort;
            boolean wantsJson = acceptHeader.contains("application/json") || queryStr.contains("format=json") || reqPath.startsWith("/folder/") || reqPath.startsWith("/dir");

            if (reqPath.equals("/") || reqPath.equals("/index.html")) {
                if (wantsJson) {
                    JSArray dirs = new JSArray();
                    JSObject stockRoot = new JSObject();
                    stockRoot.put("name", "Stockage mobile");
                    stockRoot.put("url", baseUrl + "/dir/");
                    stockRoot.put("isDirectory", true);
                    dirs.put(stockRoot);
                    String[][] cats = new String[][] {
                        { "Photos", "Photos" }, { "Videos", "Videos" }, { "Audio", "Audio" }, { "Documents", "Documents" }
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
                    html.append("<h2>").append(getDeviceDisplayLabel()).append("</h2><ul>");
                    html.append("<li><a href='/dir/'>Stockage mobile/</a></li>");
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

            if (reqPath.equals("/dir") || reqPath.startsWith("/dir/")) {
                String dirParam = "";
                if (!queryStr.isEmpty()) {
                    for (String param : queryStr.split("&")) {
                        if (param.startsWith("path=")) {
                            dirParam = URLDecoder.decode(param.substring(5), "UTF-8");
                            break;
                        }
                    }
                }
                if (dirParam.trim().isEmpty()) {
                    JSArray rootsArr = new JSArray();
                    StringBuilder html = new StringBuilder("<!doctype html><html><head><meta charset='utf-8'><title>Stockage mobile</title></head><body><ul>");
                    List<File> vols = collectAllStorageRoots(ctx);
                    File primaryVol = Environment.getExternalStorageDirectory();
                    String primaryAbs = primaryVol != null ? primaryVol.getAbsolutePath() : "";
                    for (File vol : vols) {
                        boolean isPrimary = vol.getAbsolutePath().equals(primaryAbs);
                        String vLabel = resolveStorageVolumeLabel(ctx, vol, isPrimary);
                        String vUrl = baseUrl + "/dir/?path=" + URLEncoder.encode(vol.getAbsolutePath(), "UTF-8");
                        JSObject row = new JSObject();
                        row.put("name", vLabel);
                        row.put("url", vUrl);
                        row.put("isDirectory", true);
                        rootsArr.put(row);
                        html.append("<li><a href='").append(vUrl).append("'>").append(vLabel).append("/</a></li>");
                    }
                    html.append("</ul></body></html>");
                    if (acceptHeader.contains("application/json") || queryStr.contains("format=json") || !acceptHeader.contains("text/html")) {
                        writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", rootsArr.toString().getBytes(StandardCharsets.UTF_8));
                    } else {
                        writeHttpResponse(out, 200, "OK", "text/html; charset=utf-8", html.toString().getBytes(StandardCharsets.UTF_8));
                    }
                    client.close();
                    return;
                }

                File targetDir = new File(dirParam);
                if (!targetDir.exists() || !targetDir.isDirectory()) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Directory not found".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                File rootVol = resolveRootVolumeForDir(ctx, targetDir);
                File[] children = targetDir.listFiles();
                List<File> dirs = new ArrayList<>();
                List<File> fileList = new ArrayList<>();
                Set<String> seenDirNames = new HashSet<>();
                Set<String> seenFileKeys = new HashSet<>();
                if (children != null) {
                    for (File child : children) {
                        String nm = child.getName();
                        if (nm == null || nm.equals(".") || nm.equals("..") || nm.startsWith(".")) continue;
                        if (child.isDirectory()) { dirs.add(child); seenDirNames.add(nm.toLowerCase(Locale.ROOT)); }
                        else if (child.isFile() && !nm.toLowerCase(Locale.ROOT).endsWith(".ini")) { fileList.add(child); seenFileKeys.add(child.getAbsolutePath()); seenFileKeys.add(nm.toLowerCase(Locale.ROOT)); }
                    }
                } else if (targetDir.getAbsolutePath().equals(rootVol.getAbsolutePath())) {
                    String[] known = new String[] { "Download", "Documents", "DCIM", "Pictures", "Movies", "Music", "Recordings" };
                    for (String k : known) {
                        File kf = new File(rootVol, k);
                        if (kf.exists() && kf.isDirectory()) { dirs.add(kf); seenDirNames.add(k.toLowerCase(Locale.ROOT)); }
                    }
                }
                Map<String, int[]> mediaSubCounts = new LinkedHashMap<>();
                List<JSObject> mediaExtraFiles = new ArrayList<>();
                queryMediaStoreDirectoryFallback(ctx, targetDir, rootVol, mediaSubCounts, mediaExtraFiles, seenFileKeys);
                for (String subName : mediaSubCounts.keySet()) {
                    if (!seenDirNames.contains(subName.toLowerCase(Locale.ROOT))) {
                        dirs.add(new File(targetDir, subName));
                        seenDirNames.add(subName.toLowerCase(Locale.ROOT));
                    }
                }
                Collections.sort(dirs, (d1, d2) -> d1.getName().compareToIgnoreCase(d2.getName()));
                Collections.sort(fileList, (f1, f2) -> f1.getName().compareToIgnoreCase(f2.getName()));

                JSArray outList = new JSArray();
                StringBuilder html = new StringBuilder("<!doctype html><html><head><meta charset='utf-8'><title>Pivot</title></head><body><ul>");
                for (File d : dirs) {
                    String dUrl = baseUrl + "/dir/?path=" + URLEncoder.encode(d.getAbsolutePath(), "UTF-8");
                    JSObject row = new JSObject();
                    row.put("name", d.getName());
                    row.put("url", dUrl);
                    row.put("isDirectory", true);
                    outList.put(row);
                    html.append("<li><a href='").append(dUrl).append("'>").append(d.getName()).append("/</a></li>");
                }
                for (File f : fileList) {
                    String fUrl = baseUrl + "/dir-file/?path=" + URLEncoder.encode(f.getAbsolutePath(), "UTF-8");
                    JSObject row = new JSObject();
                    row.put("name", f.getName());
                    row.put("url", fUrl);
                    row.put("isDirectory", false);
                    row.put("size", f.length());
                    outList.put(row);
                    html.append("<li><a href='").append(fUrl).append("'>").append(f.getName()).append("</a></li>");
                }
                for (JSObject mf : mediaExtraFiles) {
                    String mName = mf.optString("name", "fichier");
                    String mPath = mf.optString("path", "");
                    String mUri = mf.optString("uri", "");
                    String mId = mf.optString("id", "");
                    long mSize = mf.optLong("size", 0L);
                    if (!mId.isEmpty() && !sharedFileIndex.containsKey(mId)) sharedFileIndex.put(mId, mf);
                    String mUrl = (!mUri.isEmpty() && !mId.isEmpty())
                        ? (baseUrl + "/file/" + URLEncoder.encode(mId, "UTF-8"))
                        : (baseUrl + "/dir-file/?path=" + URLEncoder.encode(mPath, "UTF-8"));
                    JSObject row = new JSObject();
                    row.put("name", mName);
                    row.put("url", mUrl);
                    row.put("isDirectory", false);
                    row.put("size", mSize);
                    outList.put(row);
                    html.append("<li><a href='").append(mUrl).append("'>").append(mName).append("</a></li>");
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

            if (reqPath.equals("/dir-file") || reqPath.equals("/dir-file/")) {
                String fileParam = "";
                if (!queryStr.isEmpty()) {
                    for (String param : queryStr.split("&")) {
                        if (param.startsWith("path=")) { fileParam = URLDecoder.decode(param.substring(5), "UTF-8"); break; }
                    }
                }
                File targetFile = !fileParam.isEmpty() ? new File(fileParam) : null;
                if (targetFile == null || !targetFile.exists() || !targetFile.isFile()) {
                    writeHttpResponse(out, 404, "Not Found", "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                if (method.equals("DELETE")) {
                    boolean deleted = targetFile.delete();
                    if (!deleted) {
                        writeHttpResponse(out, 403, "Forbidden", "text/plain", "Cannot delete file".getBytes(StandardCharsets.UTF_8));
                        client.close();
                        return;
                    }
                    MediaScannerConnection.scanFile(ctx, new String[] { targetFile.getAbsolutePath() }, null, null);
                    notifyShareChanged();
                    JSObject ok = new JSObject();
                    ok.put("deleted", true);
                    writeHttpResponse(out, 200, "OK", "application/json; charset=utf-8", ok.toString().getBytes(StandardCharsets.UTF_8));
                    client.close();
                    return;
                }
                String mime = guessMimeType(targetFile.getName());
                long totalSize = targetFile.length();
                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 200 OK\\r\\n");
                hdr.append("Content-Type: ").append(mime).append("\\r\\n");
                hdr.append("Content-Length: ").append(totalSize).append("\\r\\n");
                hdr.append("Accept-Ranges: bytes\\r\\n");
                hdr.append("Access-Control-Allow-Origin: *\\r\\n");
                hdr.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\\r\\n");
                hdr.append("Server: Pivot-WiFi-Share/1.0\\r\\n");
                hdr.append("Connection: close\\r\\n\\r\\n");
                out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
                if (!method.equals("HEAD")) {
                    try (FileInputStream fis = new FileInputStream(targetFile)) {
                        byte[] chunk = new byte[65536];
                        int n;
                        while ((n = fis.read(chunk)) != -1) out.write(chunk, 0, n);
                    }
                }
                out.flush();
                client.close();
                return;
            }

            if (reqPath.startsWith("/folder/")) {
                refreshSharedFileIndex(ctx);
                String cat = reqPath.substring(8).replaceAll("/+$", "").toLowerCase(Locale.ROOT);
                JSArray outList = new JSArray();
                StringBuilder html = new StringBuilder("<!doctype html><html><head><meta charset='utf-8'><title>Pivot</title></head><body><ul>");
                for (JSObject item : sharedFileIndex.values()) {
                    String kind = item.optString("kind", "");
                    boolean match =
                        (cat.equals("photos") && kind.equals("image")) ||
                        (cat.equals("videos") && kind.equals("video")) ||
                        (cat.equals("audio") && kind.equals("audio")) ||
                        (cat.equals("documents") && (kind.equals("pdf") || kind.equals("word") || kind.equals("document") || kind.equals("archive") || kind.equals("apk")));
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
}
`;

const pivotBootReceiverJava = `package com.pivot.explorateur;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class PivotBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        // Ne pas relancer le service de partage Wi-Fi automatiquement lorsque l'application est fermée.
    }
}
`;

const pivotVideoPlayerActivityJava = `package com.pivot.explorateur;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.File;
import java.util.ArrayList;
import java.util.Locale;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;
import org.videolan.libvlc.util.VLCVideoLayout;

public class PivotVideoPlayerActivity extends Activity {

    private static final float[] PLAYBACK_SPEEDS = new float[] { 0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f };

    private LibVLC libVLC;
    private MediaPlayer mediaPlayer;
    private VLCVideoLayout videoLayout;
    private ParcelFileDescriptor activePfd;

    private View controlsContainer;
    private View topBar;
    private View bottomBar;
    private ProgressBar loadingSpinner;
    private LinearLayout errorBox;
    private TextView errorText;
    private TextView titleView;
    private TextView currentTimeView;
    private TextView totalTimeView;
    private SeekBar seekBar;
    private TextView playPauseBtn;
    private TextView fitBtn;
    private TextView speedBtn;

    private String sourcePath = "";
    private String sourceUri = "";
    private String videoTitle = "Vidéo";
    private String videoMimeType = "video/*";

    private boolean controlsVisible = true;
    private boolean userSeeking = false;
    private boolean fitCover = false;
    private boolean hasEnded = false;
    private boolean pausedByLifecycle = false;
    private boolean usingHwDecoder = true;
    private boolean triedSwFallback = false;
    private long totalDurationMs = 0L;

    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final Runnable hideControlsRunnable = new Runnable() {
        @Override
        public void run() {
            if (mediaPlayer != null && mediaPlayer.isPlaying() && !userSeeking && errorBox.getVisibility() != View.VISIBLE) {
                setControlsVisible(false);
            }
        }
    };

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private String formatTime(long ms) {
        if (ms <= 0L) return "0:00";
        long totalSec = ms / 1000L;
        long h = totalSec / 3600L;
        long m = (totalSec % 3600L) / 60L;
        long s = totalSec % 60L;
        if (h > 0L) {
            return String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s);
        }
        return String.format(Locale.ROOT, "%d:%02d", m, s);
    }

    private GradientDrawable roundedBg(int color, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0) {
            d.setStroke(dp(strokeDp), strokeColor);
        }
        return d;
    }

    private TextView makeIconButton(String label, int sizeDp, int textSizeSp, int bgColor) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, textSizeSp);
        tv.setGravity(Gravity.CENTER);
        tv.setSingleLine(true);
        tv.setBackground(roundedBg(bgColor, sizeDp / 2, 0, 0));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp));
        tv.setLayoutParams(lp);
        return tv;
    }

    private TextView makeChipButton(String label) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setGravity(Gravity.CENTER);
        tv.setSingleLine(true);
        tv.setPadding(dp(11), dp(7), dp(11), dp(7));
        tv.setBackground(roundedBg(Color.argb(65, 255, 255, 255), 8, Color.argb(40, 255, 255, 255), 1));
        return tv;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        Intent intent = getIntent();
        if (intent != null) {
            String p = intent.getStringExtra("path");
            String u = intent.getStringExtra("uri");
            String t = intent.getStringExtra("title");
            String m = intent.getStringExtra("mimeType");
            if (p != null) sourcePath = p;
            if (u != null) sourceUri = u;
            if (t != null && !t.trim().isEmpty()) videoTitle = t.trim();
            if (m != null && !m.trim().isEmpty()) videoMimeType = m.trim();
        }

        buildUi();
        enterImmersiveMode();
        initPlayer();
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        videoLayout = new VLCVideoLayout(this);
        FrameLayout.LayoutParams videoLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        root.addView(videoLayout, videoLp);

        // Tap target overlay for toggling HUD
        View tapOverlay = new View(this);
        tapOverlay.setOnClickListener(v -> {
            if (errorBox.getVisibility() == View.VISIBLE) return;
            setControlsVisible(!controlsVisible);
            if (controlsVisible) scheduleAutoHide();
        });
        root.addView(tapOverlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Loading spinner
        loadingSpinner = new ProgressBar(this);
        FrameLayout.LayoutParams spinLp = new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER);
        root.addView(loadingSpinner, spinLp);

        // Controls HUD container
        FrameLayout hud = new FrameLayout(this);
        controlsContainer = hud;

        // Top Bar
        LinearLayout top = new LinearLayout(this);
        topBar = top;
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(12), dp(14), dp(12), dp(22));
        top.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.argb(225, 2, 6, 23), Color.argb(0, 2, 6, 23) }
        ));

        TextView backBtn = makeIconButton("←", 40, 20, Color.argb(70, 255, 255, 255));
        backBtn.setOnClickListener(v -> finish());
        top.addView(backBtn);

        titleView = new TextView(this);
        titleView.setText(videoTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        titleLp.setMargins(dp(12), 0, dp(10), 0);
        top.addView(titleView, titleLp);

        TextView rotateBtn = makeChipButton("Pivoter");
        LinearLayout.LayoutParams rotLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        rotLp.setMarginEnd(dp(8));
        rotateBtn.setOnClickListener(v -> toggleOrientation());
        top.addView(rotateBtn, rotLp);

        TextView extBtn = makeChipButton("VLC");
        extBtn.setOnClickListener(v -> openInExternalPlayer());
        top.addView(extBtn);

        hud.addView(top, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        ));

        // Bottom Bar
        LinearLayout bottom = new LinearLayout(this);
        bottomBar = bottom;
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setPadding(dp(14), dp(26), dp(14), dp(16));
        bottom.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[] { Color.argb(235, 2, 6, 23), Color.argb(0, 2, 6, 23) }
        ));

        // Timeline Row
        LinearLayout seekRow = new LinearLayout(this);
        seekRow.setOrientation(LinearLayout.HORIZONTAL);
        seekRow.setGravity(Gravity.CENTER_VERTICAL);

        currentTimeView = new TextView(this);
        currentTimeView.setText("0:00");
        currentTimeView.setTextColor(Color.WHITE);
        currentTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        currentTimeView.setGravity(Gravity.END);
        currentTimeView.setMinWidth(dp(46));
        seekRow.addView(currentTimeView);

        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        sbLp.setMargins(dp(8), 0, dp(8), 0);
        seekBar.setLayoutParams(sbLp);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser && totalDurationMs > 0L) {
                    long target = (totalDurationMs * progress) / 1000L;
                    currentTimeView.setText(formatTime(target));
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar bar) {
                userSeeking = true;
                uiHandler.removeCallbacks(hideControlsRunnable);
            }

            @Override
            public void onStopTrackingTouch(SeekBar bar) {
                userSeeking = false;
                if (mediaPlayer != null && totalDurationMs > 0L) {
                    long target = (totalDurationMs * bar.getProgress()) / 1000L;
                    mediaPlayer.setTime(target);
                    hasEnded = false;
                }
                scheduleAutoHide();
            }
        });
        seekRow.addView(seekBar);

        totalTimeView = new TextView(this);
        totalTimeView.setText("--:--");
        totalTimeView.setTextColor(Color.argb(200, 255, 255, 255));
        totalTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        totalTimeView.setMinWidth(dp(46));
        seekRow.addView(totalTimeView);
        bottom.addView(seekRow);

        // Transport Row
        LinearLayout transportRow = new LinearLayout(this);
        transportRow.setOrientation(LinearLayout.HORIZONTAL);
        transportRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams trLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        trLp.setMargins(0, dp(10), 0, dp(12));
        transportRow.setLayoutParams(trLp);

        TextView rewindBtn = makeChipButton("−10 s");
        rewindBtn.setOnClickListener(v -> seekRelative(-10_000L));
        transportRow.addView(rewindBtn);

        playPauseBtn = makeIconButton("❚❚", 52, 20, Color.rgb(2, 132, 199));
        LinearLayout.LayoutParams ppLp = new LinearLayout.LayoutParams(dp(52), dp(52));
        ppLp.setMargins(dp(20), 0, dp(20), 0);
        playPauseBtn.setLayoutParams(ppLp);
        playPauseBtn.setOnClickListener(v -> togglePlayPause());
        transportRow.addView(playPauseBtn);

        TextView forwardBtn = makeChipButton("+10 s");
        forwardBtn.setOnClickListener(v -> seekRelative(10_000L));
        transportRow.addView(forwardBtn);

        bottom.addView(transportRow);

        // Utility Track Row
        LinearLayout utilityRow = new LinearLayout(this);
        utilityRow.setOrientation(LinearLayout.HORIZONTAL);
        utilityRow.setGravity(Gravity.CENTER);

        TextView audioBtn = makeChipButton("Audio");
        LinearLayout.LayoutParams u1 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        u1.setMarginEnd(dp(8));
        audioBtn.setOnClickListener(v -> showAudioTrackDialog());
        utilityRow.addView(audioBtn, u1);

        TextView subBtn = makeChipButton("Sous-titres");
        LinearLayout.LayoutParams u2 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        u2.setMarginEnd(dp(8));
        subBtn.setOnClickListener(v -> showSubtitleTrackDialog());
        utilityRow.addView(subBtn, u2);

        speedBtn = makeChipButton("1×");
        LinearLayout.LayoutParams u3 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        u3.setMarginEnd(dp(8));
        speedBtn.setOnClickListener(v -> showSpeedDialog());
        utilityRow.addView(speedBtn, u3);

        fitBtn = makeChipButton("Ajuster");
        fitBtn.setOnClickListener(v -> toggleScaleMode());
        utilityRow.addView(fitBtn);

        bottom.addView(utilityRow);

        hud.addView(bottom, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        ));

        root.addView(hud, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Error overlay
        errorBox = new LinearLayout(this);
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setBackgroundColor(Color.argb(235, 2, 6, 23));
        errorBox.setPadding(dp(24), dp(24), dp(24), dp(24));
        errorBox.setVisibility(View.GONE);

        errorText = new TextView(this);
        errorText.setTextColor(Color.WHITE);
        errorText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        errorText.setGravity(Gravity.CENTER);
        errorBox.addView(errorText);

        LinearLayout errActions = new LinearLayout(this);
        errActions.setOrientation(LinearLayout.HORIZONTAL);
        errActions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams eaLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        eaLp.setMargins(0, dp(16), 0, 0);
        errActions.setLayoutParams(eaLp);

        Button errExt = new Button(this);
        errExt.setText("Ouvrir en externe (VLC)");
        errExt.setAllCaps(false);
        errExt.setTextColor(Color.WHITE);
        errExt.setBackground(roundedBg(Color.rgb(2, 132, 199), 8, 0, 0));
        errExt.setPadding(dp(14), dp(8), dp(14), dp(8));
        errExt.setOnClickListener(v -> openInExternalPlayer());
        errActions.addView(errExt);

        Button errClose = new Button(this);
        errClose.setText("Fermer");
        errClose.setAllCaps(false);
        errClose.setTextColor(Color.WHITE);
        errClose.setBackground(roundedBg(Color.argb(80, 255, 255, 255), 8, 0, 0));
        LinearLayout.LayoutParams ecLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        ecLp.setMarginStart(dp(10));
        errClose.setLayoutParams(ecLp);
        errClose.setPadding(dp(14), dp(8), dp(14), dp(8));
        errClose.setOnClickListener(v -> finish());
        errActions.addView(errClose);

        errorBox.addView(errActions);
        root.addView(errorBox, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Respect camera cutout / system bar insets on HUD
        if (Build.VERSION.SDK_INT >= 30) {
            hud.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                );
                topBar.setPadding(dp(12) + bars.left, dp(12) + bars.top, dp(12) + bars.right, dp(22));
                bottomBar.setPadding(dp(14) + bars.left, dp(26), dp(14) + bars.right, dp(14) + bars.bottom);
                return insets;
            });
        }

        setContentView(root);
    }

    private void enterImmersiveMode() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController controller = getWindow().getInsetsController();
                if (controller != null) {
                    controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                }
            } else {
                getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                );
            }
        } catch (Exception ignored) {
        }
    }

    private void initPlayer() {
        try {
            ArrayList<String> options = new ArrayList<>();
            options.add("--file-caching=1500");
            options.add("--network-caching=1500");
            options.add("--avcodec-fast");
            options.add("--no-drop-late-frames");
            options.add("--no-skip-frames");

            libVLC = new LibVLC(this, options);
            mediaPlayer = new MediaPlayer(libVLC);
            mediaPlayer.attachViews(videoLayout, null, true, false);
            mediaPlayer.setVideoScale(MediaPlayer.ScaleType.SURFACE_BEST_FIT);

            mediaPlayer.setEventListener(event -> uiHandler.post(() -> handlePlayerEvent(event)));

            Media media = createMediaFromSource();
            if (media == null) {
                showError("Impossible d’accéder au fichier vidéo sur l’appareil.");
                return;
            }
            usingHwDecoder = true;
            triedSwFallback = false;
            media.setHWDecoderEnabled(true, false);
            mediaPlayer.setMedia(media);
            media.release();

            loadingSpinner.setVisibility(View.VISIBLE);
            mediaPlayer.play();
            scheduleAutoHide();
        } catch (Throwable ex) {
            showError("Impossible d’initialiser le lecteur vidéo : " + (ex.getMessage() != null ? ex.getMessage() : "erreur interne"));
        }
    }

    private boolean retryWithSoftwareDecoder() {
        if (mediaPlayer == null || libVLC == null || triedSwFallback) {
            return false;
        }
        triedSwFallback = true;
        usingHwDecoder = false;
        try {
            mediaPlayer.stop();
            try {
                if (activePfd != null) {
                    activePfd.close();
                    activePfd = null;
                }
            } catch (Exception ignored) {
            }
            Media swMedia = createMediaFromSource();
            if (swMedia == null) {
                return false;
            }
            swMedia.setHWDecoderEnabled(false, false);
            swMedia.addOption(":codec=avcodec,all");
            mediaPlayer.setMedia(swMedia);
            swMedia.release();
            loadingSpinner.setVisibility(View.VISIBLE);
            errorBox.setVisibility(View.GONE);
            mediaPlayer.play();
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private Media createMediaFromSource() {
        // 1) Direct local filesystem path (fastest for 7+ GB MKVs when storage access is granted)
        if (sourcePath != null && !sourcePath.isEmpty()) {
            File file = new File(sourcePath);
            if (file.exists() && file.isFile() && file.canRead()) {
                return new Media(libVLC, sourcePath);
            }
        }

        // 2) content:// URI via ParcelFileDescriptor (zero-copy for Scoped Storage / SAF)
        if (sourceUri != null && !sourceUri.isEmpty()) {
            Uri parsed = Uri.parse(sourceUri);
            if ("content".equalsIgnoreCase(parsed.getScheme())) {
                try {
                    activePfd = getContentResolver().openFileDescriptor(parsed, "r");
                    if (activePfd != null) {
                        return new Media(libVLC, activePfd.getFileDescriptor());
                    }
                } catch (Exception ignored) {
                }
            }
            return new Media(libVLC, parsed);
        }

        return null;
    }

    private void handlePlayerEvent(MediaPlayer.Event event) {
        if (mediaPlayer == null || event == null) return;
        switch (event.type) {
            case MediaPlayer.Event.Opening:
                loadingSpinner.setVisibility(View.VISIBLE);
                break;
            case MediaPlayer.Event.Buffering:
                float b = event.getBuffering();
                loadingSpinner.setVisibility(b < 99.0f ? View.VISIBLE : View.GONE);
                break;
            case MediaPlayer.Event.Playing:
                loadingSpinner.setVisibility(View.GONE);
                errorBox.setVisibility(View.GONE);
                hasEnded = false;
                playPauseBtn.setText("❚❚");
                long len = mediaPlayer.getLength();
                if (len > 0L) {
                    totalDurationMs = len;
                    totalTimeView.setText(formatTime(len));
                }
                scheduleAutoHide();
                break;
            case MediaPlayer.Event.Paused:
                playPauseBtn.setText("▶");
                setControlsVisible(true);
                uiHandler.removeCallbacks(hideControlsRunnable);
                break;
            case MediaPlayer.Event.LengthChanged:
                if (event.getLengthChanged() > 0L) {
                    totalDurationMs = event.getLengthChanged();
                    totalTimeView.setText(formatTime(totalDurationMs));
                }
                break;
            case MediaPlayer.Event.TimeChanged:
                if (!userSeeking) {
                    long t = event.getTimeChanged();
                    currentTimeView.setText(formatTime(t));
                    if (totalDurationMs > 0L) {
                        int p = (int) Math.max(0L, Math.min(1000L, (t * 1000L) / totalDurationMs));
                        seekBar.setProgress(p);
                    }
                }
                break;
            case MediaPlayer.Event.EndReached:
                hasEnded = true;
                loadingSpinner.setVisibility(View.GONE);
                playPauseBtn.setText("▶");
                setControlsVisible(true);
                uiHandler.removeCallbacks(hideControlsRunnable);
                break;
            case MediaPlayer.Event.EncounteredError:
                if (usingHwDecoder && retryWithSoftwareDecoder()) {
                    Toast.makeText(this, "Bascule en décodage logiciel…", Toast.LENGTH_SHORT).show();
                    break;
                }
                loadingSpinner.setVisibility(View.GONE);
                showError("Le lecteur intégré n’a pas pu décoder ce flux. Vous pouvez l’ouvrir en externe avec VLC.");
                break;
            default:
                break;
        }
    }

    private void showError(String message) {
        loadingSpinner.setVisibility(View.GONE);
        errorText.setText(message);
        errorBox.setVisibility(View.VISIBLE);
        setControlsVisible(false);
        uiHandler.removeCallbacks(hideControlsRunnable);
    }

    private void setControlsVisible(boolean visible) {
        controlsVisible = visible;
        controlsContainer.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
    }

    private void scheduleAutoHide() {
        uiHandler.removeCallbacks(hideControlsRunnable);
        uiHandler.postDelayed(hideControlsRunnable, 3500L);
    }

    private void togglePlayPause() {
        if (mediaPlayer == null) return;
        if (hasEnded) {
            hasEnded = false;
            mediaPlayer.stop();
            mediaPlayer.play();
            playPauseBtn.setText("❚❚");
        } else if (mediaPlayer.isPlaying()) {
            mediaPlayer.pause();
            playPauseBtn.setText("▶");
        } else {
            mediaPlayer.play();
            playPauseBtn.setText("❚❚");
        }
        scheduleAutoHide();
    }

    private void seekRelative(long deltaMs) {
        if (mediaPlayer == null) return;
        long target = Math.max(0L, mediaPlayer.getTime() + deltaMs);
        if (totalDurationMs > 0L) {
            target = Math.min(totalDurationMs - 500L, target);
        }
        mediaPlayer.setTime(Math.max(0L, target));
        currentTimeView.setText(formatTime(Math.max(0L, target)));
        if (totalDurationMs > 0L) {
            seekBar.setProgress((int) Math.max(0L, Math.min(1000L, (target * 1000L) / totalDurationMs)));
        }
        scheduleAutoHide();
    }

    private void toggleScaleMode() {
        if (mediaPlayer == null) return;
        fitCover = !fitCover;
        mediaPlayer.setVideoScale(
            fitCover ? MediaPlayer.ScaleType.SURFACE_FIT_SCREEN : MediaPlayer.ScaleType.SURFACE_BEST_FIT
        );
        fitBtn.setText(fitCover ? "Remplir" : "Ajuster");
        scheduleAutoHide();
    }

    private void toggleOrientation() {
        int current = getResources().getConfiguration().orientation;
        if (current == Configuration.ORIENTATION_LANDSCAPE) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }
        scheduleAutoHide();
    }

    private void showAudioTrackDialog() {
        if (mediaPlayer == null) return;
        MediaPlayer.TrackDescription[] tracks = mediaPlayer.getAudioTracks();
        if (tracks == null || tracks.length == 0) {
            Toast.makeText(this, "Aucune piste audio détectée.", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] labels = new String[tracks.length];
        int currentId = mediaPlayer.getAudioTrack();
        int checked = 0;
        for (int i = 0; i < tracks.length; i++) {
            labels[i] = tracks[i].name != null && !tracks[i].name.isEmpty()
                ? tracks[i].name
                : ("Piste audio " + (i + 1));
            if (tracks[i].id == currentId) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Piste audio")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                mediaPlayer.setAudioTrack(tracks[which].id);
                dialog.dismiss();
                scheduleAutoHide();
            })
            .setNegativeButton("Fermer", null)
            .show();
    }

    private void showSubtitleTrackDialog() {
        if (mediaPlayer == null) return;
        MediaPlayer.TrackDescription[] tracks = mediaPlayer.getSpuTracks();
        if (tracks == null || tracks.length == 0) {
            Toast.makeText(this, "Aucun sous-titre intégré détecté.", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] labels = new String[tracks.length];
        int currentId = mediaPlayer.getSpuTrack();
        int checked = 0;
        for (int i = 0; i < tracks.length; i++) {
            labels[i] = tracks[i].id == -1
                ? "Désactivés"
                : (tracks[i].name != null && !tracks[i].name.isEmpty() ? tracks[i].name : ("Sous-titre " + (i + 1)));
            if (tracks[i].id == currentId) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Sous-titres")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                mediaPlayer.setSpuTrack(tracks[which].id);
                dialog.dismiss();
                scheduleAutoHide();
            })
            .setNegativeButton("Fermer", null)
            .show();
    }

    private void showSpeedDialog() {
        if (mediaPlayer == null) return;
        String[] labels = new String[PLAYBACK_SPEEDS.length];
        float cur = mediaPlayer.getRate();
        int checked = 2;
        for (int i = 0; i < PLAYBACK_SPEEDS.length; i++) {
            labels[i] = PLAYBACK_SPEEDS[i] + "×";
            if (Math.abs(PLAYBACK_SPEEDS[i] - cur) < 0.05f) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Vitesse de lecture")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                float next = PLAYBACK_SPEEDS[which];
                mediaPlayer.setRate(next);
                speedBtn.setText(next + "×");
                dialog.dismiss();
                scheduleAutoHide();
            })
            .setNegativeButton("Fermer", null)
            .show();
    }

    private void openInExternalPlayer() {
        try {
            Uri targetUri = null;
            if (sourcePath != null && !sourcePath.isEmpty()) {
                File f = new File(sourcePath);
                if (f.exists() && f.isFile()) {
                    targetUri = FileProvider.getUriForFile(
                        this,
                        getPackageName() + ".fileprovider",
                        f
                    );
                }
            }
            if (targetUri == null && sourceUri != null && !sourceUri.isEmpty()) {
                targetUri = Uri.parse(sourceUri);
            }
            if (targetUri == null) {
                Toast.makeText(this, "Fichier introuvable.", Toast.LENGTH_SHORT).show();
                return;
            }
            Intent ext = new Intent(Intent.ACTION_VIEW);
            ext.setDataAndType(targetUri, videoMimeType != null && !videoMimeType.isEmpty() ? videoMimeType : "video/*");
            ext.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(ext, "Ouvrir la vidéo (VLC / Lecteur externe)"));
        } catch (Exception ex) {
            Toast.makeText(this, "Aucun lecteur externe compatible trouvé.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (mediaPlayer != null && mediaPlayer.isPlaying()) {
            pausedByLifecycle = true;
            mediaPlayer.pause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        enterImmersiveMode();
        if (pausedByLifecycle && mediaPlayer != null) {
            pausedByLifecycle = false;
            mediaPlayer.play();
        }
    }

    @Override
    protected void onDestroy() {
        uiHandler.removeCallbacks(hideControlsRunnable);
        try {
            if (mediaPlayer != null) {
                mediaPlayer.stop();
                mediaPlayer.detachViews();
                mediaPlayer.release();
                mediaPlayer = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (libVLC != null) {
                libVLC.release();
                libVLC = null;
            }
        } catch (Exception ignored) {
        }
        try {
            if (activePfd != null) {
                activePfd.close();
                activePfd = null;
            }
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }
}
`;

if (!fs.existsSync(mainActivityPath)) {
  throw new Error(`MainActivity.java not found at ${mainActivityPath}`);
}
fs.mkdirSync(javaPkgDir, { recursive: true });
fs.writeFileSync(path.join(javaPkgDir, 'PivotWifiShareService.java'), pivotWifiShareServiceJava, 'utf8');
fs.writeFileSync(path.join(javaPkgDir, 'PivotTransferService.java'), pivotTransferServiceJava, 'utf8');
fs.writeFileSync(path.join(javaPkgDir, 'PivotBootReceiver.java'), pivotBootReceiverJava, 'utf8');
fs.writeFileSync(path.join(javaPkgDir, 'PivotVideoPlayerActivity.java'), pivotVideoPlayerActivityJava, 'utf8');
fs.writeFileSync(syncPluginPath, pivotDeviceSyncPluginJava, 'utf8');
const clipboardXmlDir = path.resolve('android/app/src/main/res/xml');
fs.mkdirSync(clipboardXmlDir, { recursive: true });
fs.writeFileSync(
  path.join(clipboardXmlDir, 'pivot_file_paths.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n    <cache-path name="clipboard_images" path="clipboard/" />\n    <cache-path name="open_files" path="open/" />\n    <external-path name="external_files" path="." />\n</paths>\n',
  'utf8'
);

let mainActivity = fs.readFileSync(mainActivityPath, 'utf8');
if (!mainActivity.includes('PivotDeviceSyncPlugin.class')) {
  if (!mainActivity.includes('super.onCreate(savedInstanceState);')) {
    throw new Error('Could not locate super.onCreate(savedInstanceState) in MainActivity.java to register PivotDeviceSyncPlugin.');
  }
  mainActivity = mainActivity.replace(
    'super.onCreate(savedInstanceState);',
    'registerPlugin(PivotDeviceSyncPlugin.class);\n        super.onCreate(savedInstanceState);'
  );
  fs.writeFileSync(mainActivityPath, mainActivity, 'utf8');
}
console.log('Installed and verified PivotDeviceSyncPlugin in Android project.');

const androidResDir = path.resolve('android/app/src/main/res');
const customIconsDir = path.resolve('scripts/android-icons');
if (fs.existsSync(androidResDir)) {
  const densities = [
    { dir: 'mipmap-mdpi', size: 48, fgSize: 108 },
    { dir: 'mipmap-hdpi', size: 72, fgSize: 162 },
    { dir: 'mipmap-xhdpi', size: 96, fgSize: 216 },
    { dir: 'mipmap-xxhdpi', size: 144, fgSize: 324 },
    { dir: 'mipmap-xxxhdpi', size: 192, fgSize: 432 },
  ];

  // Remove Capacitor's default X vector drawables so they can never override our launcher icon
  for (const staleRel of [
    'drawable/ic_launcher_background.xml',
    'drawable-v24/ic_launcher_foreground.xml',
  ]) {
    const stalePath = path.join(androidResDir, staleRel);
    if (fs.existsSync(stalePath)) {
      fs.rmSync(stalePath, { force: true });
    }
  }

  let copiedCount = 0;
  for (const { dir } of densities) {
    const srcDir = path.join(customIconsDir, dir);
    const dstDir = path.join(androidResDir, dir);
    fs.mkdirSync(dstDir, { recursive: true });
    for (const fileName of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const srcFile = path.join(srcDir, fileName);
      if (fs.existsSync(srcFile)) {
        fs.copyFileSync(srcFile, path.join(dstDir, fileName));
        copiedCount += 1;
      }
    }
  }

  if (copiedCount < densities.length * 3) {
    const publicIcon = path.resolve('public/pivot-icon.png');
    const rawIcon = path.resolve('public/assets/aistudio/image_da76c609_0498e661.jpg');
    const sourceIcon = fs.existsSync(publicIcon) ? publicIcon : rawIcon;
    if (!fs.existsSync(sourceIcon)) {
      throw new Error('No Pivot launcher icon source found in scripts/android-icons or public/.');
    }
    for (const { dir, size, fgSize } of densities) {
      const dstDir = path.join(androidResDir, dir);
      fs.mkdirSync(dstDir, { recursive: true });
      execSync(`convert "${sourceIcon}" -resize ${size}x${size} "${path.join(dstDir, 'ic_launcher.png')}"`);
      execSync(`convert "${sourceIcon}" -resize ${size}x${size} "${path.join(dstDir, 'ic_launcher_round.png')}"`);
      execSync(`convert "${sourceIcon}" -resize ${fgSize}x${fgSize} "${path.join(dstDir, 'ic_launcher_foreground.png')}"`);
    }
  }

  const anydpiDir = path.join(androidResDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');

  const valuesDir = path.join(androidResDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#6E8BAE</color>\n</resources>\n`,
    'utf8'
  );
  console.log('Installed Pivot custom launcher icons for Android home screen.');
}

export {};
