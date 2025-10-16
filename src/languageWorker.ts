import {
  BrowserMessageReader,
  BrowserMessageWriter,
  CompletionItem,
  CompletionItemKind,
  createConnection,
  Diagnostic,
  DiagnosticSeverity,
  Hover,
  InitializeParams,
  InitializeResult,
  TextDocumentSyncKind,
  TextDocuments
} from 'vscode-languageserver/browser';
import { TextDocument } from 'vscode-languageserver-textdocument';

const reader = new BrowserMessageReader(self);
const writer = new BrowserMessageWriter(self);

const connection = createConnection(reader, writer, { cancellationStrategy: undefined });

const documents: TextDocuments<TextDocument> = new TextDocuments(TextDocument);

documents.listen(connection);

documents.onDidOpen((event) => {
  validateDocument(event.document);
});

documents.onDidChangeContent((change) => {
  validateDocument(change.document);
});

connection.onInitialize((_params: InitializeParams): InitializeResult => ({
  capabilities: {
    textDocumentSync: TextDocumentSyncKind.Incremental,
    completionProvider: { resolveProvider: false, triggerCharacters: [' ', '>'] },
    hoverProvider: true
  }
}));

connection.onInitialized(() => {
  connection.console.log('Constellation language server initialised.');
  for (const document of documents.all()) {
    validateDocument(document);
  }
});

connection.onCompletion((): CompletionItem[] => [
  {
    label: 'star',
    insertText: 'star ${1:name} ${2:magnitude}',
    insertTextFormat: 2,
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a star with a magnitude value'
  },
  {
    label: 'link',
    insertText: 'link ${1:from} -> ${2:to}',
    insertTextFormat: 2,
    kind: CompletionItemKind.Keyword,
    detail: 'Connect two stars with a directional link'
  },
  {
    label: 'group',
    insertText: 'group "${1:name}" ${2:member} ${3:member}',
    insertTextFormat: 2,
    kind: CompletionItemKind.Snippet,
    detail: 'Group a set of stars under a shared label'
  }
]);

connection.onHover((params): Hover | undefined => {
  const document = documents.get(params.textDocument.uri);
  if (!document) {
    return undefined;
  }
  const text = document.getText();
  const offset = document.offsetAt(params.position);
  const before = text.lastIndexOf('\n', offset - 1) + 1;
  const lineEndIndex = text.indexOf('\n', offset);
  const after = lineEndIndex === -1 ? text.length : lineEndIndex;
  const line = text.substring(before, after).trimStart();

  if (line.startsWith('star ')) {
    return {
      contents: {
        kind: 'markdown',
        value: '**star** — declares a luminous point with an apparent magnitude.\n\n`star <name> <magnitude>`'
      }
    };
  }
  if (line.startsWith('link ')) {
    return {
      contents: {
        kind: 'markdown',
        value: '**link** — connects one star to another.\n\n`link <from> -> <to>`'
      }
    };
  }
  if (line.startsWith('group ')) {
    return {
      contents: {
        kind: 'markdown',
        value: '**group** — collects multiple stars beneath a shared name.'
      }
    };
  }
  return undefined;
});

function validateDocument(document: TextDocument): void {
  const diagnostics: Diagnostic[] = [];
  const text = document.getText();
  const lines = text.split(/\r?\n/);

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      return;
    }

    if (trimmed.startsWith('star ')) {
      const match = /^star\s+([A-Za-z_][\w-]*)\s+(\d+(?:\.\d+)?)$/.exec(trimmed);
      if (!match) {
        diagnostics.push(createDiagnostic(index, line, 'Star declarations must follow `star <name> <magnitude>` with a numeric magnitude.'));
      } else {
        const magnitude = parseFloat(match[2]);
        if (Number.isNaN(magnitude) || magnitude < -1.46 || magnitude > 20) {
          diagnostics.push(createDiagnostic(index, line, 'Magnitude should be a valid apparent magnitude between −1.46 and 20.'));
        }
      }
      return;
    }

    if (trimmed.startsWith('link ')) {
      const match = /^link\s+([A-Za-z_][\w-]*)\s*->\s*([A-Za-z_][\w-]*)$/.exec(trimmed);
      if (!match) {
        diagnostics.push(createDiagnostic(index, line, 'Links must follow `link <from> -> <to>` using valid identifiers.'));
      }
      return;
    }

    if (trimmed.startsWith('group ')) {
      const match = /^group\s+"([^"]+)"\s+([A-Za-z_][\w-]*(?:\s+[A-Za-z_][\w-]*)*)$/.exec(trimmed);
      if (!match) {
        diagnostics.push(createDiagnostic(index, line, 'Groups must specify a quoted name followed by one or more star identifiers.'));
      }
      return;
    }

    diagnostics.push(createDiagnostic(index, line, 'Unknown statement. Use `star`, `link`, or `group` at the start of the line.'));
  });

  connection.sendDiagnostics({ uri: document.uri, diagnostics });
}

function createDiagnostic(line: number, content: string, message: string): Diagnostic {
  const startCharacter = Math.max(content.search(/\S|$/), 0);
  return {
    severity: DiagnosticSeverity.Error,
    message,
    source: 'constellation-lsp',
    range: {
      start: { line, character: startCharacter },
      end: { line, character: content.length }
    }
  };
}

connection.listen();
