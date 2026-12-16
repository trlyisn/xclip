export type TokenKind =
  | 'keyword'
  | 'string'
  | 'number'
  | 'comment'
  | 'type'
  | 'fn'
  | 'prop'
  | 'punct'
  | 'plain';

export interface SyntaxToken {
  kind: TokenKind;
  text: string;
}

const KEYWORDS_BY_LANG: Record<string, Set<string>> = {
  ts: new Set([
    'import', 'export', 'from', 'default', 'const', 'let', 'var', 'function', 'return',
    'async', 'await', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue',
    'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'implements', 'interface',
    'type', 'enum', 'readonly', 'private', 'public', 'protected', 'as', 'in', 'of', 'typeof',
    'keyof', 'true', 'false', 'null', 'undefined', 'void',
  ]),
  js: new Set([
    'import', 'export', 'from', 'default', 'const', 'let', 'var', 'function', 'return',
    'async', 'await', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue',
    'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'in', 'of', 'typeof',
    'true', 'false', 'null', 'undefined',
  ]),
  py: new Set([
    'def', 'class', 'import', 'from', 'as', 'return', 'if', 'elif', 'else', 'for', 'in',
    'while', 'try', 'except', 'finally', 'with', 'async', 'await', 'yield', 'lambda',
    'pass', 'break', 'continue', 'raise', 'not', 'and', 'or', 'is', 'True', 'False', 'None',
  ]),
  swift: new Set([
    'import', 'struct', 'class', 'enum', 'protocol', 'extension', 'func', 'let', 'var',
    'return', 'if', 'else', 'guard', 'switch', 'case', 'default', 'for', 'in', 'while',
    'try', 'catch', 'throw', 'throws', 'async', 'await', 'private', 'public', 'internal',
    'final', 'static', 'override', 'self', 'Self', 'true', 'false', 'nil',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
    'CREATE', 'TABLE', 'INDEX', 'ALTER', 'DROP', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON',
    'GROUP', 'BY', 'ORDER', 'LIMIT', 'OFFSET', 'AND', 'OR', 'NOT', 'NULL', 'PRIMARY', 'KEY',
    'AS', 'DISTINCT', 'COUNT', 'EXISTS', 'IF',
    'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete',
    'create', 'table', 'join', 'on', 'order', 'by', 'limit', 'and', 'or', 'not', 'null', 'as',
  ]),
  bash: new Set([
    'if', 'then', 'else', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac', 'export',
    'local', 'return', 'echo', 'cd', 'ls', 'git', 'npm', 'npx', 'curl', 'docker', 'sudo',
  ]),
  json: new Set(['true', 'false', 'null']),
  css: new Set(['@import', '@media', '@keyframes', '@layer', 'important', 'var', 'calc']),
  html: new Set(['doctype', 'html', 'head', 'body', 'div', 'span', 'section', 'button', 'script']),
};

const MASTER_TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|--[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|@[a-zA-Z_-]+|\b[A-Z][A-Za-z0-9_]*\b|\b[a-zA-Z_$][A-Za-z0-9_$]*\b|[{}()[\].,:;+\-*/%=<>!&|?~]+)/g;

export function tokenizeCode(code: string, lang?: string | null): SyntaxToken[] {
  const normalized = (lang ?? 'ts').toLowerCase();
  const keywords = KEYWORDS_BY_LANG[normalized] ?? KEYWORDS_BY_LANG.ts;
  const isJson = normalized === 'json';
  const isHashComment = normalized === 'py' || normalized === 'bash';
  const isSqlComment = normalized === 'sql';

  const tokens: SyntaxToken[] = [];
  let lastIndex = 0;

  MASTER_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = MASTER_TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: code.slice(lastIndex, match.index) });
    }

    const text = match[0];
    let kind: TokenKind = 'plain';

    if (
      text.startsWith('//') ||
      text.startsWith('/*') ||
      (isHashComment && text.startsWith('#')) ||
      (isSqlComment && text.startsWith('--'))
    ) {
      kind = 'comment';
    } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith('`')) {
      const rest = code.slice(match.index + text.length);
      kind = isJson && /^\s*:/.test(rest) ? 'prop' : 'string';
    } else if (/^(?:0x[0-9a-fA-F]+|\d)/.test(text)) {
      kind = 'number';
    } else if (keywords.has(text)) {
      kind = 'keyword';
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(text)) {
      kind = 'type';
    } else if (/^[a-zA-Z_$]/.test(text)) {
      const nextChar = code[match.index + text.length];
      kind = nextChar === '(' ? 'fn' : 'plain';
    } else if (/^[{}()[\].,:;+\-*/%=<>!&|?~]+$/.test(text)) {
      kind = 'punct';
    }

    tokens.push({ kind, text });
    lastIndex = match.index + text.length;
  }

  if (lastIndex < code.length) {
    tokens.push({ kind: 'plain', text: code.slice(lastIndex) });
  }

  return tokens;
}

export function formatLanguageLabel(lang?: string | null): string {
  switch ((lang ?? '').toLowerCase()) {
    case 'ts':
      return 'TypeScript';
    case 'js':
      return 'JavaScript';
    case 'py':
      return 'Python';
    case 'swift':
      return 'Swift';
    case 'sql':
      return 'SQL';
    case 'json':
      return 'JSON';
    case 'bash':
      return 'Shell';
    case 'html':
      return 'HTML';
    case 'css':
      return 'CSS';
    default:
      return 'Code';
  }
}
