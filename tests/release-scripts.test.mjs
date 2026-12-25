import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('Issue #25: sync-release-to-oss.mjs can be imported without triggering main() and rewrites manifests accurately', async () => {
  const mod = await import('../scripts/sync-release-to-oss.mjs');
  assert.equal(typeof mod.rewriteDownloadUrl, 'function');
  assert.equal(typeof mod.rewriteLatestJson, 'function');
  assert.equal(typeof mod.rewritePortableManifest, 'function');

  const ctx = {
    repo: 'Cliccker/Linery',
    tag: 'v0.5.2',
    ossBaseUrl: 'https://linery.oss-cn-beijing.aliyuncs.com',
    ossPrefix: '',
  };

  assert.equal(
    mod.rewriteDownloadUrl(
      'https://github.com/Cliccker/Linery/releases/download/v0.5.2/Linery_0.5.2_x64-setup.exe',
      ctx
    ),
    'https://linery.oss-cn-beijing.aliyuncs.com/releases/v0.5.2/Linery_0.5.2_x64-setup.exe'
  );

  const latestInput = JSON.stringify({
    version: '0.5.2',
    platforms: {
      'windows-x86_64': {
        url: 'https://github.com/Cliccker/Linery/releases/download/v0.5.2/Linery_0.5.2_x64-setup.nsis.zip',
        signature: 'sig',
      },
    },
  });
  const latestRewritten = JSON.parse(mod.rewriteLatestJson(latestInput, ctx));
  assert.equal(
    latestRewritten.platforms['windows-x86_64'].url,
    'https://linery.oss-cn-beijing.aliyuncs.com/releases/v0.5.2/Linery_0.5.2_x64-setup.nsis.zip'
  );

  const portableInput = JSON.stringify({
    version: '0.5.2',
    url: 'https://github.com/Cliccker/Linery/releases/download/v0.5.2/Linery_0.5.2_windows_portable.zip',
    notes: ['Line 1', 'Line 2'],
  });
  const portableRewritten = JSON.parse(mod.rewritePortableManifest(portableInput, ctx));
  assert.equal(
    portableRewritten.url,
    'https://linery.oss-cn-beijing.aliyuncs.com/releases/v0.5.2/Linery_0.5.2_windows_portable.zip'
  );
  assert.equal(portableRewritten.notes, 'Line 1\nLine 2');
});

test('Issue #25: extract-changelog.mjs supports Keep a Changelog linked headers and ignores ## inside fenced code blocks', async () => {
  const { extractSection } = await import('../scripts/extract-changelog.mjs');
  assert.equal(typeof extractSection, 'function');

  const changelogWithLinkHeader = [
    '# Changelog',
    '',
    '## [0.5.2](https://github.com/Cliccker/Linery/compare/v0.5.1...v0.5.2) - 2026-05-01',
    '',
    '### Fixed',
    '- Fixed linked header extraction.',
    '',
    '## [0.5.1] - 2026-04-01',
    '- Older release',
  ].join('\n');

  const section1 = extractSection(changelogWithLinkHeader, '0.5.2');
  assert.match(section1, /Fixed linked header extraction\./);
  assert.doesNotMatch(section1, /Older release/);

  const changelogWithFence = [
    '# Changelog',
    '',
    '## [0.5.2] - 2026-05-01',
    '',
    'Example:',
    '```markdown',
    '## Heading Inside Code Block',
    '```',
    '',
    'After code block note.',
    '',
    '## [0.5.1] - 2026-04-01',
    '- Older release',
  ].join('\n');

  const section2 = extractSection(changelogWithFence, '0.5.2');
  assert.match(section2, /## Heading Inside Code Block/);
  assert.match(section2, /After code block note\./);
  assert.doesNotMatch(section2, /Older release/);

  // Verify CLI execution in an isolated temp directory still works end-to-end
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linery-changelog-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'CHANGELOG.md'), changelogWithFence, 'utf8');
    const scriptPath = path.join(repoRoot, 'scripts', 'extract-changelog.mjs');
    const out = execFileSync(process.execPath, [scriptPath, 'v0.5.2'], {
      cwd: tmpDir,
      encoding: 'utf8',
    });
    assert.match(out, /After code block note\./);
    assert.doesNotMatch(out, /Older release/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
