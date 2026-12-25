#!/usr/bin/env node
/**
 * Builds a single self-contained offline HTML file (`dist/fpv-simulator-standalone.html`)
 * by inlining all CSS stylesheets and base64-encoding vendor/three.module.min.js + all src/
 * ES modules into an inline importmap with data: URLs so it opens directly via file:// in Chrome.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST_DIR, 'fpv-simulator-standalone.html');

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

function rewriteModuleImports(code, relPosixPath) {
  const dirPosix = path.posix.dirname(relPosixPath);
  const resolveSpec = (spec) => {
    if (!spec.startsWith('./') && !spec.startsWith('../')) return spec;
    const resolved = path.posix.normalize(path.posix.join(dirPosix, spec));
    return `@fpv/${resolved}`;
  };

  // Rewrite static `from './...'` and side-effect `import './...'`
  let out = code.replace(
    /(\b(?:from|import)\s*)(['"])(\.\.?\/[^'"]+)\2/g,
    (match, prefix, quote, spec) => `${prefix}${quote}${resolveSpec(spec)}${quote}`,
  );

  // Rewrite dynamic `import('./...')`
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+)\2(\s*\))/g,
    (match, open, quote, spec, close) => `${open}${quote}${resolveSpec(spec)}${quote}${close}`,
  );

  return out;
}

function rewriteAddonImports(code, addonRelPosix) {
  const dirPosix = path.posix.dirname(addonRelPosix);
  const resolveSpec = (spec) => {
    if (!spec.startsWith('./') && !spec.startsWith('../')) return spec;
    const resolved = path.posix.normalize(path.posix.join(dirPosix, spec));
    return `three/addons/${resolved}`;
  };

  // Rewrite static `from './...'` and side-effect `import './...'`
  let out = code.replace(
    /(\b(?:from|import)\s*)(['"])(\.\.?\/[^'"]+)\2/g,
    (match, prefix, quote, spec) => `${prefix}${quote}${resolveSpec(spec)}${quote}`,
  );

  // Rewrite dynamic `import('./...')`
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+)\2(\s*\))/g,
    (match, open, quote, spec, close) => `${open}${quote}${resolveSpec(spec)}${quote}${close}`,
  );

  return out;
}

function main() {
  const indexHtmlPath = path.join(ROOT, 'index.html');
  let html = fs.readFileSync(indexHtmlPath, 'utf8');

  // 1. Inline all local CSS stylesheets referenced in index.html
  html = html.replace(
    /<link\s+rel="stylesheet"\s+href="(\.\/styles\/[^"]+)"\s*\/?>/g,
    (match, href) => {
      const cssPath = path.resolve(ROOT, href);
      const css = fs.readFileSync(cssPath, 'utf8');
      return `<style data-inlined="${href}">\n${css}\n</style>`;
    },
  );

  // 2. Build inline importmap with data:text/javascript;base64,... for Three.js, vendor/addons/, and every src/ module
  const threePath = path.join(ROOT, 'vendor', 'three.module.min.js');
  const threeCode = fs.readFileSync(threePath, 'utf8');
  const imports = {
    three: `data:text/javascript;base64,${Buffer.from(threeCode, 'utf8').toString('base64')}`,
  };

  const addonsDir = path.join(ROOT, 'vendor', 'addons');
  const addonFiles = fs.existsSync(addonsDir) ? walkJs(addonsDir).sort() : [];
  for (const absPath of addonFiles) {
    const addonRelPosix = path.relative(addonsDir, absPath).split(path.sep).join('/');
    const rawCode = fs.readFileSync(absPath, 'utf8');
    const rewritten = rewriteAddonImports(rawCode, addonRelPosix);
    imports[`three/addons/${addonRelPosix}`] = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  }

  const srcFiles = walkJs(path.join(ROOT, 'src')).sort();
  for (const absPath of srcFiles) {
    const relPosix = toPosixRel(absPath);
    const rawCode = fs.readFileSync(absPath, 'utf8');
    const rewritten = rewriteModuleImports(rawCode, relPosix);
    imports[`@fpv/${relPosix}`] = `data:text/javascript;base64,${Buffer.from(rewritten, 'utf8').toString('base64')}`;
  }

  const importMapJson = JSON.stringify({ imports });
  const importMapTag = `<script type="importmap">\n${importMapJson}\n</script>`;

  // Replace existing importmap
  html = html.replace(
    /<script\s+type="importmap">[\s\S]*?<\/script>/,
    () => importMapTag,
  );

  // 3. Inline assets/models/fcu_campus.glb as base64 if present so file:// loads offline with zero CORS/fetch errors
  const glbPath = path.join(ROOT, 'assets', 'models', 'fcu_campus.glb');
  let inlineGlbTag = '';
  let glbInfo = 'no GLB';
  if (fs.existsSync(glbPath)) {
    const glbBuf = fs.readFileSync(glbPath);
    const glbBase64 = glbBuf.toString('base64');
    inlineGlbTag = `<script>window.__FPV_INLINE_GLB__ = "${glbBase64}";</script>\n`;
    glbInfo = `GLB ${(glbBuf.length / 1024).toFixed(1)} KB inlined`;
  }

  // Replace module entrypoint
  html = html.replace(
    /<script\s+type="module"\s+src="\.\/src\/main\.js"><\/script>/,
    () => `${inlineGlbTag}<script type="module">\nimport '@fpv/src/main.js';\n</script>`,
  );

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, html, 'utf8');

  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Standalone HTML built: ${OUT_FILE} (${sizeKb} KB, ${srcFiles.length + addonFiles.length + 1} modules inlined, ${glbInfo})`);
}

main();
