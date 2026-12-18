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

export const WELCOME_MARKDOWN = `# FullHouse

欢迎使用 **FullHouse**——一款克制、优雅、本地优先的 Markdown 编辑器。

> 好的写作工具应当退居文字之后，只在需要时伸出援手。

## 开始创作

- **双模无缝切换**：按下 \`Ctrl + /\`（macOS 为 \`Cmd + /\`）即可在 **实时渲染模式** 与 **纯源码模式** 之间自由切换。
- **本地工作区**：点击左上角打开任意本地文件夹，直接编辑磁盘上的 \`.md\` 文件，数据完全归你所有。
- **Pandoc 多格式导出**：按 \`Ctrl + E\` 将文稿导出为 Word（\`.docx\`）、优雅纸墨 HTML、PDF、EPUB 等格式。
- **flomo 灵感卡片**：按 \`Ctrl + Shift + F\` 展开右侧栏，导入 flomo 导出包或连接远程 MCP 增量同步，随时将历史闪念一键引用入文。

\`\`\`markdown
---
tip: 在空行输入 / 可唤起块级插入菜单；选中文字可呼出轻巧格式工具条。
---
\`\`\`
`;
