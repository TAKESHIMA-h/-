// 配る用の zip を作る。
//   node youtube-tangocho/tools/build.mjs
// → youtube-tangocho/dist/youtube-tangocho.zip
//    ├ START-HERE.html   … 手順書（コードのコピーボタン付き）
//    ├ extension/        … Chrome に読み込むフォルダ
//    └ Code.gs.txt       … スプレッドシートに貼るコード（予備）
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const out = path.join(dist, 'youtube-tangocho');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const code = fs.readFileSync(path.join(root, 'apps-script', 'Code.gs'), 'utf8');
const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const template = fs.readFileSync(path.join(root, 'guide', 'START-HERE.template.html'), 'utf8');
if (!template.includes('__CODE_GS__')) throw new Error('template placeholder missing');
fs.writeFileSync(path.join(out, 'START-HERE.html'), template.replace('__CODE_GS__', () => escaped));
fs.writeFileSync(path.join(out, 'Code.gs.txt'), code);
fs.cpSync(path.join(root, 'extension'), path.join(out, 'extension'), { recursive: true });

execFileSync('zip', ['-r', '-q', '-X', 'youtube-tangocho.zip', 'youtube-tangocho'], { cwd: dist });
console.log('wrote', path.join(dist, 'youtube-tangocho.zip'));
