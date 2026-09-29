/* ============================================================
   离线断卦：给一份 crash-*.txt，输出应用会断出的那一卦
   用途：应用界面之外快速核对；玩家崩了以后先看个结果
   用法： node diagnose-file.js <crash 文件路径>
   ⚠️ 走的还是 renderer.js 里的真实 diagnose()，不复制逻辑
   ============================================================ */
const fs = require('fs');
const path = require('path');

const p = process.argv[2];
if (!p) { console.error('用法： node diagnose-file.js <crash 文件路径>'); process.exit(1); }
if (!fs.existsSync(p)) { console.error('文件不存在：' + p); process.exit(1); }

const GUA = JSON.parse(fs.readFileSync(path.join(__dirname, 'gua.json'), 'utf8'));
const rd = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');

/* 括号配对提取（与 test-extreme.js 同一套），跳过字符串字面量 */
function balanced(src, open) {
  let d = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }   // 转义优先：正则里的 \[ \] 不配对
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      for (i++; i < src.length; i++) { if (src[i] === '\\') { i++; continue; } if (src[i] === q) break; }
      continue;
    }
    if (c === '{' || c === '[') d++;
    else if (c === '}' || c === ']') { d--; if (d === 0) return i + 1; }
  }
  throw new Error('括号未闭合');
}
function sliceFunc(name){
  const a = rd.indexOf('function ' + name);
  if(a < 0) throw new Error('renderer.js 里找不到 ' + name);
  const end = balanced(rd, rd.indexOf('{', a));
  const body = rd.slice(a, end);
  if(end - a < 80 || !body.trimEnd().endsWith('}'))
    throw new Error('切片器把 ' + name + ' 切短了——多半是函数里有"字符类嵌字面 ["的正则，改用 new RegExp 字符串写法');
  return body;
}
const diagnose = new Function('GUA', sliceFunc('diagnose') + '\nreturn diagnose;')(GUA);
const NOT_A_MOD_SRC = rd.match(/const NOT_A_MOD\s*=\s*\/[^\n]*?\/i;/)[0];
const findCulprit = new Function(NOT_A_MOD_SRC + '\n' + sliceFunc('findCulprit') + '\nreturn findCulprit;')();

const text = fs.readFileSync(p, 'utf8');
const hit = diagnose(text);

const cul = findCulprit(text);
console.log('──────── ' + path.basename(p) + ' ────────');
console.log('文件长度：' + text.length + ' 字符');

if (cul) {
  console.log('\n【元凶】' + (cul.name ? cul.name + '（' + cul.id + '）' : cul.id));
  if (cul.jar) console.log('文件：' + cul.jar);
  if (cul.mismatch === true) console.log('⚠ 版本不匹配：这个 jar 是给 ' + cul.jarVer + ' 的，你的游戏是 ' + cul.gameVer + ' —— 去下 ' + cul.gameVer + ' 版的。');
  else if (cul.mismatch === false) console.log('版本对得上，多半是它本身的 bug，或跟别的模组冲突。');
  console.log('证据：' + cul.ev);
  console.log('先动它：把 ' + cul.id + ' 移出 mods 文件夹，一次只动这一个。');
}

if (!hit) {
  console.log('\n✗ 无卦：这份记录里没有卦库认识的问题（' + GUA.length + ' 卦 / ' +
    GUA.reduce((s, g) => s + g.kw.length, 0) + ' 关键词都没命中）');
  console.log('  这就是应用里那句「这次没算出来」——属于语料还没覆盖，不是工具坏了。');
  process.exit(0);
}

const g = hit.g;
console.log('\n✓ 断出：' + g.name + '（卦位 ' + g.bz + ' / ' + (g.cat || '') + ' ' + (g.stars || '') + '）');
console.log('命中关键词 ' + hit.m.length + ' 个：' + hit.m.join('、'));
console.log('\n【判词】' + (g.po || ''));
if (g.title) console.log('【断语】' + g.title);
if (g.txt)   console.log('\n' + g.txt);
if (g.steps && g.steps.length) console.log('\n怎么办：\n' + g.steps.map((x, i) => '  ' + (i + 1) + '. ' + x).join('\n'));
