// Names authors write after a code fence that highlight.js does not know.
const aliases = {
  duckdb: 'sql', mysql: 'sql', mariadb: 'sql', sqlite: 'sql', sqlite3: 'sql', tsql: 'sql', mssql: 'sql',
  plsql: 'sql', oracle: 'sql', hive: 'sql', hiveql: 'sql', sparksql: 'sql', clickhouse: 'sql',
  bigquery: 'sql', snowflake: 'sql', presto: 'sql', trino: 'sql', doris: 'sql', starrocks: 'sql',
  vue: 'xml', svelte: 'xml', xhtml: 'xml', json5: 'json', jsonl: 'json', ndjson: 'json',
  'shell-session': 'shell', terminal: 'shell', ps1: 'powershell', pwsh: 'powershell',
  conf: 'ini', env: 'ini', dotenv: 'ini', gitignore: 'plaintext', emacs: 'lisp', elisp: 'lisp',
  py3: 'python', python3: 'python', node: 'javascript', mjs: 'javascript', cjs: 'javascript',
  hcl: 'ini', terraform: 'ini', tf: 'ini', k8s: 'yaml', dockercompose: 'yaml',
};

const plainNames = new Set(['text', 'txt', 'plain', 'plaintext', 'markdown', 'md', 'prompt', 'output', 'log',
  'console-output', 'csv', 'tsv', 'ascii', 'diagram', 'mermaid', 'plantuml', 'rst', 'org', 'none']);

export const isPlainLanguage = (name) => plainNames.has((name || '').replace(/^\{?\.?|\}$/g, '').toLowerCase());

/** Boxes, arrows and trees drawn with characters. */
export function isTextDiagram(code) {
  if (/[\u2500-\u257f]{2,}|[\u250c-\u254b]/.test(code)) return true;
  if (/^[ \t]*\+[-=]{3,}\+/m.test(code)) return true;
  if (/^[ \t]*[|│][ \t]*$/m.test(code) && /^[ \t]*(?:v|V|▼|↓|\^)[ \t]*$/m.test(code)) return true;
  return (code.match(/[-=]{2,}>|<[-=]{2,}/g) || []).length >= 2 && !/[;{}]/.test(code);
}

// Auto-detection guesses badly on short blocks, so only clear signs count.
const signatures = [
  ['json', (code) => /^\s*[[{]/.test(code) && (() => { try { JSON.parse(code); return true; } catch { return false; } })()],
  ['xml', (code) => /^\s*<(?:!doctype|\?xml|[a-z][\w-]*)[\s>]/i.test(code) && /<\/[a-z][\w-]*>|\/>/i.test(code)],
  ['sql', (code) => /^\s*(?:--[^\n]*\n\s*)*(?:select|with|insert\s+into|update|delete\s+from|create\s+(?:table|view|index)|alter\s+table|drop\s+table)\b/i.test(code)
    && /\b(?:from|into|set|table|view|index|as)\b/i.test(code)],
  ['python', (code) => /^(?:def |class \w+.*:|from [\w.]+ import |import [\w.]+$|if __name__)/m.test(code) && !/[{};]\s*$/m.test(code)],
  ['javascript', (code) => /\b(?:const|let|var)\s+[\w{[]+\s*=/.test(code) || /\bfunction\s+\w*\s*\(|=>\s*[{(]|console\.log\(/.test(code)],
  ['bash', (code) => /^#!.*\b(?:ba|z)?sh\b/m.test(code) || /^(?:\$ )?(?:npm|npx|pnpm|yarn|pip3?|git|cd|sudo|curl|docker|brew|apt|python3?|node)\s+\S/m.test(code)],
  ['css', (code) => /^[.#]?[\w-]+[^{\n]*\{\s*\n?\s*[\w-]+\s*:[^;{}]+;/m.test(code)],
  ['yaml', (code) => {
    const lines = code.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'));
    return lines.length >= 2 && lines.every((line) => /^\s*(?:- )?[\w-]+:(?:\s|$)|^\s*- \S/.test(line)) && lines.some((line) => line.includes(':'));
  }],
];

/** The grammar to highlight with, or '' to leave the block plain. */
export function resolveCodeLanguage(name, code, isKnown) {
  const label = (name || '').replace(/^\{?\.?|\}$/g, '').toLowerCase();
  if (isPlainLanguage(label)) return '';
  let mapped = Object.hasOwn(aliases, label) ? aliases[label] : label;
  if (mapped === 'plaintext') return '';
  // The shell-session grammar only colours lines that start with a prompt.
  if (mapped === 'shell' && !/^\s*[$#%>] /m.test(code)) mapped = 'bash';
  if (mapped && isKnown(mapped)) return mapped;
  if (isTextDiagram(code)) return '';
  return signatures.find(([, matches]) => matches(code))?.[0] || '';
}
