/* ============================================================
   add-sig.js · 把 real-signatures.js 的补丁并进 gua.json
   ------------------------------------------------------------
   幂等：重复跑不会重复添加、不会改变顺序、不会产生重复词。
   跑之前自动备份到 gua.json.bak，跑完打印前后差异对账。

   为什么不是手工改 gua.json：
     关键词是有出处和等级的，混进 145 条关键词里就没人知道哪条是查证来的、
     哪条是实测来的。这个脚本让"来源"和"词"始终绑在一起。

   运行： node add-sig.js            （应用）
        node add-sig.js --dry       （只看会改什么，不写盘）
   ============================================================ */
const fs = require('fs');
const path = require('path');
const RS = require('./real-signatures.js');
const F = path.join(__dirname, 'gua.json');
const DRY = process.argv.includes('--dry');

const GUA = JSON.parse(fs.readFileSync(F, 'utf8'));
const before = { n: GUA.length, kw: GUA.reduce((s, g) => s + g.kw.length, 0) };

let addedKw = 0, skippedKw = 0, addedEx = 0, removedKw = 0, missGua = [];

/* ---- 1. 加关键词 + 加 exclude ---- */
RS.SIG.forEach(s => {
  const t = GUA.find(g => g.en === s.gua);
  if (!t) { missGua.push(s.gua + ' (' + s.id + ')'); return; }
  s.kw.forEach(k => {
    if (t.kw.some(y => y.toLowerCase() === k.toLowerCase())) { skippedKw++; return; }
    t.kw.push(k); addedKw++;
  });
  if (s.exclude) s.exclude.forEach(e => {
    t.exclude = t.exclude || [];
    if (t.exclude.includes(e)) return;
    t.exclude.push(e); addedEx++;
  });
});

/* ---- 2. 应用已证实的删词/排除修复 ----
   ⚠️ 按 en 匹配会命中**所有**同名 en 的卦。gua.json 里 en 不唯一
   （WORLD DATA = 埋骨 + 尘垢），只改第一个会让规则静悄悄失效
   —— `Chunk loading` 的删除规则就栽在这里，写了等于没写。
   需要精确到单卦时，规则里带 guaName。 */
const targets = f => GUA.filter(g =>
  g.en === f.gua && (!f.guaName || g.name.trim() === f.guaName.trim()));

RS.FIXES.concat(RS.PRECISION).forEach(f => {
  const ts = targets(f);
  if (!ts.length) { missGua.push((f.guaName ? f.gua + '/' + f.guaName : f.gua)); return; }
  for (const t of ts) {
    (f.removeKw || []).forEach(r => {
      const n = t.kw.length;
      t.kw = t.kw.filter(k => k.toLowerCase() !== r.toLowerCase());
      if (t.kw.length < n) removedKw++;
    });
    (f.exclude || []).forEach(e => {
      t.exclude = t.exclude || [];
      if (t.exclude.includes(e)) return;
      t.exclude.push(e); addedEx++;
    });
  }
});

/* ---- 3. 对账：任何一个补丁没落地 / 任何一条词重复，都不许静默通过 ---- */
const all = GUA.flatMap(g => g.kw.map(k => k.toLowerCase()));
const dup = all.filter((k, i) => all.indexOf(k) !== i);
if (missGua.length) console.log('! 没找到的卦: ' + missGua.join(', '));
if (dup.length) { console.log('! 跨卦重复词: ' + [...new Set(dup)].join(', ')); process.exit(1); }
RS.SIG.forEach(s => {
  const t = GUA.find(g => g.en === s.gua);
  if (!t) return;
  const left = s.kw.filter(k => !t.kw.some(y => y.toLowerCase() === k.toLowerCase()));
  if (left.length) { console.log('! 没并进去: ' + s.id + ' -> ' + left.join(', ')); process.exit(1); }
});
RS.FIXES.concat(RS.PRECISION).forEach(f => {
  for (const t of targets(f)) {
    (f.removeKw || []).forEach(r => {
      if (t.kw.some(k => k.toLowerCase() === r.toLowerCase())) {
        console.log('! 该删的词还在: ' + t.name.trim() + '/' + t.en + ' -> ' + r); process.exit(1);
      }
    });
    /* 把卦删空 = 这一卦彻底没用了，必须让人知道而不是静悄悄消失 */
    if (t.kw.length === 0) { console.log('! 卦被删空了: ' + t.name.trim() + '/' + t.en); process.exit(1); }
  }
});

if (DRY) { console.log('[dry] 未写盘'); }
else {
  const BAK = F + '.bak';
  if (!fs.existsSync(BAK)) fs.copyFileSync(F, BAK);
  fs.writeFileSync(F, JSON.stringify(GUA, null, 2), 'utf8');
  console.log('备份: ' + path.basename(BAK));
}

const after = { n: GUA.length, kw: GUA.reduce((s, g) => s + g.kw.length, 0) };
console.log('关键词 ' + before.kw + ' -> ' + after.kw +
            '  (+' + addedKw + ' 新增 / -' + removedKw + ' 删除 / ' + skippedKw + ' 已存在跳过)');
console.log('exclude 规则 +' + addedEx + ' 条');
console.log('卦数 ' + before.n + ' -> ' + after.n + '（本补丁不新建卦）');
const withEx = GUA.filter(g => g.exclude && g.exclude.length);
console.log('带行级排除的卦: ' + withEx.map(g => g.name.trim() + '(' + g.exclude.length + ')').join(', '));
