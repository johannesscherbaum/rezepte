// Syntax-Check vor dem Image-Build: alle Backend-Dateien und die
// Inline-<script>-Blöcke der HTML-Seiten. Bricht bei einem Fehler ab.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '../../app');
let failed = 0;

function walk(dir, ext, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, ext, out);
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

for (const file of walk(path.join(root, 'backend'), '.js')) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    failed++;
    console.error(`FEHLER ${path.relative(root, file)}\n${e.stderr}`);
  }
}

for (const file of walk(path.join(root, 'frontend'), '.html')) {
  const html = fs.readFileSync(file, 'utf8');
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const line = html.slice(0, m.index).split('\n').length;
    try {
      new vm.Script(m[1], { filename: `${path.relative(root, file)} (Script ab Zeile ${line})` });
    } catch (e) {
      failed++;
      console.error(`FEHLER ${path.relative(root, file)}, Script ab Zeile ${line}: ${e.message}`);
    }
  }
}

if (failed) {
  console.error(`${failed} Datei(en) bzw. Script-Block(s) mit Syntaxfehler`);
  process.exit(1);
}
console.log('Syntax OK');
