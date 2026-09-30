/* 逐卦统计：在 25 份真实正常日志上，每个卦误判多少次、靠哪条关键词。
   用途：把"哪些卦会误判"变成可测量的数字，而不是靠印象改词。
   运行： node _fp-stats.js */
const fs = require('fs'), path = require('path');
const { decodeLog } = require('./log-decode.js');
const GUA = require('./gua.json');
const RS = require('./real-signatures.js');
const NEW = new Set(RS.SIG.flatMap(s => s.kw.map(k => k.toLowerCase())));

const ROOT = 'E:\\我的世界\\.minecraft\\versions';
function walk(d, o) {
  let e = []; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch (x) { return o; }
  for (const x of e) { const p = path.join(d, x.name);
    if (x.isDirectory()) walk(p, o);
    else if (/^(crash-.*\.txt|latest\.log|debug\.log)$/i.test(x.name)) o.push(p); }
  return o;
}
const NORMAL = /Stopping!|Saving chunks|Saving worlds|Closing|Stopping server/i;
const files = walk(ROOT, []).filter(f => {
  const t = decodeLog(fs.readFileSync(f)).text;
  return t && t.length >= 8 && NORMAL.test(t);
});

const stat = new Map();
for (const f of files) {
  const text = decodeLog(fs.readFileSync(f)).text;
  for (const line of text.split(/\r?\n/)) {
    const low = line.toLowerCase();
    for (const g of GUA) {
      if (g.exclude && g.exclude.some(e => low.indexOf(e.toLowerCase()) !== -1)) continue;
      for (const k of g.kw) {
        if (low.indexOf(k.toLowerCase()) === -1) continue;
        const id = g.en + '\u0000' + k;
        if (!stat.has(id)) stat.set(id, { en: g.en, name: g.name.trim(), kw: k, n: 0, isNew: NEW.has(k.toLowerCase()), ex: line.trim().slice(0, 120) });
        stat.get(id).n++;
      }
    }
  }
}
const rows = [...stat.values()].sort((a, b) => b.n - a.n);
console.log('正常日志 ' + files.length + ' 份 —— 逐条关键词的误判次数（只看出现过的）\n');
for (const r of rows) {
  console.log(String(r.n).padStart(4) + ' 次  [' + r.name + '/' + r.en + ']' + (r.isNew ? '  <<本轮新增' : '') + '\n        词: ' + JSON.stringify(r.kw) + '\n        例: ' + r.ex);
}
console.log('\n合计 ' + rows.length + ' 条关键词在正常日志上误触发，累加 ' +
  rows.reduce((s, r) => s + r.n, 0) + ' 次');
console.log('其中本轮新增的: ' + rows.filter(r => r.isNew).length + ' 条');
