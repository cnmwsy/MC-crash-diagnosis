/* ============================================================
   real-corpus-check.js · 用玩家机器上的真实日志验证新匹配器
   ------------------------------------------------------------
   为什么必须做这一步：test-signatures.js 里的正反样本都是我自己写的，
   写得再对也只是"我以为的真实"。真正能证伪的只有玩家本机的日志。

   已知事实（不重新推断，来自前几轮对语料的清点）：
     32 个实例 / 22 份日志
     真正崩过的只有 2 个：
       沉浸战斗4.2-fix8  GBK   NullPointerException / Mixin 类
       远梦之棺           UTF-8  epicfight 连接失败
     其余 20 份是正常退出（Stopping! / Saving worlds）

   所以判定标准是明确的：
     崩过的 2 个 → 必须命中（漏诊 = 产品没用）
     正常的 20 个 → 必须不命中（误判 = 玩家被误导）

   运行： node real-corpus-check.js
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { decodeLog } = require('./log-decode.js');
const M = require('./match-gua.js');
const GUA = require('./gua.json');

const ROOT = path.join('E:\\我的世界\\.minecraft\\versions');
if (!fs.existsSync(ROOT)) {
  console.log('找不到语料目录（玩家机器上才有）：' + ROOT);
  console.log('这一步必须在本机跑，换台机器结果不作数。');
  process.exit(2);
}

function walk(dir, out) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/^(crash-.*\.txt|latest\.log|debug\.log)$/i.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(ROOT, []).sort();

/* 已知的真崩溃实例（见文件头）。允许中文路径，所以按目录名包含匹配。 */
const CRASHY = ['沉浸战斗4.2-fix8', '远梦之棺'];

let nCrashHit = 0, nCrashMiss = 0, nNormalClean = 0, nNormalDirty = 0, nUnknown = 0;
const misses = [], dirties = [], unknown = [];

for (const f of files) {
  let text, enc;
  try {
    const r = decodeLog(fs.readFileSync(f));   // 返回 {text, encoding}，不是字符串
    text = r.text; enc = r.encoding;
  } catch (e) { continue; }
  if (!text || text.length < 8) continue;

  const rel = path.relative(ROOT, f);
  const inst = rel.split(path.sep)[0];
  const hits = M.diagnose(text, GUA) || [];
  const tag = hits.length ? hits.map(h => h.g.name.trim() + '(' + h.g.en + ')').join(' + ') : '（无）';
  const isCrashY = CRASHY.some(c => inst.indexOf(c) !== -1);
  const encTag = enc === 'gbk' ? ' [GBK]' : (enc === 'unknown' ? ' [解码失败]' : '');

  if (isCrashY) {
    if (hits.length) { nCrashHit++; console.log('  [真崩溃] ' + rel + encTag + '\n            -> ' + tag); }
    else { nCrashMiss++; misses.push(rel + encTag); console.log('  [真崩溃] ' + rel + encTag + '\n            -> 漏诊！'); }
  } else if (/Stopping!|Saving chunks|Saving worlds|Closing|Stopping server/i.test(text)) {
    // 明确是正常退出的日志
    if (hits.length) { nNormalDirty++; dirties.push(rel + encTag + '  -> ' + tag); console.log('  [正常退出] ' + rel + encTag + '\n            -> 误判！' + tag); }
    else { nNormalClean++; }
  } else {
    nUnknown++;
    unknown.push(rel + encTag + '  -> ' + tag);
  }
}

console.log('\n' + '-'.repeat(58));
console.log('日志总数: ' + files.length);
console.log('真崩溃实例 : 命中 ' + nCrashHit + ' / 漏诊 ' + nCrashMiss);
console.log('正常退出   : 干净 ' + nNormalClean + ' / 误判 ' + nNormalDirty);
console.log('无法判定   : ' + nUnknown + '（既没退出标志也不在已知崩溃名单里）');

if (misses.length) { console.log('\n漏诊:'); misses.forEach(m => console.log('  ! ' + m)); }
if (dirties.length) { console.log('\n误判:'); dirties.forEach(d => console.log('  ! ' + d)); }
if (unknown.length) { console.log('\n待人工确认（需要看一眼是不是真崩了）:'); unknown.forEach(u => console.log('  ? ' + u)); }

process.exit(nCrashMiss || nNormalDirty ? 1 : 0);
