// Checks the web app's Turkish dictionaries (client/src/i18n/tr/*.ts) against the texts the code
// passes to t(): lists texts without a translation, translations nobody uses, texts translated in
// two dictionaries, and translations whose {placeholders} differ from the English text.
//
//   node scripts/check-translations.mjs            report; exit code 1 when a text is missing
//   node scripts/check-translations.mjs --unused   also list translations nobody uses
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'client', 'src');
const dictionaryFolder = join(source, 'i18n', 'tr');

function files(folder) {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const parse = (path) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const literal = (node) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);

// ─── Dictionaries ───
const translations = new Map(); // English → { turkish, file }
const duplicates = [];
for (const path of files(dictionaryFolder)) {
  const file = relative(root, path);
  parse(path).forEachChild(function visit(node) {
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      const key = ts.isIdentifier(node.name) ? node.name.text : literal(node.name);
      const value = literal(node.initializer);
      if (key !== undefined && value !== undefined) {
        if (translations.has(key)) duplicates.push(`${key}  (${translations.get(key).file}, ${file})`);
        else translations.set(key, { turkish: value, file });
      }
    }
    node.forEachChild(visit);
  });
}

// ─── t('…') calls ───
const used = new Map(); // English → first place
const dynamic = [];
for (const path of files(source)) {
  if (path.startsWith(dictionaryFolder)) continue;
  const file = parse(path);
  file.forEachChild(function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && node.arguments.length > 0) {
      const text = literal(node.arguments[0]);
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      const place = `${relative(root, path)}:${line + 1}`;
      if (text === undefined) dynamic.push(place);
      else if (!used.has(text)) used.set(text, place);
    }
    node.forEachChild(visit);
  });
}

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
const missing = [...used].filter(([text]) => !translations.has(text));
const mismatched = [...used].filter(([text]) => translations.has(text) && placeholders(text) !== placeholders(translations.get(text).turkish));
const unused = [...translations.keys()].filter((text) => !used.has(text));

const section = (title, lines) => {
  if (lines.length === 0) return;
  console.log(`\n${title} (${lines.length}):`);
  for (const line of lines) console.log(`  ${line}`);
};
section('Missing Turkish translations', missing.map(([text, place]) => `${JSON.stringify(text)}  ${place}`));
section('Placeholders differ', mismatched.map(([text, place]) => `${JSON.stringify(text)} → ${JSON.stringify(translations.get(text).turkish)}  ${place}`));
section('Translated twice', duplicates);
section('t() with a computed text (cannot be translated)', dynamic);
if (process.argv.includes('--unused')) section('Not used by the code', unused.map((text) => JSON.stringify(text)));
console.log(`\n${used.size} texts in t(), ${translations.size} translations, ${missing.length} missing, ${unused.length} unused.`);
process.exit(missing.length > 0 || mismatched.length > 0 ? 1 : 0);
