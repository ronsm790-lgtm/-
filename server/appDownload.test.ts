import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  APP_APK_CONTENT_TYPE,
  APP_APK_DOWNLOAD_FILENAME,
  getAppApkMetadata,
  resolveAppApkPath,
} from './appDownload.ts';
import { APP_DOWNLOAD_FILENAME, APP_DOWNLOAD_URL } from '../src/lib/appDownload.ts';

test('resolveAppApkPath locates the real signed APK in workspace and validates non-empty ZIP/APK header', () => {
  const apkPath = resolveAppApkPath(process.cwd());
  assert.ok(apkPath, 'Expected workspace APK to exist');
  const buf = fs.readFileSync(apkPath);
  assert.ok(buf.length > 50_000, `Expected real APK size > 50KB, got ${buf.length}`);
  assert.equal(buf[0], 0x50); // 'P'
  assert.equal(buf[1], 0x4b); // 'K'

  const meta = getAppApkMetadata(process.cwd());
  assert.equal(meta.available, true);
  assert.equal(meta.filename, APP_APK_DOWNLOAD_FILENAME);
  assert.equal(meta.sizeBytes, buf.length);
  assert.equal(APP_APK_CONTENT_TYPE, 'application/vnd.android.package-archive');
});

test('resolveAppApkPath returns null when directory has no APK and ignores empty 0B files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-empty-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'APK_DOWNLOAD'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'APK_DOWNLOAD', 'app-debug.apk'), Buffer.alloc(0));
    assert.equal(resolveAppApkPath(tmpDir), null);
    assert.deepEqual(getAppApkMetadata(tmpDir), {
      available: false,
      filename: APP_APK_DOWNLOAD_FILENAME,
      sizeBytes: 0,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client appDownload constants match server APK download endpoint', () => {
  assert.equal(APP_DOWNLOAD_URL, '/api/public/download-app');
  assert.equal(APP_DOWNLOAD_FILENAME, APP_APK_DOWNLOAD_FILENAME);
});
