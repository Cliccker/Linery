import fs from 'node:fs';
import path from 'node:path';

const rawTag = process.argv[2] || process.env.GITHUB_REF_NAME || '';
const version = rawTag.replace(/^v/i, '').trim();
const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md');

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSection(markdown, targetVersion) {
  if (!targetVersion) return '';
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const headerPattern = new RegExp(
    `^##\\s+\\[?v?${escapeRegExp(targetVersion)}\\]?(?:\\s|$)`
  );

  const startIdx = lines.findIndex((line) => headerPattern.test(line.trim()));
  if (startIdx === -1) return '';

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  return lines.slice(startIdx + 1, endIdx).join('\n').trim();
}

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
