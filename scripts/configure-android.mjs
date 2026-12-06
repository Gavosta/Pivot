import fs from 'node:fs';
import path from 'node:path';

const runNumber = Number.parseInt(process.argv[2] || '1', 10) || 1;
const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const buildGradlePath = path.resolve('android/app/build.gradle');

const permissions = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.REQUEST_INSTALL_PACKAGES',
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
  console.log('Configured AndroidManifest.xml with file manager permissions.');
}

if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${runNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "1.0.${runNumber}"`);
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`Configured build.gradle versionCode=${runNumber}, versionName=1.0.${runNumber}`);
}
