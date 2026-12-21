import { EditorState } from '@codemirror/state';
import { CrepeFeature } from '@milkdown/crepe';

export const CODEMIRROR_ZH_CN_PHRASES: Record<string, string> = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全部',
  'match case': '区分大小写',
  regexp: '正则表达式',
  'by word': '全字匹配',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭',
  'Go to line': '跳转到行',
  go: '跳转',
  'current match': '当前匹配项',
  'on line': '位于行',
  'replaced match on line $': '已替换第 $ 行的匹配项',
  'replaced $ matches': '已替换 $ 处匹配项',
};

export const CREPE_ZH_CN_FEATURE_CONFIGS = {
  [CrepeFeature.Placeholder]: {
    text: '开始书写，或输入 / 插入模块…',
    mode: 'block' as const,
  },
  [CrepeFeature.BlockEdit]: {
    textGroup: {
      label: '文本',
      text: { label: '正文' },
      h1: { label: '一级标题' },
      h2: { label: '二级标题' },
      h3: { label: '三级标题' },
      h4: { label: '四级标题' },
      h5: { label: '五级标题' },
      h6: { label: '六级标题' },
      quote: { label: '引用' },
      divider: { label: '分隔线' },
    },
    listGroup: {
      label: '列表',
      bulletList: { label: '无序列表' },
      orderedList: { label: '有序列表' },
      taskList: { label: '任务列表' },
    },
    advancedGroup: {
      label: '更多模块',
      image: { label: '图片' },
      codeBlock: { label: '代码块' },
      table: { label: '表格' },
      math: { label: '数学公式' },
    },
  },
  [CrepeFeature.Toolbar]: {
    boldLabel: '加粗',
    italicLabel: '斜体',
    strikethroughLabel: '删除线',
    codeLabel: '行内代码',
    latexLabel: '行内公式',
    linkLabel: '链接',
  },
  [CrepeFeature.LinkTooltip]: {
    inputPlaceholder: '粘贴或输入链接…',
  },
  [CrepeFeature.ImageBlock]: {
    inlineUploadButton: '上传图片',
    inlineUploadPlaceholderText: '或粘贴图片链接',
    blockUploadButton: '选择图片',
    blockConfirmButton: '确认',
    blockCaptionPlaceholderText: '输入图片说明',
    blockUploadPlaceholderText: '或粘贴图片链接',
  },
  [CrepeFeature.CodeMirror]: {
    searchPlaceholder: '搜索语言',
    copyText: '复制',
    noResultText: '无匹配结果',
    previewLabel: '预览',
    previewLoading: '加载中…',
    previewToggleText: (previewOnlyMode: boolean) =>
      previewOnlyMode ? '编辑' : '收起',
    extensions: [EditorState.phrases.of(CODEMIRROR_ZH_CN_PHRASES)],
  },
};
