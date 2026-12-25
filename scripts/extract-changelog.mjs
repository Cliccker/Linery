import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractSection(markdown, targetVersion) {
  if (!targetVersion) return '';
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const headerPattern = new RegExp(
    `^##\\s+\\[?v?${escapeRegExp(targetVersion)}\\]?(?:\\([^)]*\\))?(?:\\s|$)`
  );

  let startIdx = -1;
  let endIdx = lines.length;
  let fenceChar = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (fenceChar === null) {
      const openMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (openMatch && (openMatch[1][0] === '~' || !openMatch[2].includes('`'))) {
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        continue;
      }
    } else {
      const closeMatch = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (startIdx === -1) {
      if (headerPattern.test(line.trim())) {
        startIdx = i;
      }
    } else if (/^##\s+/.test(line)) {
      endIdx = i;
      break;
    }
  }

  if (startIdx === -1) return '';
  return lines.slice(startIdx + 1, endIdx).join('\n').trim();
}

function main() {
  const rawTag = process.argv[2] || process.env.GITHUB_REF_NAME || '';
  const version = rawTag.replace(/^v/i, '').trim();
  const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md');

  let notes = '';
  if (fs.existsSync(changelogPath)) {
    const content = fs.readFileSync(changelogPath, 'utf8');
    notes = extractSection(content, version);
  }

  const displayTag = rawTag || (version ? `v${version}` : '新版本');
  const body = notes
    ? `${notes}\n\n---\n包含各平台安装包与 Windows 绿色便携版（\`*_portable.zip\`）。`
    : `Linery ${displayTag} 自动构建发布：包含各平台安装包与 Windows 绿色便携版（\`*_portable.zip\`）。`;

  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    const delimiter = `CHANGELOG_EOF_${Date.now()}`;
    fs.appendFileSync(githubOutput, `body<<${delimiter}\n${body}\n${delimiter}\n`, 'utf8');
  } else {
    process.stdout.write(`${body}\n`);
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
