export interface EditorHandle {
  insertMarkdown: (md: string) => void;
  scrollToHeading: (text: string, line?: number) => void;
  focus: () => void;
  getSelectedText: () => string;
}
