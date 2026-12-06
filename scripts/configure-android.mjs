import fs from 'node:fs';
import path from 'node:path';

const runNumber = Number.parseInt(process.argv[2] || '1', 10) || 1;
const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const buildGradlePath = path.resolve('android/app/build.gradle');
const javaPkgDir = path.resolve('android/app/src/main/java/com/pivot/explorateur');
const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
const syncPluginPath = path.join(javaPkgDir, 'PivotDeviceSyncPlugin.java');

const permissions = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.QUERY_ALL_PACKAGES',
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
];

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  // Enable requestLegacyExternalStorage for Android 10 compatibility
  if (!manifest.includes('android:requestLegacyExternalStorage')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:requestLegacyExternalStorage="true"'
    );
  }

  for (const perm of permissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '<application',
        `    <uses-permission android:name="${perm}" />\n\n    <application`
      );
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Configured AndroidManifest.xml with file manager & package query permissions.');
}

if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "1.0.${runNumber}"`);
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle versionCode=${runNumber}, versionName=1.0.${runNumber}`);
}

const pivotDeviceSyncPluginJava = `package com.pivot.explorateur;

import android.Manifest;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashSet;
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        JSObject ret = new JSObject();
        boolean allFiles = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
        long totalBytes = 0L;
        long freeBytes = 0L;
        try {
            StatFs stat = new StatFs(Environment.getExternalStorageDirectory().getPath());
            totalBytes = stat.getTotalBytes();
            freeBytes = stat.getAvailableBytes();
        } catch (Exception ignored) {
        }
        ret.put("granted", hasMediaOrStorageAccess());
        ret.put("allFilesAccess", allFiles);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("totalBytes", totalBytes);
        ret.put("freeBytes", freeBytes);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStorageAccess(PluginCall call) {
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", false));
        if (openAllFiles && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(intent);
            } catch (Exception ex) {
                Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                getActivity().startActivity(fallback);
            }
        }

        if (hasMediaOrStorageAccess()) {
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            if (getPermissionState("media") == PermissionState.DENIED && getPermissionState("storage") == PermissionState.DENIED) {
                // Still return current status cleanly
            }
        }
        getStorageStatus(call);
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
        Set<String> seenPaths,
        int limit
    ) {
        ContentResolver resolver = getContext().getContentResolver();
        String[] projection = new String[] {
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
            int sizeCol = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int mimeCol = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int modCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);

            while (cursor.moveToNext() && out.length() < limit) {
                String path = dataCol >= 0 ? cursor.getString(dataCol) : null;
                String name = nameCol >= 0 ? cursor.getString(nameCol) : null;
                if ((name == null || name.isEmpty()) && path != null) {
                    name = new File(path).getName();
                }
                if (name == null || name.isEmpty()) continue;

                String mime = mimeCol >= 0 ? cursor.getString(mimeCol) : "";
                String kind = forcedKind != null ? forcedKind : detectKind(name, mime);
                if (kind == null) continue;

                String dedupKey = path != null ? path : (collection.toString() + "/" + (idCol >= 0 ? cursor.getLong(idCol) : name));
                if (seenPaths.contains(dedupKey)) continue;
                seenPaths.add(dedupKey);

                long id = idCol >= 0 ? cursor.getLong(idCol) : 0L;
                long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                long modSec = modCol >= 0 ? cursor.getLong(modCol) : 0L;
                Uri itemUri = id > 0 ? ContentUris.withAppendedId(collection, id) : null;

                String parentFolder = "Stockage mobile";
                if (path != null) {
                    File parent = new File(path).getParentFile();
                    if (parent != null && parent.getName() != null && !parent.getName().isEmpty()) {
                        parentFolder = parent.getName();
                    }
                }

                JSObject obj = new JSObject();
                obj.put("id", "device-" + dedupKey.hashCode() + "-" + name);
                obj.put("name", name);
                obj.put("path", path != null ? path : "");
                obj.put("uri", itemUri != null ? itemUri.toString() : "");
                obj.put("kind", kind);
                obj.put("size", size);
                obj.put("mimeType", mime != null ? mime : "application/octet-stream");
                obj.put("modifiedAt", modSec > 0 ? modSec * 1000L : System.currentTimeMillis());
                obj.put("parentFolder", parentFolder);
                out.put(obj);
            }
        } catch (Exception ignored) {
            // Skip inaccessible MediaStore collection
        }
    }

    private void walkDirectory(File dir, JSArray out, Set<String> seenPaths, int depth, int limit) {
        if (dir == null || !dir.exists() || !dir.isDirectory() || depth > 5 || out.length() >= limit) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (out.length() >= limit) break;
            String fname = child.getName();
            if (fname.startsWith(".")) continue;
            if (child.isDirectory()) {
                if (fname.equals("Android") && depth == 1) continue;
                walkDirectory(child, out, seenPaths, depth + 1, limit);
            } else if (child.isFile()) {
                String path = child.getAbsolutePath();
                if (seenPaths.contains(path)) continue;
                String kind = detectKind(fname, "");
                if (kind == null) continue;
                seenPaths.add(path);

                JSObject obj = new JSObject();
                obj.put("id", "device-" + path.hashCode() + "-" + fname);
                obj.put("name", fname);
                obj.put("path", path);
                obj.put("uri", Uri.fromFile(child).toString());
                obj.put("kind", kind);
                obj.put("size", child.length());
                obj.put("mimeType", "application/octet-stream");
                obj.put("modifiedAt", child.lastModified());
                obj.put("parentFolder", dir.getName());
                out.put(obj);
            }
        }
    }

    @PluginMethod
    public void scanDeviceFiles(PluginCall call) {
        new Thread(() -> {
            JSArray files = new JSArray();
            Set<String> seenPaths = new HashSet<>();
            int limit = 2500;

            queryMediaStore(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image", files, seenPaths, limit);
            queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video", files, seenPaths, limit);
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, "audio", files, seenPaths, limit);
            if (Build.VERSION.SDK_INT >= 29) {
                queryMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, null, files, seenPaths, limit);
            }
            queryMediaStore(MediaStore.Files.getContentUri("external"), null, files, seenPaths, limit);

            File root = Environment.getExternalStorageDirectory();
            if (root != null && root.exists()) {
                String[] dirs = new String[] { "Documents", "Download", "DCIM", "Pictures", "Movies", "Music" };
                for (String sub : dirs) {
                    walkDirectory(new File(root, sub), files, seenPaths, 1, limit);
                }
            }

            JSObject res = new JSObject();
            res.put("files", files);
            res.put("total", files.length());
            res.put("allFilesAccess", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager());
            call.resolve(res);
        }).start();
    }

    @PluginMethod
    public void listInstalledApps(PluginCall call) {
        new Thread(() -> {
            JSArray apps = new JSArray();
            PackageManager pm = getContext().getPackageManager();
            try {
                for (ApplicationInfo info : pm.getInstalledApplications(PackageManager.GET_META_DATA)) {
                    boolean isSystem = (info.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    Intent launchIntent = pm.getLaunchIntentForPackage(info.packageName);
                    if (isSystem && launchIntent == null) continue;

                    String label = String.valueOf(pm.getApplicationLabel(info));
                    String versionName = "";
                    long versionCode = 0;
                    long lastUpdate = 0;
                    try {
                        PackageInfo pi = pm.getPackageInfo(info.packageName, 0);
                        versionName = pi.versionName != null ? pi.versionName : "";
                        versionCode = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                        lastUpdate = pi.lastUpdateTime;
                    } catch (Exception ignored) {
                    }

                    long apkSize = 0;
                    if (info.sourceDir != null) {
                        File apkFile = new File(info.sourceDir);
                        if (apkFile.exists()) apkSize = apkFile.length();
                    }

                    JSObject appObj = new JSObject();
                    appObj.put("packageName", info.packageName);
                    appObj.put("name", label);
                    appObj.put("versionName", versionName);
                    appObj.put("versionCode", versionCode);
                    appObj.put("size", apkSize);
                    appObj.put("isSystem", isSystem);
                    appObj.put("lastUpdateTime", lastUpdate);
                    appObj.put("canLaunch", launchIntent != null);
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
                if (path != null && !path.isEmpty()) {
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
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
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
            } catch (Exception ex) {
                call.reject("Erreur écriture sur le mobile : " + ex.getMessage());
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
                    int count = getContext().getContentResolver().delete(parsedUri, null, null);
                    deleted = count > 0;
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
