export type ImageFallbackReason =
  | 'missing'
  | 'unsaved_document'
  | 'invalid_path'
  | 'remote_error'
  | 'load_error';

export interface ImageFallbackCopy {
  title: string;
  detail: string;
  altLabel: string | null;
  displayPath: string | null;
}

const EXTERNAL_IMAGE_URL_RE = /^(?:https?:|data:|blob:|asset:|https?:\/\/asset\.localhost)/i;
const MISSING_SENTINEL_PREFIX = 'data:image/svg+xml;charset=utf-8,';
const MISSING_SENTINEL_RE = /data-linery-missing="([a-zA-Z0-9_-]+)"/;

export function isExternalImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return EXTERNAL_IMAGE_URL_RE.test(trimmed);
}

export function encodeMissingImageSentinel(tokenId: string): string {
  const safeId = tokenId.replace(/[^a-zA-Z0-9_-]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" data-linery-missing="${safeId}"/>`;
  return `${MISSING_SENTINEL_PREFIX}${encodeURIComponent(svg)}`;
}

export function decodeMissingImageSentinel(src: string | null | undefined): string | null {
  if (!src || !src.startsWith(MISSING_SENTINEL_PREFIX)) return null;
  try {
    const decoded = decodeURIComponent(src.slice(MISSING_SENTINEL_PREFIX.length));
    const match = decoded.match(MISSING_SENTINEL_RE);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function parseMarkdownImageDestination(line: string, startAfterParen: number): {
  src: string;
  endIndex: number;
} | null {
  let i = startAfterParen;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
  if (i >= line.length) return null;

  if (line[i] === '<') {
    const closeAngle = line.indexOf('>', i + 1);
    if (closeAngle < 0) return null;
    const src = line.slice(i + 1, closeAngle).trim();
    const closeParen = line.indexOf(')', closeAngle + 1);
    return {
      src,
      endIndex: closeParen >= 0 ? closeParen + 1 : closeAngle + 1,
    };
  }

  let depth = 0;
  let end = i;
  while (end < line.length) {
    const ch = line[end];
    if (ch === '\\' && end + 1 < line.length) {
      end += 2;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (depth === 0) break;
      depth--;
    } else if ((ch === ' ' || ch === '\t') && depth === 0) {
      break;
    }
    end++;
  }

  const src = line.slice(i, end).trim();
  const closeParen = line.indexOf(')', end);
  return {
    src,
    endIndex: closeParen >= 0 ? closeParen + 1 : end,
  };
}

/**
 * Extract unique local image references from Markdown (skipping fenced code blocks),
 * supporting standard Markdown image syntax (including `<path with spaces>` and balanced parens)
 * as well as inline HTML `<img src="...">`.
 */
export function extractLocalImageSources(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const seen = new Set<string>();
  const out: string[] = [];

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  const pushIfLocal = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned || isExternalImageUrl(cleaned) || seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
  };

  for (const line of lines) {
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

    // Standard Markdown images: ![alt](dest "title")
    let searchFrom = 0;
    while (searchFrom < line.length) {
      const bangIdx = line.indexOf('![', searchFrom);
      if (bangIdx < 0) break;
      const closeBracket = line.indexOf('](', bangIdx + 2);
      if (closeBracket < 0) break;
      const parsed = parseMarkdownImageDestination(line, closeBracket + 2);
      if (!parsed) {
        searchFrom = closeBracket + 2;
        continue;
      }
      pushIfLocal(parsed.src);
      searchFrom = Math.max(parsed.endIndex, closeBracket + 2);
    }

    // Inline HTML <img ... src="...">
    const htmlImgRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    let m: RegExpExecArray | null;
    while ((m = htmlImgRe.exec(line)) !== null) {
      pushIfLocal(m[1] ?? m[2] ?? '');
    }
  }

  return out;
}

export function normalizeFallbackReason(
  reason: string | null | undefined,
  rawSrc?: string | null
): ImageFallbackReason {
  if (reason === 'unsaved_document') return 'unsaved_document';
  if (reason === 'invalid_path') return 'invalid_path';
  if (reason === 'missing') return 'missing';
  if (reason === 'remote_error') return 'remote_error';
  if (reason === 'load_error') return 'load_error';
  if (rawSrc && /^https?:/i.test(rawSrc.trim())) return 'remote_error';
  return 'load_error';
}

export function getImageFallbackCopy(params: {
  reason: ImageFallbackReason;
  alt?: string | null;
  rawSrc?: string | null;
}): ImageFallbackCopy {
  const altLabel = params.alt?.trim() || null;
  const displayPath = params.rawSrc?.trim() || null;

  switch (params.reason) {
    case 'unsaved_document':
      return {
        title: '暂无法加载相对路径图片',
        detail: '保存文档后将按文档所在目录加载',
        altLabel,
        displayPath,
      };
    case 'missing':
      return {
        title: '图片未找到',
        detail: '当前目录中未找到对应图片文件',
        altLabel,
        displayPath,
      };
    case 'invalid_path':
      return {
        title: '图片路径无效',
        detail: '请检查图片路径格式是否正确',
        altLabel,
        displayPath,
      };
    case 'remote_error':
      return {
        title: '图片加载失败',
        detail: '请检查图片链接或网络连接',
        altLabel,
        displayPath,
      };
    case 'load_error':
    default:
      return {
        title: '图片无法显示',
        detail: '图片文件可能已损坏或格式不受支持',
        altLabel,
        displayPath,
      };
  }
}
