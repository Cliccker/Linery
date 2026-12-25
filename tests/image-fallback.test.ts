import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeMissingImageSentinel,
  encodeMissingImageSentinel,
  extractLocalImageSources,
  getImageFallbackCopy,
  isExternalImageUrl,
  normalizeFallbackReason,
} from '../src/lib/imageAssets.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('extractLocalImageSources extracts Markdown/HTML local images and ignores remote URLs & fenced code blocks', () => {
  const md = [
    '# 文档',
    '![结果](./assets/%E7%BB%93%E6%9E%9C.png)',
    '![带空格](<./assets/my photo 1.png> "标题")',
    '![括号](../shared/fig(1).png)',
    '![重复](./assets/%E7%BB%93%E6%9E%9C.png)',
    '![外链](https://example.com/a.png)',
    '![内联数据](data:image/png;base64,AAAA)',
    '<img src="./inline/chart.svg" alt="图表" />',
    '```markdown',
    '![代码块内忽略](./ignored-in-fence.png)',
    '<img src="./ignored-html.png" />',
    '```',
  ].join('\n');

  const sources = extractLocalImageSources(md);
  assert.deepEqual(sources, [
    './assets/%E7%BB%93%E6%9E%9C.png',
    './assets/my photo 1.png',
    '../shared/fig(1).png',
    './inline/chart.svg',
  ]);
});

test('isExternalImageUrl distinguishes remote/protocol URLs from local paths', () => {
  assert.equal(isExternalImageUrl('https://example.com/a.png'), true);
  assert.equal(isExternalImageUrl('http://asset.localhost/foo.png'), true);
  assert.equal(isExternalImageUrl('data:image/png;base64,abc'), true);
  assert.equal(isExternalImageUrl('blob:http://localhost/123'), true);
  assert.equal(isExternalImageUrl('./assets/a.png'), false);
  assert.equal(isExternalImageUrl('../a.png'), false);
  assert.equal(isExternalImageUrl('D:\\Notes\\a.png'), false);
  assert.equal(isExternalImageUrl('file:///D:/Notes/a.png'), false);
});

test('missing-image sentinel data URL encodes and decodes cleanly without triggering backend requests', () => {
  const sentinel = encodeMissingImageSentinel('m42');
  assert.ok(sentinel.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.equal(decodeMissingImageSentinel(sentinel), 'm42');
  assert.equal(decodeMissingImageSentinel('https://example.com/pic.png'), null);
  assert.equal(decodeMissingImageSentinel('data:image/png;base64,AAAA'), null);
  assert.equal(decodeMissingImageSentinel(null), null);
});

test('getImageFallbackCopy provides Design.md compliant, jargon-free Chinese messages for all error reasons', () => {
  const reasons = [
    'missing',
    'unsaved_document',
    'invalid_path',
    'remote_error',
    'load_error',
  ] as const;

  for (const reason of reasons) {
    const copy = getImageFallbackCopy({
      reason,
      alt: '结果',
      rawSrc: './assets/result.png',
    });
    assert.ok(copy.title.length > 0);
    assert.ok(copy.detail.length > 0);
    assert.equal(copy.altLabel, '结果');
    assert.equal(copy.displayPath, './assets/result.png');
    // Design.md §9.7 copywriting rules: no 您, no raw developer jargon
    const combined = `${copy.title} ${copy.detail}`;
    assert.doesNotMatch(combined, /您|404|URL|PATH|asset|DOM|IPC/i);
  }

  assert.equal(normalizeFallbackReason(undefined, 'https://a.com/x.png'), 'remote_error');
  assert.equal(normalizeFallbackReason('unsaved_document', './a.png'), 'unsaved_document');
  assert.equal(normalizeFallbackReason('unknown', './a.png'), 'load_error');
});

test('WysiwygEditor, theme.css, FlomoSidebar, and Rust backend wire pre-check and Paper & Ink fallback safely', () => {
  const wysiwyg = readRepoFile('src/components/Editor/WysiwygEditor.tsx');
  assert.match(wysiwyg, /api\.resolveLocalImages\(/, 'WysiwygEditor must pre-verify local images via Rust IPC');
  assert.match(wysiwyg, /encodeMissingImageSentinel\(/, 'WysiwygEditor must avoid broken asset.localhost requests');
  assert.match(wysiwyg, /onImageLoadError/, 'WysiwygEditor must wire Crepe ImageBlock onImageLoadError');
  assert.match(wysiwyg, /addEventListener\(['"]error['"],/, 'WysiwygEditor must capture image load errors');
  assert.doesNotMatch(wysiwyg, /card\.innerHTML|chip\.innerHTML/, 'Fallback DOM must use textContent, never innerHTML');

  const css = readRepoFile('src/styles/theme.css');
  assert.match(
    css,
    /\[data-ln-image-error="true"\]\s*>\s*img[\s\S]*?display:\s*none\s*!important/,
    'Broken native <img> must be hidden under Paper & Ink fallback'
  );
  assert.match(
    css,
    /\[data-ln-image-error="true"\]\s*>\s*\.image-resize-handle[\s\S]*?display:\s*none\s*!important/,
    'Useless resize handle must be hidden for missing images'
  );
  assert.match(css, /\.ln-image-fallback\b/, 'Block image Paper & Ink fallback styles must exist');
  assert.match(css, /\.ln-inline-image-fallback\b/, 'Inline image Paper & Ink fallback styles must exist');

  const flomo = readRepoFile('src/plugins/flomo/FlomoSidebar.tsx');
  assert.match(flomo, /FlomoAttachmentImage/, 'FlomoSidebar must wrap attachment images with fallback handling');
  assert.match(flomo, /api\s*\.resolveLocalImages\(/, 'FlomoAttachmentImage must check local file existence before asset fetch');
  assert.match(flomo, /onError=/, 'FlomoAttachmentImage must handle runtime load errors');

  const rustLib = readRepoFile('src-tauri/src/lib.rs');
  assert.match(rustLib, /cmd_resolve_local_images/, 'Rust backend must register cmd_resolve_local_images');
});
