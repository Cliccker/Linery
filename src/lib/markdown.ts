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
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, ' ')
    .replace(/^\s*[-*+]\s+/gm, ' ')
    .replace(/[#>*_~]+/g, ' ');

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
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar === null) {
      const openMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2];
        if (marker[0] === '~' || !info.includes('`')) {
          fenceChar = marker[0] as '`' | '~';
          fenceLen = marker.length;
          continue;
        }
      }
    } else {
      const closeMatch = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const m = line.match(/^(#{1,4})\s+(.+?)(?:\s+#+)?\s*$/);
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

export const WELCOME_MARKDOWN = `# 打开空白文档后的前十分钟

每次坐到电脑前，我都觉得自己今天状态极佳，至少能一口气写两千字。

然后现实通常是：先喝口水，把桌上的杯子摆正，顺手回复两条其实明天回也完全来得及的消息，再回来盯着闪烁的光标发呆。**万事俱备，只差第一句话。**

> “明天一定早睡，明天一定早起，明天一定写完。” —— 昨天晚上的我

---

## 写字时的心理活动

同一件事，脑子里过一遍和落到纸上完全是两码事：想强调重点的时候要**直接加粗**，心里默默吐槽的地方就用*斜体小声嘀咕*，实在忍不住拍桌子的时候干脆***又粗又斜***。

至于那些写着写着觉得太尬的句子，与其纠结半天，不如先 ~~假装刚才什么都没发生~~ 直接划掉继续往下写。哪怕最后只留下一个还算顺手的词，或者记下一笔 \`23:18 想到个好开头\`，今天就不算白坐。

## 真实进度条

1. **前五分钟**：雄心勃勃，觉得自己在写传世名篇。
2. **第十五分钟**：开始怀疑刚才那段是不是写太长了，顺便去倒了第二杯水。
3. **半小时后**：居然真的顺下来了，而且越写越不想停。

### 今晚的小目标

- [x] 把文档打开，没有顺手点开视频网站
- [x] 憋出第一段，哪怕看着有点粗糙
- [ ] 写完就去睡觉，绝不拖到凌晨两点

| 时间 | 实际在干嘛 | 心里在想什么 |
| :--- | :--- | :--- |
| 21:00 | 泡茶、找歌单 | 氛围到位了才能出好东西 |
| 21:30 | 删掉重写的第三版开头 | 第一句怎么这么难 |
| 22:15 | 停不下来了 | 刚才那句写得还真不错 |

---

*这篇草稿随便删改，或者直接新建一页，写你今天真正想写的东西。*
`;
