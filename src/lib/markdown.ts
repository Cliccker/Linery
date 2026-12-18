import type { FileTreeNode, OutlineItem } from '../types';

export interface WordStats {
  cjkChars: number;
  latinWords: number;
  totalWords: number;
  readingMinutes: number;
}

export function computeWordStats(markdown: string): WordStats {
  // Strip fenced code blocks and markdown syntax tokens lightly for accurate reading counts
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-]+/g, ' ');

  const cjkMatches = plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = plain.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, ' ');
  const latinMatches = withoutCjk.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  const latinWords = latinMatches ? latinMatches.length : 0;

  const totalWords = cjkChars + latinWords;
  const readingMinutes = Math.max(1, Math.ceil(cjkChars / 320 + latinWords / 220));

  return { cjkChars, latinWords, totalWords, readingMinutes };
}

export function extractOutline(markdown: string): OutlineItem[] {
  const lines = markdown.split(/\r?\n/);
  const items: OutlineItem[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const m = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (m) {
      const level = m[1].length;
      const text = m[2].replace(/[*_`~]/g, '').trim();
      if (text) {
        items.push({
          id: `h-${i}-${text.slice(0, 16)}`,
          level,
          text,
          line: i + 1,
        });
      }
    }
  }
  return items;
}

export function flattenFiles(nodes: FileTreeNode[]): FileTreeNode[] {
  const out: FileTreeNode[] = [];
  for (const n of nodes) {
    if (n.isDir && n.children) {
      out.push(...flattenFiles(n.children));
    } else if (!n.isDir) {
      out.push(n);
    }
  }
  return out;
}

export const WELCOME_MARKDOWN = `# Linery

欢迎使用 **Linery**——轻盈的创意写作工具。

> 好的写作工具退居文字之后，只在需要时伸出援手。

## 开始创作

- **双模切换**：按 \`Ctrl + /\`（macOS 为 \`Cmd + /\`）在 **实时渲染模式** 与 **纯源码模式** 间切换。
- **本地工作区**：在左侧栏打开本地文件夹，直接编辑磁盘上的 \`.md\` 文档，数据保存在本地。
- **多格式导出**：按 \`Ctrl + E\` 将文档导出为 Word（\`.docx\`）、HTML、PDF、EPUB 等格式。
- **flomo 卡片**：在「设置 → 插件」中启用后，按 \`Ctrl + Shift + F\` 展开侧栏，导入导出包或配置云端同步，随时将卡片引用入文。

\`\`\`markdown
---
tip: 在空行输入 / 可唤起块级插入菜单；选中文字可呼出轻巧格式工具条。
---
\`\`\`
`;
