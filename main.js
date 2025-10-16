import './style.css';
import * as monaco from 'monaco-editor';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

/**
 * @typedef {import('vscode-languageserver-types').Diagnostic} Diagnostic
 */

const LANGUAGE_ID = 'constellation';
const DOCUMENT_URI = 'inmemory://model/constellation.stars';

monaco.languages.register({
  id: LANGUAGE_ID,
  extensions: ['.stars'],
  aliases: ['Constellation DSL', 'Constellation'],
  mimetypes: ['text/constellation']
});

monaco.languages.setMonarchTokensProvider(LANGUAGE_ID, {
  tokenizer: {
    root: [
      [/\b(star|link|group)\b/, 'keyword'],
      [/#[^$]*/, 'comment'],
      [/->/, 'operator'],
      [/\b\d+(?:\.\d+)?\b/, 'number'],
      [/"[^"]*"/, 'string'],
      [/^[a-zA-Z_][\w-]*/, 'identifier']
    ]
  }
});

monaco.languages.setLanguageConfiguration(LANGUAGE_ID, {
  comments: {
    lineComment: '#'
  },
  autoClosingPairs: [
    { open: '"', close: '"' }
  ]
});

const app = document.querySelector('#app');
if (!(app instanceof HTMLElement)) {
  throw new Error('Root element not found');
}

const header = document.createElement('header');
header.innerHTML = `
  <h1>Starlit Studio <span class="badge">Custom LSP</span></h1>
  <p style="margin: 0; opacity: 0.7; font-size: 0.95rem;">Describe constellations with the domain-specific language below. The language service validates every statement, offers completions, and provides contextual hovers.</p>
`;
app.appendChild(header);

const main = document.createElement('main');
const editorContainer = document.createElement('div');
editorContainer.className = 'editor-container';
main.appendChild(editorContainer);
app.appendChild(main);

const status = document.createElement('div');
status.className = 'editor-status';
status.innerHTML = `
  <span data-kind="connection">🛰️ <strong>Language Server</strong>: <em>connecting…</em></span>
  <span data-kind="diagnostics">⚠️ Diagnostics: <strong>–</strong></span>
`;
editorContainer.appendChild(status);

const defaultValue = `# Define the stars in a constellation\n# The language service expects one statement per line\n\nstar Vega 0.03\nstar Altair 0.77\nstar Deneb 1.25\n\nlink Vega -> Altair\nlink Altair -> Deneb\n\n# Try introducing an error, e.g. "star Rigel" without magnitude\n`;

const editor = monaco.editor.create(editorContainer, {
  value: defaultValue,
  language: LANGUAGE_ID,
  theme: 'vs-dark',
  automaticLayout: true,
  minimap: { enabled: false },
  fontSize: 14,
  fontFamily: "'JetBrains Mono', 'Fira Code', 'SFMono-Regular', monospace",
  smoothScrolling: true,
  scrollBeyondLastLine: false
});

const connectionStatus = status.querySelector('[data-kind="connection"]');
const diagnosticsStatus = status.querySelector('[data-kind="diagnostics"]');

if (!(connectionStatus instanceof HTMLElement) || !(diagnosticsStatus instanceof HTMLElement)) {
  throw new Error('Missing status elements in the DOM');
}

let requestId = 0;
let documentVersion = 1;
const pendingRequests = new Map();

const worker = new Worker(new URL('./languageWorker.js', import.meta.url), {
  type: 'module',
  name: 'constellation-language-server'
});

worker.addEventListener('message', (event) => {
  const message = event.data;
  if (!message) {
    return;
  }
  if (typeof message.id !== 'undefined') {
    const pending = pendingRequests.get(message.id);
    if (!pending) {
      return;
    }
    pendingRequests.delete(message.id);
    if ('result' in message) {
      pending.resolve(message.result);
    } else {
      pending.reject(message.error);
    }
    return;
  }

  if (message.method === 'textDocument/publishDiagnostics') {
    const params = message.params;
    if (params && params.uri === DOCUMENT_URI) {
      applyDiagnostics(params.diagnostics ?? []);
    }
  }
});

function sendRequest(method, params) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage({ jsonrpc: '2.0', id, method, params });
  });
}

function sendNotification(method, params) {
  worker.postMessage({ jsonrpc: '2.0', method, params });
}

/**
 * @param {monaco.Position} position
 */
function modelPositionToLsp(position) {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

/**
 * @param {{ start: { line: number, character: number }, end: { line: number, character: number } }} range
 * @returns {monaco.IRange}
 */
function lspRangeToMonaco(range) {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1
  };
}

/**
 * @param {Diagnostic[]} diagnostics
 */
function applyDiagnostics(diagnostics) {
  const model = editor.getModel();
  if (!model) {
    return;
  }
  const markers = diagnostics.map((diagnostic) => ({
    severity: toMonacoSeverity(diagnostic.severity),
    message: diagnostic.message,
    startLineNumber: diagnostic.range.start.line + 1,
    startColumn: diagnostic.range.start.character + 1,
    endLineNumber: diagnostic.range.end.line + 1,
    endColumn: diagnostic.range.end.character + 1,
    source: diagnostic.source
  }));
  monaco.editor.setModelMarkers(model, 'constellation-lsp', markers);
  diagnosticsStatus.innerHTML = `⚠️ Diagnostics: <strong>${markers.length}</strong>`;
}

/**
 * @param {import('vscode-languageserver-types').DiagnosticSeverity | undefined} severity
 */
function toMonacoSeverity(severity) {
  switch (severity) {
    case DiagnosticSeverity.Error:
      return monaco.MarkerSeverity.Error;
    case DiagnosticSeverity.Warning:
      return monaco.MarkerSeverity.Warning;
    case DiagnosticSeverity.Information:
      return monaco.MarkerSeverity.Info;
    case DiagnosticSeverity.Hint:
      return monaco.MarkerSeverity.Hint;
    default:
      return monaco.MarkerSeverity.Info;
  }
}

async function initialiseLanguageServer() {
  await sendRequest('initialize', {
    processId: null,
    rootUri: null,
    capabilities: {
      textDocument: {
        hover: {},
        completion: {
          completionItem: {
            snippetSupport: true
          }
        }
      }
    },
    workspaceFolders: null
  });
  sendNotification('initialized', {});
  connectionStatus.innerHTML = '🛰️ <strong>Language Server</strong>: <em>connected</em>';
  sendNotification('textDocument/didOpen', {
    textDocument: {
      uri: DOCUMENT_URI,
      languageId: LANGUAGE_ID,
      version: documentVersion,
      text: editor.getValue()
    }
  });
}

function sendContentChange() {
  const model = editor.getModel();
  if (!model) {
    return;
  }
  documentVersion += 1;
  sendNotification('textDocument/didChange', {
    textDocument: {
      uri: DOCUMENT_URI,
      version: documentVersion
    },
    contentChanges: [
      {
        text: model.getValue()
      }
    ]
  });
}

monaco.editor.onDidChangeMarkers((uris) => {
  if (!uris.some((uri) => uri.toString() === DOCUMENT_URI)) {
    return;
  }
  const model = editor.getModel();
  if (!model) {
    return;
  }
  const markers = monaco.editor.getModelMarkers({ resource: model.uri });
  diagnosticsStatus.innerHTML = `⚠️ Diagnostics: <strong>${markers.length}</strong>`;
});

editor.onDidChangeModelContent(() => {
  sendContentChange();
});

monaco.languages.registerCompletionItemProvider(LANGUAGE_ID, {
  triggerCharacters: [' ', '>'],
  provideCompletionItems: async (model, position) => {
    const result = await sendRequest('textDocument/completion', {
      textDocument: { uri: DOCUMENT_URI },
      position: modelPositionToLsp(position)
    });
    const items = Array.isArray(result?.items) ? result.items : result;
    const suggestions = (items ?? []).map((item) => {
      const insertText = item.insertText ?? item.label;
      const isSnippet = typeof item.insertTextFormat === 'number' ? item.insertTextFormat === 2 : /\$\{\d+:/.test(insertText);
      return {
        label: item.label,
        kind: toMonacoCompletionKind(item.kind),
        insertText,
        detail: item.detail,
        documentation: item.documentation,
        insertTextRules: isSnippet
          ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
          : monaco.languages.CompletionItemInsertTextRule.KeepWhitespace
      };
    });
    return { suggestions };
  }
});

monaco.languages.registerHoverProvider(LANGUAGE_ID, {
  provideHover: async (_model, position) => {
    const result = await sendRequest('textDocument/hover', {
      textDocument: { uri: DOCUMENT_URI },
      position: modelPositionToLsp(position)
    });
    if (!result) {
      return null;
    }
    const contents = Array.isArray(result.contents) ? result.contents : [result.contents];
    return {
      range: result.range ? lspRangeToMonaco(result.range) : undefined,
      contents: contents.map((entry) => {
        if (typeof entry === 'string') {
          return { value: entry };
        }
        if (entry && entry.kind === 'markdown') {
          return { value: entry.value, supportThemeIcons: true, isTrusted: true };
        }
        return { value: entry?.value ?? entry };
      })
    };
  }
});

function toMonacoCompletionKind(kind) {
  const monacoKinds = monaco.languages.CompletionItemKind;
  switch (kind) {
    case 14: // Snippet
      return monacoKinds.Snippet;
    case 3: // Function
      return monacoKinds.Function;
    case 4: // Constructor
      return monacoKinds.Constructor;
    case 5: // Field
      return monacoKinds.Field;
    case 6: // Variable
      return monacoKinds.Variable;
    case 7: // Class
      return monacoKinds.Class;
    case 8: // Interface
      return monacoKinds.Interface;
    case 9: // Module
      return monacoKinds.Module;
    case 10: // Property
      return monacoKinds.Property;
    case 11: // Unit
      return monacoKinds.Unit;
    case 12: // Value
      return monacoKinds.Value;
    case 13: // Enum
      return monacoKinds.Enum;
    case 15: // Keyword
      return monacoKinds.Keyword;
    default:
      return monacoKinds.Text;
  }
}

initialiseLanguageServer().catch((error) => {
  console.error('Failed to initialise language server', error);
  connectionStatus.innerHTML = '🛰️ <strong>Language Server</strong>: <em>error</em>';
});

window.addEventListener('beforeunload', () => {
  sendNotification('textDocument/didClose', {
    textDocument: { uri: DOCUMENT_URI }
  });
  worker.terminate();
});
