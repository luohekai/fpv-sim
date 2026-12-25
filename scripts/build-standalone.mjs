#!/usr/bin/env node
/**
 * Builds a single compact self-contained offline HTML file
 * (`dist/fpv-simulator-standalone.html`).
 *
 * Strips comments/excess whitespace from CSS and ES modules (preserving
 * strings, template literals, and regex literals), gzips `{ c: css[], m: modules }`
 * at level 9, attaches `fcu_campus.glb.gz` (separate gzipped base64 block so it
 * is never double-compressed), and emits a classic bootstrapper using
 * DecompressionStream('gzip') + Blob-URL importmap (UTF-8 safe for zh-TW UI).
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST_DIR, 'fpv-simulator-standalone.html');

const REGEX_PREV_KW = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'yield', 'await',
  'in', 'instanceof', 'new', 'of', 'else', 'do', 'export', 'default',
]);

const REGEX_PREV_PUNCT = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=', '==', '===', '!=', '!==',
  '<', '<=', '>', '>=', '+', '-', '*', '/', '%', '**', '&', '|', '^', '~', '!',
  '&&', '||', '??', '=>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '>>>',
]);

const TWO_CHAR_PUNCT = new Set([
  '?.', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '++', '--', '**',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>',
]);

const isIdentStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$' || c.charCodeAt(0) > 127;
const isIdentPart = (c) => isIdentStart(c) || (c >= '0' && c <= '9');
const isDigit = (c) => c >= '0' && c <= '9';

/**
 * Tokenizer-aware JS comment & redundant-whitespace stripper.
 * Preserves newlines where ASI could apply, strings, template literals, and regexes.
 */
function stripJs(src) {
  const len = src.length;
  let i = 0;
  let out = '';
  let lastSig = null;
  const tplStack = [];
  let braceDepth = 0;
  let pendingNewline = false;
  let pendingSpace = false;

  const canStartRegex = () => {
    if (!lastSig) return true;
    if (lastSig.type === 'word') return REGEX_PREV_KW.has(lastSig.value);
    if (lastSig.type === 'punct') {
      if (lastSig.value === ')' || lastSig.value === '++' || lastSig.value === '--') return false;
      if (lastSig.value === '}') return true;
      return REGEX_PREV_PUNCT.has(lastSig.value);
    }
    return false;
  };

  const flushGap = (nextFirstChar, nextType) => {
    if (pendingNewline) {
      out += '\n';
    } else if (pendingSpace) {
      const prevChar = out.length ? out[out.length - 1] : '';
      const needSpace =
        (isIdentPart(prevChar) && isIdentPart(nextFirstChar)) ||
        (isDigit(prevChar) && nextFirstChar === '.') ||
        (prevChar === nextFirstChar && '+-/<>!=&|?:*'.includes(prevChar)) ||
        (prevChar === '/' && nextFirstChar === '*') ||
        (prevChar === '<' && nextFirstChar === '!') ||
        (prevChar === '!' && nextFirstChar === '=') ||
        (nextType === 'word' && prevChar === '/');
      if (needSpace) out += ' ';
    }
    pendingNewline = false;
    pendingSpace = false;
  };

  const scanTemplateRest = () => {
    let chunk = '';
    while (i < len) {
      const ch = src[i];
      if (ch === '\\') { chunk += ch + (src[i + 1] ?? ''); i += 2; continue; }
      if (ch === '`') { chunk += ch; i++; out += chunk; lastSig = { type: 'val', value: '`' }; return; }
      if (ch === '$' && src[i + 1] === '{') {
        chunk += '${';
        i += 2;
        out += chunk;
        tplStack.push(braceDepth);
        braceDepth++;
        lastSig = { type: 'punct', value: '${' };
        return;
      }
      chunk += ch;
      i++;
    }
    out += chunk;
  };

  if (src.startsWith('#!')) {
    const nl = src.indexOf('\n');
    if (nl === -1) return src;
    out += src.slice(0, nl + 1);
    i = nl + 1;
  }

  while (i < len) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      pendingSpace = true;
      i++;
      continue;
    }
    if (ch === '\n') {
      if (out.length > 0) pendingNewline = true;
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < len && src[i] !== '\n') i++;
      if (out.length > 0) pendingNewline = true;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      let sawNl = false;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') sawNl = true;
        i++;
      }
      i += 2;
      if (sawNl && out.length > 0) pendingNewline = true;
      else pendingSpace = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      const start = i++;
      while (i < len) {
        const c = src[i];
        if (c === '\\') { i += 2; continue; }
        if (c === q) { i++; break; }
        i++;
      }
      flushGap(q, 'val');
      out += src.slice(start, i);
      lastSig = { type: 'val', value: q };
      continue;
    }
    if (ch === '`') {
      flushGap(ch, 'val');
      out += ch;
      i++;
      scanTemplateRest();
      continue;
    }
    if (ch === '/' && canStartRegex()) {
      const start = i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '\n') break;
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < len && isIdentPart(src[i])) i++;
          break;
        }
        i++;
      }
      flushGap('/', 'val');
      out += src.slice(start, i);
      lastSig = { type: 'val', value: '/' };
      continue;
    }
    if (ch === '{') {
      flushGap('{', 'punct');
      out += '{';
      braceDepth++;
      lastSig = { type: 'punct', value: '{' };
      i++;
      continue;
    }
    if (ch === '}') {
      pendingSpace = false;
      braceDepth = Math.max(0, braceDepth - 1);
      if (tplStack.length > 0 && tplStack[tplStack.length - 1] === braceDepth) {
        pendingNewline = false;
        tplStack.pop();
        out += '}';
        i++;
        scanTemplateRest();
        continue;
      }
      flushGap('}', 'punct');
      out += '}';
      lastSig = { type: 'punct', value: '}' };
      i++;
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < len && isIdentPart(src[i])) i++;
      const word = src.slice(start, i);
      flushGap(ch, 'word');
      out += word;
      lastSig = { type: 'word', value: word };
      continue;
    }
    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1] || ''))) {
      const start = i++;
      while (i < len && (isIdentPart(src[i]) || src[i] === '.')) i++;
      flushGap(ch, 'val');
      out += src.slice(start, i);
      lastSig = { type: 'val', value: '0' };
      continue;
    }
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    let p = ch;
    if (three === '...' || three === '===' || three === '!==' || three === '>>>') p = three;
    else if (TWO_CHAR_PUNCT.has(two)) p = two;
    flushGap(ch, 'punct');
    out += p;
    lastSig = { type: 'punct', value: p };
    i += p.length;
  }
  return out;
}

function minifyCss(css) {
  let out = '';
  let i = 0;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      i += 2;
      while (i < len && !(css[i] === '*' && css[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      const start = i++;
      while (i < len) {
        if (css[i] === '\\') { i += 2; continue; }
        if (css[i] === q) { i++; break; }
        i++;
      }
      out += css.slice(start, i);
      continue;
    }
    out += ch;
    i++;
  }
  return out
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function walkJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJs(full, out);
    } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
      out.push(full);
    }
  }
  return out;
}

function toPosixRel(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

function rewriteRelativeImports(code, dirPosix, prefix) {
  const resolveSpec = (spec) => {
    if (!spec.startsWith('./') && !spec.startsWith('../')) return spec;
    const resolved = path.posix.normalize(path.posix.join(dirPosix, spec));
    return `${prefix}${resolved}`;
  };

  let out = code.replace(
    /(\b(?:from|import)\s*)(['"])(\.\.?\/[^'"]+)\2/g,
    (match, kw, quote, spec) => `${kw}${quote}${resolveSpec(spec)}${quote}`,
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+)\2(\s*\))/g,
    (match, open, quote, spec, close) => `${open}${quote}${resolveSpec(spec)}${quote}${close}`,
  );
  return out;
}

function main() {
  const indexHtmlPath = path.join(ROOT, 'index.html');
  let html = fs.readFileSync(indexHtmlPath, 'utf8');

  // 1. Collect and minify local CSS stylesheets referenced in index.html
  const cssList = [];
  html = html.replace(
    /\s*<link\s+rel="stylesheet"\s+href="(\.\/styles\/[^"]+)"\s*\/?>/g,
    (match, href) => {
      const cssPath = path.resolve(ROOT, href);
      cssList.push(minifyCss(fs.readFileSync(cssPath, 'utf8')));
      return '';
    },
  );

  // 2. Collect Three.js, vendor/addons/, and every src/ module (stripped after import safe pass)
  const threeCode = fs.readFileSync(path.join(ROOT, 'vendor', 'three.module.min.js'), 'utf8');
  const modules = {
    three: threeCode,
  };

  const addonsDir = path.join(ROOT, 'vendor', 'addons');
  const addonFiles = fs.existsSync(addonsDir) ? walkJs(addonsDir).sort() : [];
  for (const absPath of addonFiles) {
    const addonRelPosix = path.relative(addonsDir, absPath).split(path.sep).join('/');
    const stripped = stripJs(fs.readFileSync(absPath, 'utf8'));
    modules[`three/addons/${addonRelPosix}`] = rewriteRelativeImports(stripped, path.posix.dirname(addonRelPosix), 'three/addons/');
  }

  const srcFiles = walkJs(path.join(ROOT, 'src')).sort();
  for (const absPath of srcFiles) {
    const relPosix = toPosixRel(absPath);
    const stripped = stripJs(fs.readFileSync(absPath, 'utf8'));
    modules[`@fpv/${relPosix}`] = rewriteRelativeImports(stripped, path.posix.dirname(relPosix), '@fpv/');
  }

  // 3. Compress code + CSS payload into one level-9 gzip block
  const pkgJson = Buffer.from(JSON.stringify({ c: cssList, m: modules }), 'utf8');
  const pkgGz = zlib.gzipSync(pkgJson, { level: 9 });
  const pkgGzB64 = pkgGz.toString('base64');

  // 4. Load or gzip assets/models/fcu_campus.glb(.gz) separately to avoid double-compression
  const glbGzPath = path.join(ROOT, 'assets', 'models', 'fcu_campus.glb.gz');
  const glbPath = path.join(ROOT, 'assets', 'models', 'fcu_campus.glb');
  let glbGzB64 = '';
  let glbInfo = 'no GLB';
  if (fs.existsSync(glbGzPath)) {
    const glbGzBuf = fs.readFileSync(glbGzPath);
    glbGzB64 = glbGzBuf.toString('base64');
    glbInfo = `GLB.gz ${(glbGzBuf.length / 1024).toFixed(1)} KB`;
  } else if (fs.existsSync(glbPath)) {
    const glbBuf = fs.readFileSync(glbPath);
    const glbGzBuf = zlib.gzipSync(glbBuf, { level: 9 });
    glbGzB64 = glbGzBuf.toString('base64');
    glbInfo = `GLB ${(glbBuf.length / 1024).toFixed(1)} -> ${(glbGzBuf.length / 1024).toFixed(1)} KB gz`;
  }

  // 5. Remove original importmap + module entrypoint, strip HTML comments/extra whitespace
  html = html.replace(/<script\s+type="importmap">[\s\S]*?<\/script>\s*/i, '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/^\s+/gm, '');

  const bootstrapScript =
    `<script type="text/plain" id="fpv-pkg">${pkgGzB64}</script>\n` +
    (glbGzB64 ? `<script type="text/plain" id="fpv-glb">${glbGzB64}</script>\n` : '') +
    `<script>(async()=>{` +
    `const b=s=>{const d=atob(s),a=new Uint8Array(d.length);for(let i=0;i<d.length;i++)a[i]=d.charCodeAt(i);return a;};` +
    `const glbEl=document.getElementById('fpv-glb');if(glbEl)window.__FPV_INLINE_GLB_GZ__=glbEl.textContent;` +
    `const st=new Blob([b(document.getElementById('fpv-pkg').textContent)]).stream().pipeThrough(new DecompressionStream('gzip'));` +
    `const pkg=JSON.parse(await new Response(st).text());` +
    `for(const css of pkg.c){const s=document.createElement('style');s.textContent=css;document.head.appendChild(s);}` +
    `const im={};for(const[k,v]of Object.entries(pkg.m))im[k]=URL.createObjectURL(new Blob([v],{type:'text/javascript'}));` +
    `const m=document.createElement('script');m.type='importmap';m.textContent=JSON.stringify({imports:im});document.head.appendChild(m);` +
    `const e=document.createElement('script');e.type='module';e.textContent="import '@fpv/src/main.js';";document.body.appendChild(e);` +
    `})();</script>`;

  html = html.replace(
    /<script\s+type="module"\s+src="\.\/src\/main\.js"><\/script>/,
    () => bootstrapScript,
  );

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, html, 'utf8');

  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(
    `Standalone HTML built: ${OUT_FILE} (${sizeKb} KB; ${srcFiles.length + addonFiles.length + 1} modules; code ${(pkgJson.length / 1024).toFixed(1)} -> ${(pkgGz.length / 1024).toFixed(1)} KB gz; ${glbInfo})`,
  );
}

main();
