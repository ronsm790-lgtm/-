import fs from 'node:fs';
import path from 'node:path';

export const APP_APK_DOWNLOAD_FILENAME = 'almuntadhar-school-app.apk';
export const APP_APK_CONTENT_TYPE = 'application/vnd.android.package-archive';

export function resolveAppApkPath(baseDir: string = process.cwd()): string | null {
  const candidates = [
    path.resolve(baseDir, 'APK_DOWNLOAD', 'app-debug.apk'),
    path.resolve(baseDir, '.build-outputs', 'app-debug.apk'),
    path.resolve(baseDir, 'public', 'downloads', APP_APK_DOWNLOAD_FILENAME),
    path.resolve(baseDir, 'dist', 'downloads', APP_APK_DOWNLOAD_FILENAME),
  ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
        return candidate;
      }
    } catch {
      // try next candidate
    }
  }

  return null;
}

export function getAppApkMetadata(baseDir: string = process.cwd()): {
  available: boolean;
  filename: string;
  sizeBytes: number;
} {
  const apkPath = resolveAppApkPath(baseDir);
  if (!apkPath) {
    return {
      available: false,
      filename: APP_APK_DOWNLOAD_FILENAME,
      sizeBytes: 0,
    };
  }
  const stat = fs.statSync(apkPath);
  return {
    available: true,
    filename: APP_APK_DOWNLOAD_FILENAME,
    sizeBytes: stat.size,
  };
}
