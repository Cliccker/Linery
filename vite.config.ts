import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('preload-helper')) {
            return 'vendor-react';
          }
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/') ||
            id.includes('/zustand/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/katex/')) {
            return 'vendor-katex';
          }
          if (
            id.includes('/@codemirror/state/') ||
            id.includes('/@codemirror/view/')
          ) {
            return 'vendor-codemirror-core';
          }
          if (
            id.includes('/@codemirror/commands/') ||
            id.includes('/@codemirror/language/') ||
            id.includes('/@codemirror/lang-markdown/') ||
            id.includes('/@codemirror/search/') ||
            id.includes('/@codemirror/autocomplete/') ||
            id.includes('/@codemirror/lint/') ||
            id.includes('/@lezer/common/') ||
            id.includes('/@lezer/highlight/') ||
            id.includes('/@lezer/lr/') ||
            id.includes('/@lezer/markdown/')
          ) {
            return 'vendor-codemirror-lang';
          }
          if (id.includes('/@milkdown/')) {
            return 'vendor-milkdown';
          }
          if (id.includes('/prosemirror-')) {
            return 'vendor-prosemirror';
          }
          if (
            id.includes('/remark-') ||
            id.includes('/unified/') ||
            id.includes('/micromark') ||
            id.includes('/mdast-') ||
            id.includes('/unist-')
          ) {
            return 'vendor-markdown-ast';
          }
          if (id.includes('/@vue/')) {
            return 'vendor-vue';
          }
          if (id.includes('/lucide-react/')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
});
