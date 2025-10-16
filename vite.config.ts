import { defineConfig } from 'vite';
import monacoEditorPlugin from 'vite-plugin-monaco-editor';

export default defineConfig({
  plugins: [
    monacoEditorPlugin({
      languageWorkers: ['editorWorker'],
      customWorkers: [
        {
          label: 'customLanguage',
          entry: 'src/languageWorker.ts'
        }
      ]
    })
  ]
});
