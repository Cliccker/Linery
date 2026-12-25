#!/usr/bin/env node
/**
 * Sync GitHub Release assets to Aliyun OSS and rewrite updater manifests
 * (`latest.json` and `portable-latest.json`) to point to the OSS base URL.
 *
 * Usage:
 *   node scripts/sync-release-to-oss.mjs [--dry-run]
 *
 * Required environment variables (unless --dry-run):
 *   OSS_ACCESS_KEY_ID      Aliyun RAM AccessKey ID
 *   OSS_ACCESS_KEY_SECRET  Aliyun RAM AccessKey Secret
 *   OSS_BUCKET             Aliyun OSS bucket name
 *   OSS_ENDPOINT           Aliyun OSS endpoint (e.g. oss-cn-beijing.aliyuncs.com)
 *
 * Optional environment variables:
 *   OSS_BASE_URL           Public HTTPS base URL (default: https://linery.oss-cn-beijing.aliyuncs.com)
 *   OSS_PREFIX             Optional path prefix inside bucket (default: "")
 *   RELEASE_TAG            Release tag (e.g. v0.4.4)
 *   GITHUB_REPOSITORY      GitHub repo (default: Cliccker/Linery)
 *   ASSETS_DIR             Local directory containing downloaded release assets (default: release-assets)
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DRY_RUN = process.argv.includes('--dry-run');
const MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
const MANIFEST_FILES = new Set(['latest.json', 'portable-latest.json']);

function normalizeBaseUrl(raw) {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('OSS_BASE_URL is empty');
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function normalizeEndpoint(raw) {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('OSS_ENDPOINT is required');
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function normalizePrefix(raw) {
  return (raw || '').trim().replace(/^\/+|\/+$/g, '');
}

function joinObjectKey(...parts) {
  return parts
    .map((p) => (p || '').trim().replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

/**
 * Rewrite a GitHub Release download URL to the corresponding OSS URL.
 * Example:
 *   https://github.com/Cliccker/Linery/releases/download/v0.4.4/Linery_0.4.4_x64-setup.exe
 * -> https://linery.oss-cn-beijing.aliyuncs.com/releases/v0.4.4/Linery_0.4.4_x64-setup.exe
 */
export function rewriteDownloadUrl(originalUrl, { repo, tag, ossBaseUrl, ossPrefix }) {
  if (typeof originalUrl !== 'string' || !originalUrl.trim()) {
    return originalUrl;
  }
  const ghPrefix = `https://github.com/${repo}/releases/download/${tag}/`;
  const ossReleaseBase = `${ossBaseUrl}/${joinObjectKey(ossPrefix, 'releases', tag)}/`;

  if (originalUrl.startsWith(ghPrefix)) {
    return ossReleaseBase + originalUrl.slice(ghPrefix.length);
  }

  // Fallback: match any github.com/<owner>/<repo>/releases/download/<tag>/<file>
  const match = originalUrl.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/(.+)$/i);
  if (match) {
    return ossReleaseBase + match[1];
  }

  return originalUrl;
}

function parseJsonText(rawText) {
  return JSON.parse(rawText.replace(/^\uFEFF/, ''));
}

export function rewriteLatestJson(rawText, ctx) {
  const data = parseJsonText(rawText);
  if (data && typeof data === 'object' && data.platforms && typeof data.platforms === 'object') {
    for (const entry of Object.values(data.platforms)) {
      if (entry && typeof entry === 'object' && typeof entry.url === 'string') {
        entry.url = rewriteDownloadUrl(entry.url, ctx);
      }
    }
  }
  return JSON.stringify(data, null, 2) + '\n';
}

/**
 * Merge a previously synced versioned `latest.json` from OSS with an incoming
 * `latest.json` for the same release version so partial-platform or single-platform
 * re-run syncs never drop already-published platforms. Incoming entries win on key collision.
 */
export function mergeLatestJsonManifests(existingRaw, incomingRaw) {
  const incoming = parseJsonText(incomingRaw);
  if (!existingRaw || !incoming || typeof incoming !== 'object') {
    return JSON.stringify(incoming, null, 2) + '\n';
  }
  let existing;
  try {
    existing = parseJsonText(existingRaw);
  } catch {
    return JSON.stringify(incoming, null, 2) + '\n';
  }
  if (
    existing &&
    typeof existing === 'object' &&
    existing.version &&
    existing.version === incoming.version &&
    existing.platforms &&
    typeof existing.platforms === 'object'
  ) {
    const incomingPlatforms =
      incoming.platforms && typeof incoming.platforms === 'object' ? incoming.platforms : {};
    incoming.platforms = {
      ...existing.platforms,
      ...incomingPlatforms,
    };
  }
  return JSON.stringify(incoming, null, 2) + '\n';
}

export function rewritePortableManifest(rawText, ctx) {
  const data = parseJsonText(rawText);
  if (data && typeof data === 'object') {
    if (typeof data.url === 'string') {
      data.url = rewriteDownloadUrl(data.url, ctx);
    }
    if (Array.isArray(data.notes)) {
      data.notes = data.notes.join('\n');
    }
  }
  return JSON.stringify(data, null, 2) + '\n';
}

function loadAliOss() {
  const searchPaths = [
    process.env.ALI_OSS_MODULE_PATH,
    '/tmp/oss-cli/node_modules/ali-oss',
    'ali-oss',
  ].filter(Boolean);

  const require = createRequire(import.meta.url);
  let lastErr;
  for (const candidate of searchPaths) {
    try {
      const mod = require(candidate);
      return mod.default || mod;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Failed to load ali-oss module: ${lastErr?.message || lastErr}`);
}

async function readExistingOssText(client, objectKey) {
  try {
    const result = await client.get(objectKey);
    if (result && result.content) {
      return Buffer.isBuffer(result.content)
        ? result.content.toString('utf8')
        : String(result.content);
    }
    return null;
  } catch (err) {
    const code = err?.code || err?.name || '';
    const status = err?.status || err?.statusCode;
    if (status === 404 || code === 'NoSuchKey' || code === 'NoSuchKeyError') {
      return null;
    }
    console.warn(`[warn] Failed to read existing ${objectKey} from OSS (${err?.message || err}); proceeding without merge.`);
    return null;
  }
}

async function uploadFile(client, objectKey, filePath, headers) {
  const stat = fs.statSync(filePath);
  if (stat.size >= MULTIPART_THRESHOLD_BYTES) {
    await client.multipartUpload(objectKey, filePath, {
      parallel: 4,
      partSize: 1024 * 1024,
      headers,
    });
  } else {
    await client.put(objectKey, filePath, { headers });
  }
}

async function main() {
  const tag = (process.env.RELEASE_TAG || '').trim();
  if (!tag) {
    throw new Error('RELEASE_TAG environment variable is required (e.g. v0.4.4)');
  }

  const repo = (process.env.GITHUB_REPOSITORY || 'Cliccker/Linery').trim();
  const ossBaseUrl = normalizeBaseUrl(
    process.env.OSS_BASE_URL || 'https://linery.oss-cn-beijing.aliyuncs.com'
  );
  const ossPrefix = normalizePrefix(process.env.OSS_PREFIX || '');
  const assetsDir = path.resolve(process.env.ASSETS_DIR || 'release-assets');

  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    throw new Error(`ASSETS_DIR does not exist or is not a directory: ${assetsDir}`);
  }

  const allEntries = fs
    .readdirSync(assetsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  if (allEntries.length === 0) {
    throw new Error(`No release asset files found in ${assetsDir}`);
  }

  const ctx = { repo, tag, ossBaseUrl, ossPrefix };
  const binaryAssets = allEntries.filter((name) => !MANIFEST_FILES.has(name));
  const rewrittenManifests = new Map();

  for (const manifestName of ['latest.json', 'portable-latest.json']) {
    const manifestPath = path.join(assetsDir, manifestName);
    if (!fs.existsSync(manifestPath)) {
      console.warn(`[warn] ${manifestName} not found in ${assetsDir}, skipping.`);
      continue;
    }
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const rewritten =
      manifestName === 'latest.json'
        ? rewriteLatestJson(raw, ctx)
        : rewritePortableManifest(raw, ctx);
    rewrittenManifests.set(manifestName, rewritten);
  }

  if (DRY_RUN) {
    console.log(`[dry-run] Release tag: ${tag}`);
    console.log(`[dry-run] OSS base URL: ${ossBaseUrl}`);
    console.log(`[dry-run] Binary assets (${binaryAssets.length}):`);
    for (const file of binaryAssets) {
      const key = joinObjectKey(ossPrefix, 'releases', tag, file);
      console.log(`  ${file} -> ${ossBaseUrl}/${key}`);
    }
    for (const [name, content] of rewrittenManifests.entries()) {
      const key = joinObjectKey(ossPrefix, name);
      console.log(`\n[dry-run] Rewritten ${name} -> ${ossBaseUrl}/${key}:`);
      console.log(content);
    }
    return;
  }

  const accessKeyId = (process.env.OSS_ACCESS_KEY_ID || '').trim();
  const accessKeySecret = (process.env.OSS_ACCESS_KEY_SECRET || '').trim();
  const bucket = (process.env.OSS_BUCKET || '').trim();
  const endpoint = normalizeEndpoint(process.env.OSS_ENDPOINT || '');

  if (!accessKeyId || !accessKeySecret || !bucket) {
    throw new Error(
      'Missing required OSS credentials: OSS_ACCESS_KEY_ID, OSS_ACCESS_KEY_SECRET, OSS_BUCKET'
    );
  }

  const OSS = loadAliOss();
  const client = new OSS({
    accessKeyId,
    accessKeySecret,
    bucket,
    endpoint,
    secure: true,
    timeout: 300_000,
  });

  // 1. Upload versioned binary assets first so manifests never point to missing files
  for (const file of binaryAssets) {
    const filePath = path.join(assetsDir, file);
    const objectKey = joinObjectKey(ossPrefix, 'releases', tag, file);
    const sizeMb = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);
    console.log(`[oss] Uploading ${file} (${sizeMb} MB) -> ${objectKey}`);
    await uploadFile(client, objectKey, filePath, {
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  }

  // 2. Upload rewritten manifests last with no-cache so updaters pick up new releases immediately
  if (rewrittenManifests.size === 0) {
    console.warn(`[warn] No updater manifests found in ${assetsDir}; synced ${binaryAssets.length} binary asset(s) only.`);
  }
  for (const [name, content] of rewrittenManifests.entries()) {
    const versionedKey = joinObjectKey(ossPrefix, 'releases', tag, name);
    const latestKey = joinObjectKey(ossPrefix, name);

    let finalContent = content;
    if (name === 'latest.json') {
      const existingRaw = await readExistingOssText(client, versionedKey);
      if (existingRaw) {
        finalContent = mergeLatestJsonManifests(existingRaw, content);
      }
    }

    const buffer = Buffer.from(finalContent, 'utf8');

    console.log(`[oss] Uploading rewritten ${name} -> ${versionedKey}`);
    await client.put(versionedKey, buffer, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });

    console.log(`[oss] Uploading rewritten ${name} -> ${latestKey}`);
    await client.put(latestKey, buffer, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  }

  console.log(
    `[oss] Sync completed for ${tag} (${ossBaseUrl}): ${binaryAssets.length} binary asset(s), ${rewrittenManifests.size} manifest(s).`
  );
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error('[oss] Sync failed:', err);
    process.exit(1);
  });
}
