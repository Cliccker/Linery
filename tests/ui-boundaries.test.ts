import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('Issue #16: SourceEditor buffers IME composition and interactive inputs ignore Enter during IME composition', () => {
  const sourceEditor = readRepoFile('src/components/Editor/SourceEditor.tsx');
  assert.match(sourceEditor, /compositionstart/, 'SourceEditor must listen to compositionstart');
  assert.match(sourceEditor, /compositionend/, 'SourceEditor must listen to compositionend');
  assert.match(
    sourceEditor,
    /update\.view\.composing/,
    'SourceEditor updateListener must check update.view.composing'
  );

  for (const relPath of [
    'src/components/Sidebar/LeftSidebar.tsx',
    'src/components/QuickSwitcher.tsx',
    'src/plugins/flomo/FlomoNoteEditor.tsx',
  ]) {
    const code = readRepoFile(relPath);
    assert.match(
      code,
      /isComposing/,
      `${relPath} must check e.nativeEvent.isComposing before handling Enter`
    );
  }
});

test('Issue #20: transcribePlugin implements onDisable and cancels active download/transcribe before clearing data', () => {
  const transcribeIndex = readRepoFile('src/plugins/transcribe/index.tsx');
  assert.match(
    transcribeIndex,
    /onDisable\s*:/,
    'transcribePlugin must implement onDisable hook'
  );
  assert.match(
    transcribeIndex,
    /setModalOpen\(false\)/,
    'transcribePlugin onDisable must reset modalOpen to false'
  );
  assert.match(
    transcribeIndex,
    /asrCancelDownload\(/,
    'transcribePlugin must cancel active ASR download on disable/clear'
  );
  assert.match(
    transcribeIndex,
    /asrCancelTranscribe\(/,
    'transcribePlugin must cancel active ASR transcription on disable/clear'
  );
});

test('Issue #22: FlomoSidebar uses semantic --on-accent token instead of hardcoded text-white', () => {
  const flomoSidebar = readRepoFile('src/plugins/flomo/FlomoSidebar.tsx');
  assert.doesNotMatch(
    flomoSidebar,
    /\btext-white\b/,
    'FlomoSidebar must not hardcode text-white on accent pills'
  );
  assert.match(
    flomoSidebar,
    /text-\[var\(--on-accent\)\]/,
    'FlomoSidebar active tag pill must use text-[var(--on-accent)]'
  );
});
