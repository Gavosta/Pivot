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

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle versionCode=${runNumber}, versionName=1.0.${runNumber}`);
}

if (fs.existsSync(proguardRulesPath)) {
  let rules = fs.readFileSync(proguardRulesPath, 'utf8');
  if (!rules.includes('ActivityCallback')) {
    rules += `\n# Keep Pivot native Capacitor plugin and callbacks\n-keep class com.pivot.explorateur.** { *; }\n-keepclassmembers class * extends com.getcapacitor.Plugin {\n    @com.getcapacitor.PluginMethod <methods>;\n    @com.getcapacitor.annotation.PermissionCallback <methods>;\n    @com.getcapacitor.annotation.ActivityCallback <methods>;\n}\n`;
    fs.writeFileSync(proguardRulesPath, rules, 'utf8');
    console.log('Configured proguard-rules.pro for PivotDeviceSyncPlugin.');
  }
}

const pivotDeviceSyncPluginJava = `package com.pivot.explorateur;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.content.UriPermission;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.ContentObserver;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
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
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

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
            };
            ContentResolver resolver = getContext().getContentResolver();
            resolver.registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            resolver.registerContentObserver(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            resolver.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            resolver.registerContentObserver(MediaStore.Files.getContentUri("external"), true, mediaObserver);
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        scheduleDeviceChangeNotification();
    }

    @Override
    protected void handleOnDestroy() {
        mainHandler.removeCallbacks(notifyChangeRunnable);
        if (mediaObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(mediaObserver);
            } catch (Exception ignored) {
            }
            mediaObserver = null;
        }
        super.handleOnDestroy();
    }

    private void scheduleDeviceChangeNotification() {
        mainHandler.removeCallbacks(notifyChangeRunnable);
        mainHandler.postDelayed(notifyChangeRunnable, 700);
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
        getStorageStatus(call);
    }

    @PluginMethod
    public void pickDeviceFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_GRANT_URI_PERMISSION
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
            int limit = 3000;

            queryMediaStore(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenKeys, limit);
            queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenKeys, limit);
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenKeys, limit);
            if (Build.VERSION.SDK_INT >= 29) {
                queryMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenKeys, limit);
            }
            queryMediaStore(MediaStore.Files.getContentUri("external"), null, files, seenKeys, limit);

            try {
                ContentResolver resolver = getContext().getContentResolver();
                List<UriPermission> persisted = resolver.getPersistedUriPermissions();
                for (UriPermission perm : persisted) {
                    if (files.length() >= limit) break;
                    if (!perm.isReadPermission()) continue;
                    Uri treeUri = perm.getUri();
                    String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                    String folderName = extractFolderNameFromTreeId(rootDocId);
                    walkSafTree(resolver, treeUri, rootDocId, folderName, files, seenKeys, 0, limit);
                }
            } catch (Exception ignored) {
            }

            File root = Environment.getExternalStorageDirectory();
            if (root != null && root.exists()) {
                String[] dirs = new String[] { "Documents", "Download", "DCIM", "Pictures", "Movies", "Music" };
                for (String sub : dirs) {
                    walkDirectory(new File(root, sub), files, seenKeys, 1, limit);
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
