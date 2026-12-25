import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const REQUIRED_COPY_ENTRIES = ['index.html', 'styles', 'src', 'vendor', 'assets'];

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'yield',
  'await',
  'in',
  'instanceof',
  'new',
  'of',
  'else',
  'do',
  'export',
  'default',
]);

const REGEX_PREV_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '=',
  '==',
  '===',
  '!=',
  '!==',
  '<',
  '<=',
  '>',
  '>=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '**',
  '&',
  '|',
  '^',
  '~',
  '!',
  '&&',
  '||',
  '??',
  '=>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '<<',
  '>>',
  '>>>',
]);

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$' || ch.charCodeAt(0) > 127;
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function decodeStringLiteral(raw) {
  let out = '';
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length - 1) break;
    const next = raw[i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === 'v') out += '\v';
    else if (next === '0') out += '\0';
    else if (next === '\n' || next === '\r') {
      if (next === '\r' && raw[i + 1] === '\n') i++;
    } else if (next === 'x' && i + 2 < raw.length - 1) {
      const hex = raw.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 2;
      } else {
        out += next;
      }
    } else if (next === 'u') {
      if (raw[i + 1] === '{') {
        const end = raw.indexOf('}', i + 2);
        if (end !== -1) {
          const cp = parseInt(raw.slice(i + 2, end), 16);
          if (!Number.isNaN(cp)) {
            out += String.fromCodePoint(cp);
            i = end;
            continue;
          }
        }
      } else if (i + 4 < raw.length - 1) {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
          continue;
        }
      }
      out += next;
    } else {
      out += next;
    }
  }
  return out;
}

/**
 * Tokenizes ES module source while stripping comments, template bodies, and regex literals.
 * Tracks top-level brace depth so import/export declarations are only matched accurately.
 */
function tokenizeJS(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  // Stack of brace depths for active `${ ... }` interpolations inside template literals.
  const templateBraceStack = [];
  let braceDepth = 0;

  function lastSignificant() {
    return tokens.length > 0 ? tokens[tokens.length - 1] : null;
  }

  function canStartRegex() {
    const prev = lastSignificant();
    if (!prev) return true;
    if (prev.type === 'word') return REGEX_PREV_KEYWORDS.has(prev.value);
    if (prev.type === 'punct') {
      if (prev.value === ')') return false; // Simplified; regex after `if (x) /a/` is rare in ESM exports.
      if (prev.value === '++' || prev.value === '--') return false;
      if (prev.value === '}') return true;
      return REGEX_PREV_PUNCT.has(prev.value);
    }
    return false;
  }

  function scanTemplateRest() {
    // Assumes opening `` ` `` or closing `}` of `${ ... }` was just consumed.
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (ch === '\n') {
        line++;
        i++;
        continue;
      }
      if (ch === '`') {
        i++;
        tokens.push({ type: 'template', value: '', line, braceDepth });
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        templateBraceStack.push(braceDepth);
        braceDepth++;
        tokens.push({ type: 'punct', value: '${', line, braceDepth: braceDepth - 1 });
        return;
      }
      i++;
    }
  }

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }

    // Comments
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }

    // Hashbang
    if (i === 0 && ch === '#' && source[i + 1] === '!') {
      while (i < len && source[i] !== '\n') i++;
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      const startLine = line;
      i++;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          if (source[i + 1] === '\n') line++;
          else if (source[i + 1] === '\r' && source[i + 2] === '\n') {
            line++;
            i++;
          }
          i += 2;
          continue;
        }
        if (c === '\n') line++;
        if (c === quote) {
          i++;
          break;
        }
        i++;
      }
      tokens.push({
        type: 'string',
        value: decodeStringLiteral(source.slice(start, i)),
        line: startLine,
        braceDepth,
      });
      continue;
    }

    // Template literals
    if (ch === '`') {
      i++;
      scanTemplateRest();
      continue;
    }

    // Regex literal
    if (ch === '/' && canStartRegex()) {
      const startLine = line;
      i++;
      let inCharClass = false;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          if (source[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (c === '\n') {
          line++;
          i++;
          break;
        }
        if (c === '[') inCharClass = true;
        else if (c === ']') inCharClass = false;
        else if (c === '/' && !inCharClass) {
          i++;
          while (i < len && isIdentPart(source[i])) i++;
          break;
        }
        i++;
      }
      tokens.push({ type: 'regex', value: '', line: startLine, braceDepth });
      continue;
    }

    // Braces (including template interpolation resume)
    if (ch === '{') {
      tokens.push({ type: 'punct', value: '{', line, braceDepth });
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      if (templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === braceDepth) {
        templateBraceStack.pop();
        i++;
        scanTemplateRest();
        continue;
      }
      tokens.push({ type: 'punct', value: '}', line, braceDepth });
      i++;
      continue;
    }

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(source[i])) i++;
      tokens.push({ type: 'word', value: source.slice(start, i), line, braceDepth });
      continue;
    }

    // Numbers
    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1] || ''))) {
      const start = i;
      i++;
      while (i < len && (isIdentPart(source[i]) || source[i] === '.')) i++;
      tokens.push({ type: 'number', value: source.slice(start, i), line, braceDepth });
      continue;
    }

    // Multi-char punctuators
    const three = source.slice(i, i + 3);
    if (three === '...' || three === '===' || three === '!==' || three === '>>>') {
      tokens.push({ type: 'punct', value: three, line, braceDepth });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '?.' ||
      two === '=>' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '++' ||
      two === '--' ||
      two === '**' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%=' ||
      two === '&=' ||
      two === '|=' ||
      two === '^=' ||
      two === '<<' ||
      two === '>>'
    ) {
      tokens.push({ type: 'punct', value: two, line, braceDepth });
      i += 2;
      continue;
    }

    // Single-char punctuator
    tokens.push({ type: 'punct', value: ch, line, braceDepth });
    i++;
  }

  return tokens;
}

/**
 * Extracts bound identifier names from a JS binding pattern starting at tokens[idx].
 * Supports identifiers, `{ a, b: c = expr, ...rest }`, and `[a, b = expr, ...rest]`.
 */
function parseBindingPattern(tokens, idx, outNames) {
  const tok = tokens[idx];
  if (!tok) return idx;

  if (tok.type === 'word') {
    outNames.push(tok.value);
    return idx + 1;
  }

  if (tok.type === 'punct' && tok.value === '{') {
    idx++;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (t.type === 'punct' && t.value === '}') return idx + 1;
      if (t.type === 'punct' && t.value === ',') {
        idx++;
        continue;
      }
      if (t.type === 'punct' && t.value === '...') {
        idx = parseBindingPattern(tokens, idx + 1, outNames);
        continue;
      }
      // Computed property key: `[expr]: pattern`
      if (t.type === 'punct' && t.value === '[') {
        idx = skipBalanced(tokens, idx, '[', ']');
        if (tokens[idx]?.value === ':') {
          idx = parseBindingPattern(tokens, idx + 1, outNames);
        }
      } else if (t.type === 'word' || t.type === 'string' || t.type === 'number') {
        const keyToken = t;
        idx++;
        if (tokens[idx]?.value === ':') {
          idx = parseBindingPattern(tokens, idx + 1, outNames);
        } else if (keyToken.type === 'word') {
          outNames.push(keyToken.value);
        }
      } else {
        idx++;
        continue;
      }
      // Skip optional default initializer `= expr`
      if (tokens[idx]?.value === '=') {
        idx = skipExpressionUntil(tokens, idx + 1, new Set([',', '}']));
      }
    }
    return idx;
  }

  if (tok.type === 'punct' && tok.value === '[') {
    idx++;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (t.type === 'punct' && t.value === ']') return idx + 1;
      if (t.type === 'punct' && t.value === ',') {
        idx++;
        continue;
      }
      if (t.type === 'punct' && t.value === '...') {
        idx = parseBindingPattern(tokens, idx + 1, outNames);
        continue;
      }
      idx = parseBindingPattern(tokens, idx, outNames);
      if (tokens[idx]?.value === '=') {
        idx = skipExpressionUntil(tokens, idx + 1, new Set([',', ']']));
      }
    }
    return idx;
  }

  return idx;
}

function skipBalanced(tokens, idx, openVal, closeVal) {
  let depth = 0;
  while (idx < tokens.length) {
    const v = tokens[idx].value;
    if (tokens[idx].type === 'punct') {
      if (v === openVal) depth++;
      else if (v === closeVal) {
        depth--;
        if (depth === 0) return idx + 1;
      }
    }
    idx++;
  }
  return idx;
}

function skipExpressionUntil(tokens, idx, stopPunct) {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t.type === 'punct') {
      if (paren === 0 && bracket === 0 && brace === 0 && stopPunct.has(t.value)) {
        return idx;
      }
      if (t.value === '(') paren++;
      else if (t.value === ')') paren = Math.max(0, paren - 1);
      else if (t.value === '[') bracket++;
      else if (t.value === ']') bracket = Math.max(0, bracket - 1);
      else if (t.value === '{' || t.value === '${') brace++;
      else if (t.value === '}') brace = Math.max(0, brace - 1);
    }
    idx++;
  }
  return idx;
}

function skipInitializerUntilCommaOrSemicolon(tokens, idx) {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  while (idx < tokens.length) {
    const t = tokens[idx];
    const prev = idx > 0 ? tokens[idx - 1] : null;
    const isMember = prev && prev.type === 'punct' && (prev.value === '.' || prev.value === '?.');
    if (paren === 0 && bracket === 0 && brace === 0) {
      if (t.type === 'punct' && (t.value === ',' || t.value === ';')) return idx;
      // Handle semicolon-less files where another top-level `export` starts immediately after an initializer.
      if (t.type === 'word' && t.value === 'export' && !isMember) return idx;
    }
    if (t.type === 'punct') {
      if (t.value === '(') paren++;
      else if (t.value === ')') paren = Math.max(0, paren - 1);
      else if (t.value === '[') bracket++;
      else if (t.value === ']') bracket = Math.max(0, bracket - 1);
      else if (t.value === '{' || t.value === '${') brace++;
      else if (t.value === '}') brace = Math.max(0, brace - 1);
    }
    idx++;
  }
  return idx;
}

function parseNamedList(tokens, openIdx) {
  const entries = [];
  let idx = openIdx + 1;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t.type === 'punct' && t.value === '}') {
      return { entries, endIdx: idx + 1 };
    }
    if (t.type === 'punct' && t.value === ',') {
      idx++;
      continue;
    }
    if (t.type === 'word' || t.type === 'string') {
      const first = t.value;
      const line = t.line;
      idx++;
      if (tokens[idx]?.type === 'word' && tokens[idx].value === 'as' && tokens[idx + 1]) {
        const second = tokens[idx + 1].value;
        entries.push({ first, second, line });
        idx += 2;
      } else {
        entries.push({ first, second: first, line });
      }
      continue;
    }
    idx++;
  }
  return { entries, endIdx: idx };
}

function parseModuleInfo(source) {
  const tokens = tokenizeJS(source);
  const imports = [];
  const exports = new Set();
  const reExports = [];
  const starReExports = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const isMemberAccess = prev && prev.type === 'punct' && (prev.value === '.' || prev.value === '?.');

    // Dynamic import('./spec')
    if (
      tok.type === 'word' &&
      tok.value === 'import' &&
      !isMemberAccess &&
      tokens[i + 1]?.type === 'punct' &&
      tokens[i + 1].value === '(' &&
      tokens[i + 2]?.type === 'string' &&
      tokens[i + 3]?.type === 'punct' &&
      tokens[i + 3].value === ')'
    ) {
      imports.push({
        specifier: tokens[i + 2].value,
        names: [],
        line: tok.line,
        dynamic: true,
      });
      continue;
    }

    if (tok.braceDepth !== 0 || tok.type !== 'word' || isMemberAccess) {
      continue;
    }

    // Static import declarations
    if (tok.value === 'import') {
      const next = tokens[i + 1];
      if (!next) continue;
      // Side-effect: import './foo.js'
      if (next.type === 'string') {
        imports.push({ specifier: next.value, names: [], line: tok.line, dynamic: false });
        i++;
        continue;
      }
      if (next.type === 'punct' && (next.value === '.' || next.value === '(')) {
        // import.meta or dynamic import handled above
        continue;
      }

      const names = [];
      let j = i + 1;
      // Optional default import
      if (tokens[j]?.type === 'word' && tokens[j].value !== 'from') {
        names.push('default');
        j++;
        if (tokens[j]?.type === 'punct' && tokens[j].value === ',') {
          j++;
        }
      }
      // Optional namespace import `* as ns`
      if (tokens[j]?.type === 'punct' && tokens[j].value === '*') {
        j++;
        if (tokens[j]?.type === 'word' && tokens[j].value === 'as') j += 2;
      } else if (tokens[j]?.type === 'punct' && tokens[j].value === '{') {
        const parsed = parseNamedList(tokens, j);
        for (const entry of parsed.entries) {
          names.push(entry.first);
        }
        j = parsed.endIdx;
      }

      if (tokens[j]?.type === 'word' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
        imports.push({ specifier: tokens[j + 1].value, names, line: tok.line, dynamic: false });
        i = j + 1;
      }
      continue;
    }

    // Static export declarations
    if (tok.value === 'export') {
      const next = tokens[i + 1];
      if (!next) continue;

      if (next.type === 'word' && next.value === 'default') {
        exports.add('default');
        i++;
        continue;
      }

      if (next.type === 'punct' && next.value === '*') {
        let j = i + 2;
        if (tokens[j]?.type === 'word' && tokens[j].value === 'as' && tokens[j + 1]) {
          const nsName = tokens[j + 1].value;
          j += 2;
          if (tokens[j]?.type === 'word' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
            exports.add(nsName);
            reExports.push({ specifier: tokens[j + 1].value, names: [], line: tok.line });
            i = j + 1;
          }
        } else if (tokens[j]?.type === 'word' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
          starReExports.push({ specifier: tokens[j + 1].value, line: tok.line });
          i = j + 1;
        }
        continue;
      }

      if (next.type === 'punct' && next.value === '{') {
        const parsed = parseNamedList(tokens, i + 1);
        let j = parsed.endIdx;
        if (tokens[j]?.type === 'word' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
          const specifier = tokens[j + 1].value;
          const neededFromTarget = [];
          for (const entry of parsed.entries) {
            exports.add(entry.second);
            neededFromTarget.push(entry.first);
          }
          reExports.push({ specifier, names: neededFromTarget, line: tok.line });
          i = j + 1;
        } else {
          for (const entry of parsed.entries) {
            exports.add(entry.second);
          }
          i = j - 1;
        }
        continue;
      }

      if (next.type === 'word' && (next.value === 'const' || next.value === 'let' || next.value === 'var')) {
        let j = i + 2;
        while (j < tokens.length) {
          const bound = [];
          const afterPattern = parseBindingPattern(tokens, j, bound);
          for (const name of bound) exports.add(name);
          j = afterPattern;
          if (tokens[j]?.type === 'punct' && tokens[j].value === '=') {
            j = skipInitializerUntilCommaOrSemicolon(tokens, j + 1);
          }
          if (tokens[j]?.type === 'punct' && tokens[j].value === ',') {
            j++;
            continue;
          }
          break;
        }
        i = Math.max(i, j - 1);
        continue;
      }

      if (next.type === 'word' && next.value === 'async' && tokens[i + 2]?.type === 'word' && tokens[i + 2].value === 'function') {
        let j = i + 3;
        if (tokens[j]?.type === 'punct' && tokens[j].value === '*') j++;
        if (tokens[j]?.type === 'word') exports.add(tokens[j].value);
        i = j;
        continue;
      }

      if (next.type === 'word' && next.value === 'function') {
        let j = i + 2;
        if (tokens[j]?.type === 'punct' && tokens[j].value === '*') j++;
        if (tokens[j]?.type === 'word') exports.add(tokens[j].value);
        i = j;
        continue;
      }

      if (next.type === 'word' && next.value === 'class') {
        if (tokens[i + 2]?.type === 'word') exports.add(tokens[i + 2].value);
        i += 2;
        continue;
      }
    }
  }

  return { imports, exports, reExports, starReExports };
}

function collectFiles(dirPath, exts) {
  const result = [];
  if (!fs.existsSync(dirPath)) return result;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      result.push(...collectFiles(full, exts));
    } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
      result.push(full);
    }
  }
  return result.sort();
}

function stripQueryAndHash(specifier) {
  const idxQ = specifier.indexOf('?');
  const idxH = specifier.indexOf('#');
  let end = specifier.length;
  if (idxQ !== -1 && idxQ < end) end = idxQ;
  if (idxH !== -1 && idxH < end) end = idxH;
  return specifier.slice(0, end);
}

function isLocalSpecifier(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/');
}

function resolveLocalPath(baseDir, specifier) {
  const clean = stripQueryAndHash(specifier);
  if (clean.startsWith('/')) {
    return path.resolve(ROOT, clean.replace(/^\/+/, ''));
  }
  return path.resolve(baseDir, clean);
}

function parseImportMap(indexHtmlPath) {
  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  const scriptRegex = /<script\b[^>]*\btype\s*=\s*(?:"importmap"|'importmap'|importmap)[^>]*>([\s\S]*?)<\/script>/gi;
  const matches = [...html.matchAll(scriptRegex)];
  if (matches.length === 0) {
    return { imports: {}, errors: ['index.html: missing <script type="importmap"> block'] };
  }
  if (matches.length > 1) {
    return { imports: {}, errors: ['index.html: found multiple <script type="importmap"> blocks'] };
  }

  let parsed;
  try {
    parsed = JSON.parse(matches[0][1]);
  } catch (err) {
    return { imports: {}, errors: [`index.html: invalid importmap JSON (${err.message})`] };
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.imports || typeof parsed.imports !== 'object' || Array.isArray(parsed.imports)) {
    return { imports: {}, errors: ['index.html: importmap must contain an "imports" object'] };
  }

  const errors = [];
  for (const [key, value] of Object.entries(parsed.imports)) {
    if (typeof value !== 'string' || !value.trim()) {
      errors.push(`index.html: importmap entry "${key}" must map to a non-empty string`);
      continue;
    }
    if (isLocalSpecifier(value)) {
      const target = resolveLocalPath(ROOT, value);
      if (!target.startsWith(ROOT + path.sep) && target !== ROOT) {
        errors.push(`index.html: importmap entry "${key}" -> "${value}" escapes project root`);
      } else if (!fs.existsSync(target)) {
        errors.push(`index.html: importmap entry "${key}" -> "${value}" does not exist (${path.relative(ROOT, target)})`);
      }
    }
  }

  if (!Object.hasOwn(parsed.imports, 'three')) {
    errors.push('index.html: importmap is missing required "three" mapping');
  } else if (isLocalSpecifier(parsed.imports.three)) {
    const threePath = resolveLocalPath(ROOT, parsed.imports.three);
    if (!fs.existsSync(threePath) || !fs.statSync(threePath).isFile()) {
      errors.push(`index.html: importmap "three" target is missing or not a file: ${parsed.imports.three}`);
    }
  }

  return { imports: parsed.imports, errors };
}

function resolveModuleSpecifier(fromFile, specifier, importMap) {
  if (isLocalSpecifier(specifier)) {
    return { resolved: resolveLocalPath(path.dirname(fromFile), specifier), isLocal: true };
  }
  if (Object.hasOwn(importMap, specifier)) {
    const mapped = importMap[specifier];
    if (isLocalSpecifier(mapped)) {
      return { resolved: resolveLocalPath(ROOT, mapped), isLocal: true };
    }
    return { resolved: null, isLocal: false, external: mapped };
  }
  // Longest trailing-slash prefix match per importmap specification
  let bestPrefix = '';
  for (const key of Object.keys(importMap)) {
    if (key.endsWith('/') && specifier.startsWith(key) && key.length > bestPrefix.length) {
      bestPrefix = key;
    }
  }
  if (bestPrefix) {
    const mapped = importMap[bestPrefix];
    if (isLocalSpecifier(mapped)) {
      const suffix = specifier.slice(bestPrefix.length);
      return { resolved: resolveLocalPath(ROOT, mapped + suffix), isLocal: true };
    }
    return { resolved: null, isLocal: false, external: mapped };
  }
  return { resolved: null, isLocal: false, unmapped: true };
}

function rel(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function main() {
  const errors = [];

  // 1. Validate required project entries exist before building dist/.
  for (const entry of REQUIRED_COPY_ENTRIES) {
    const srcPath = path.join(ROOT, entry);
    if (!fs.existsSync(srcPath)) {
      errors.push(`Missing required build entry: ${entry}`);
    }
  }
  if (errors.length > 0) {
    reportErrors(errors);
    process.exit(1);
  }

  // 2. Clean and recreate dist/, copying static assets.
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  for (const entry of REQUIRED_COPY_ENTRIES) {
    fs.cpSync(path.join(ROOT, entry), path.join(DIST, entry), { recursive: true });
  }

  // 3. Validate index.html importmap.
  const indexHtmlPath = path.join(ROOT, 'index.html');
  const { imports: importMap, errors: importMapErrors } = parseImportMap(indexHtmlPath);
  errors.push(...importMapErrors);

  // 4. Parse modules and resolve export tables with cycle-safe star re-exports.
  const moduleCache = new Map();
  function getModuleInfo(filePath) {
    if (!moduleCache.has(filePath)) {
      const source = fs.readFileSync(filePath, 'utf8');
      moduleCache.set(filePath, parseModuleInfo(source));
    }
    return moduleCache.get(filePath);
  }

  const resolvedExportCache = new Map();
  function getAllExports(filePath, visiting = new Set()) {
    if (resolvedExportCache.has(filePath)) return resolvedExportCache.get(filePath);
    if (visiting.has(filePath)) return new Set();
    visiting.add(filePath);

    const info = getModuleInfo(filePath);
    const all = new Set(info.exports);
    for (const star of info.starReExports) {
      const target = resolveModuleSpecifier(filePath, star.specifier, importMap);
      if (target.resolved && fs.existsSync(target.resolved) && fs.statSync(target.resolved).isFile()) {
        for (const name of getAllExports(target.resolved, visiting)) {
          if (name !== 'default') all.add(name);
        }
      }
    }

    visiting.delete(filePath);
    // Only cache when computed at top level so partial cycle visits don't poison cache.
    if (visiting.size === 0) {
      resolvedExportCache.set(filePath, all);
    }
    return all;
  }

  const srcFiles = collectFiles(path.join(ROOT, 'src'), new Set(['.js', '.mjs']));
  for (const file of srcFiles) {
    const info = getModuleInfo(file);
    const checks = [
      ...info.imports.map((imp) => ({ kind: imp.dynamic ? 'dynamic import' : 'import', ...imp })),
      ...info.reExports.map((re) => ({ kind: 're-export', ...re })),
      ...info.starReExports.map((st) => ({ kind: 'export *', specifier: st.specifier, names: [], line: st.line })),
    ];

    for (const check of checks) {
      const isRelative = isLocalSpecifier(check.specifier);
      const isThree = check.specifier === 'three' || check.specifier.startsWith('three/');
      const isMapped = Object.hasOwn(importMap, check.specifier) ||
        Object.keys(importMap).some((k) => k.endsWith('/') && check.specifier.startsWith(k));

      if (!isRelative && !isThree && !isMapped) {
        errors.push(`${rel(file)}:${check.line}: bare specifier "${check.specifier}" is not mapped in index.html importmap`);
        continue;
      }

      const target = resolveModuleSpecifier(file, check.specifier, importMap);
      if (target.unmapped) {
        errors.push(`${rel(file)}:${check.line}: unmapped specifier "${check.specifier}"`);
        continue;
      }
      if (!target.isLocal) {
        // Non-local importmap URL; skip filesystem existence check.
        continue;
      }

      if (!target.resolved.startsWith(ROOT + path.sep)) {
        errors.push(`${rel(file)}:${check.line}: ${check.kind} "${check.specifier}" escapes project root`);
        continue;
      }

      if (!fs.existsSync(target.resolved) || !fs.statSync(target.resolved).isFile()) {
        errors.push(`${rel(file)}:${check.line}: missing target file for ${check.kind} "${check.specifier}" (resolved to ${rel(target.resolved)})`);
        continue;
      }

      if (check.names && check.names.length > 0) {
        const targetExports = getAllExports(target.resolved);
        for (const name of check.names) {
          if (!targetExports.has(name)) {
            errors.push(
              `${rel(file)}:${check.line}: missing export "${name}" in "${rel(target.resolved)}" (via ${check.kind} "${check.specifier}")`
            );
          }
        }
      }
    }
  }

  // 5. Verify vendor/addons/ relative imports resolve cleanly.
  const addonFiles = collectFiles(path.join(ROOT, 'vendor', 'addons'), new Set(['.js', '.mjs']));
  for (const file of addonFiles) {
    const info = getModuleInfo(file);
    for (const imp of info.imports) {
      if (!isLocalSpecifier(imp.specifier)) continue;
      const target = resolveModuleSpecifier(file, imp.specifier, importMap);
      if (!target.resolved || !fs.existsSync(target.resolved) || !fs.statSync(target.resolved).isFile()) {
        errors.push(`${rel(file)}:${imp.line}: missing addon target "${imp.specifier}"`);
      }
    }
  }

  // 6. Verify copied files and model assets exist in dist/.
  for (const entry of REQUIRED_COPY_ENTRIES) {
    if (!fs.existsSync(path.join(DIST, entry))) {
      errors.push(`Build output missing expected entry: dist/${entry}`);
    }
  }
  const copiedModels = [];
  for (const name of ['fcu_campus.glb', 'fcu_campus.glb.gz']) {
    const srcModel = path.join(ROOT, 'assets', 'models', name);
    const dstModel = path.join(DIST, 'assets', 'models', name);
    if (fs.existsSync(srcModel)) {
      if (!fs.existsSync(dstModel)) {
        errors.push(`Build output missing expected model asset: dist/assets/models/${name}`);
      } else {
        copiedModels.push(`${name} (${(fs.statSync(dstModel).size / 1024).toFixed(1)} KB)`);
      }
    }
  }

  if (errors.length > 0) {
    reportErrors(errors);
    process.exit(1);
  }

  const modelNote = copiedModels.length ? `; models: ${copiedModels.join(', ')}` : '';
  console.log(`Build succeeded: dist/ created and validated (${srcFiles.length} src + ${addonFiles.length} addon module(s) checked${modelNote}).`);
}

function reportErrors(errors) {
  console.error(`Build failed with ${errors.length} error(s):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
}

main();
