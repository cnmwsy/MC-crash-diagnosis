/* ============================================================
   test-divine.js · 六爻推演内核测试
   node test-divine.js
   目标：把"卦算得对不对"锁死，防止以后改表改错。
   ============================================================ */
const D = require('./divine.js');

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); }
}
function group(t) { console.log('\n【' + t + '】'); }

/* 防假通过：表抽不出来就直接退出 */
if (!D.TRI || D.TRI.length !== 8) { console.error('FATAL 八卦表不是 8 条，测试无效'); process.exit(1); }
if (!D.HEX || D.HEX.length !== 64) { console.error('FATAL 六十四卦表不是 64 条，测试无效'); process.exit(1); }

/* ───────────────────────── 一、八卦基本对应 ───────────────────────── */
group('一、八卦：先天数 ↔ 三爻');
D.TRI.forEach(t => {
  const b = D.bitsOf(t.num);
  ok(t.name + ' 卦符 ' + t.sym + ' 存在', !!t.sym);
  ok(t.name + ' bits=' + b.join(''), b.length === 3 && b.every(x => x === 0 || x === 1));
});
/* 先天数必须与二进制互补（8-n），这是"7÷8余7→艮"能成立的前提 */
ok('先天数与二进制互补 bits = 8-num', D.TRI.every(t => {
  const v = (D.bitsOf(t.num)[0] << 2) | (D.bitsOf(t.num)[1] << 1) | D.bitsOf(t.num)[2];
  return v === 8 - t.num;
}));
ok('乾=111', D.bitsOf(1).join('') === '111');
ok('兑=110', D.bitsOf(2).join('') === '110');
ok('离=101', D.bitsOf(3).join('') === '101');
ok('震=100', D.bitsOf(4).join('') === '100');
ok('巽=011', D.bitsOf(5).join('') === '011');
ok('坎=010', D.bitsOf(6).join('') === '010');
ok('艮=001', D.bitsOf(7).join('') === '001');
ok('坤=000', D.bitsOf(8).join('') === '000');
ok('卦符无重复', new Set(D.TRI.map(t => t.sym)).size === 8);

/* ───────────────────── 二、用户给的例子必须成立 ───────────────────── */
group('二、需求里的例子：7→艮、19÷8余3→离、山火贲');
ok('7÷8余7 → 7', 7 % 8 === 7);
ok('余7 → 艮卦(山)', D.triOf('gen').num === 7 && D.triOf('gen').nat === '山');
ok('19÷8余3 → 3', 19 % 8 === 3);
ok('余3 → 离卦(火)', D.triOf('li').num === 3 && D.triOf('li').nat === '火');
const ben = D.hexOf('gen', 'li');                      // 上艮下离
ok('上艮下离 = 山火贲', ben.name === '山火贲', ben.name);
ok('山火贲 是第 22 卦', ben.order === 22, '实为第' + ben.order);
/* 六爻：下离(阳阴阳) + 上艮(阴阴阳) */
ok('山火贲 六爻 = 101001', D.linesOf('gen', 'li').join('') === '101001',
   D.linesOf('gen', 'li').join(''));
/* 用户例子里"19÷6余1 → 初爻动"，初爻就是下卦第一爻 */
ok('19÷6余1', 19 % 6 === 1);
/* 初爻是下卦最下面那条。下离☲=阳阴阳，初爻翻成阴 → 阴阴阳 = 艮☶ */
const bianLines = D.flipLine(D.linesOf('gen', 'li'), 0);
const bk = D.keysOf(bianLines);
ok('初爻(阳)翻成阴后，下卦由离变艮', bk.lowerKey === 'gen', bk.lowerKey);
ok('变卦 = 艮为山', D.hexOf(bk.upperKey, bk.lowerKey).name === '艮为山',
   D.hexOf(bk.upperKey, bk.lowerKey).name);
ok('变卦 ≠ 本卦', D.hexOf(bk.upperKey, bk.lowerKey).name !== '山火贲');
ok('艮为山是第 52 卦', D.hexOf(bk.upperKey, bk.lowerKey).order === 52);

/* ─────────────────── 三、六十四卦表完整性 ─────────────────── */
group('三、六十四卦表');
let covered = new Set();
D.HEX.forEach(h => { covered.add(h[0] + '|' + h[1]); });
ok('64 组上下卦全不重复', covered.size === 64, '实为 ' + covered.size);
let allU = new Set(D.HEX.map(h => h[0]));
let allL = new Set(D.HEX.map(h => h[1]));
ok('8 个上卦全覆盖', allU.size === 8, [...allU].join(','));
ok('8 个下卦全覆盖', allL.size === 8, [...allL].join(','));

/* 每一组都必须能查到名字，且卦序 1..64 不重不漏 */
let orders = [];
D.TRI.forEach(u => D.TRI.forEach(l => {
  let h;
  try { h = D.hexOf(u.key, l.key); }
  catch (e) { ok('查不到 ' + u.key + '/' + l.key, false); return; }
  if (!h || !h.name) { ok('缺卦名 ' + u.key + '/' + l.key, false); return; }
  orders.push(h.order);
}));
ok('64 卦名齐全', orders.length === 64, '实为 ' + orders.length);
ok('卦序 1..64 不重不漏',
   new Set(orders).size === 64 && Math.min(...orders) === 1 && Math.max(...orders) === 64);
/* 卦名不重复 */
let names = D.HEX.map(h => D.NAME[h[2]]);
ok('64 个卦名互不重复', new Set(names).size === 64,
   [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].join(','));

/* 与《序卦传》抽样核对（易错的几个） */
const SPOT = [
  ['gen','li','山火贲',22], ['kan','li','水火既济',63], ['li','kan','火水未济',64],
  ['zhen','kan','雷水解',40], ['kan','zhen','水雷屯',3], ['qian','gen','天山遁',33],
  ['gen','xun','山风蛊',18], ['xun','dui','风泽中孚',61], ['zhen','gen','雷山小过',62],
  ['dui','li','泽火革',49], ['li','xun','火风鼎',50], ['kan','dui','水泽节',60],
  ['kun','dui','地泽临',19], ['li','gen','火山旅',56], ['kun','li','地火明夷',36]
];
SPOT.forEach(([u, l, n, o]) => {
  const h = D.hexOf(u, l);
  ok('序卦传 ' + n, h.name === n && h.order === o, h.name + '/' + h.order);
});
/* 八个纯卦 */
[['qian','qian','乾为天'],['kun','kun','坤为地'],['zhen','zhen','震为雷'],
 ['xun','xun','巽为风'],['kan','kan','坎为水'],['li','li','离为火'],
 ['gen','gen','艮为山'],['dui','dui','兑为泽']].forEach(([u, l, n]) => {
  ok('纯卦 ' + n, D.hexOf(u, l).name === n);
});

/* ─────────────────── 四、六爻与变卦规则 ─────────────────── */
group('四、六爻翻转规则');
ok('六爻长度恒为 6', D.TRI.every(u => D.TRI.every(l => D.linesOf(u.key, l.key).length === 6)));
ok('纯卦六爻全阳（全阳只有乾）',
   D.TRI.filter(t => D.linesOf(t.key, t.key).every(x => x === 1)).map(t => t.name).join() === '乾');
ok('纯卦六爻全阴（全阴只有坤）',
   D.TRI.filter(t => D.linesOf(t.key, t.key).every(x => x === 0)).map(t => t.name).join() === '坤');
ok('六爻还原上下卦', D.TRI.every(u => D.TRI.every(l => {
  const bk = D.keysOf(D.linesOf(u.key, l.key));
  return bk.upperKey === u.key && bk.lowerKey === l.key;
})));
ok('翻一爻必改变一爻', D.TRI.every(u => D.TRI.every(l => {
  const lines = D.linesOf(u.key, l.key);
  return [0,1,2,3,4,5].every(p => {
    const f = D.flipLine(lines, p);
    return f.filter((x, i) => x !== lines[i]).length === 1;
  });
})));
ok('翻两爻等于翻两爻（可逆）', (() => {
  const lines = D.linesOf('gen', 'li');
  return D.flipLine(D.flipLine(lines, 2), 2).join('') === lines.join('');
})());
ok('变卦六爻与本卦只差一动爻', D.TRI.every(u => D.TRI.every(l => {
  const lines = D.linesOf(u.key, l.key);
  const f = D.flipLine(lines, 3);
  return f.filter((x, i) => x !== lines[i]).length === 1;
})));

/* ─────────────────── 五、起卦输出的合法性 ─────────────────── */
group('五、cast() 连续 500 次都必须合法');
let bad = [], seen = new Set();
for (let i = 0; i < 500; i++) {
  const c = D.cast();
  const reasons = [];
  if (!(c.upper.num >= 1 && c.upper.num <= 8)) reasons.push('上卦先天数越界 ' + c.upper.num);
  if (!(c.lower.num >= 1 && c.lower.num <= 8)) reasons.push('下卦先天数越界 ' + c.lower.num);
  if (c.upper.remainder !== c.upper.dividend % 8) reasons.push('上卦余数算错');
  if (c.lower.remainder !== c.lower.dividend % 8) reasons.push('下卦余数算错');
  if (c.move.remainder !== c.move.dividend % 6) reasons.push('动爻余数算错');
  if (!(c.move.idx >= 0 && c.move.idx <= 5)) reasons.push('动爻位越界');
  const realR = c.upper.dividend % 8 || 8;
  if (c.upper.num !== realR) reasons.push('余0未记满数');
  if (c.upper.tri.name !== D.triOf(D.TRI.filter(t => t.num === c.upper.num)[0].key).name)
    reasons.push('上卦数→卦对不上');
  /* 本卦必须等于 hexOf(上,下) */
  if (c.ben.name !== D.hexOf(c.upper.tri.key, c.lower.tri.key).name) reasons.push('本卦算错');
  if (c.ben.lines.join('') !== D.linesOf(c.upper.tri.key, c.lower.tri.key).join('')) reasons.push('本卦六爻错');
  /* 变卦必须等于翻动爻后的卦 */
  const exp = D.flipLine(c.ben.lines, c.move.idx);
  if (c.bian.lines.join('') !== exp.join('')) reasons.push('变卦六爻错');
  if (c.bian.name !== D.hexOf(D.keysOf(exp).upperKey, D.keysOf(exp).lowerKey).name) reasons.push('变卦名错');
  if (c.bian.name === c.ben.name) reasons.push('变卦与本卦相同');
  if (reasons.length) { bad.push(i + ': ' + reasons.join(' / ')); if (bad.length > 3) break; }
  seen.add(c.ben.name);
}
ok('500 次起卦全部合法', bad.length === 0, bad.join(' | '));
ok('本卦覆盖多种（不是固定卦）', seen.size > 20, '只出现 ' + seen.size + ' 种');

/* 随机性：连续两次大概率不同（需求明确要"每次随机"） */
let diff = 0;
for (let i = 0; i < 40; i++) {
  const a = D.cast(), b = D.cast();
  if (a.ben.name !== b.ben.name || a.bian.name !== b.bian.name) diff++;
}
ok('两次起卦多数不同（随机演出）', diff > 30, '40 次里只有 ' + diff + ' 次不同');

/* ─────────────────── 六、爻位名 ─────────────────── */
group('六、爻位');
ok('爻位名 初二三四五上', D.YAO.join('') === '初二三四五上');
ok('动爻 0..5 都能取到名字', [0,1,2,3,4,5].every(i => !!D.YAO[i]));

/* ─────────────────── 报告 ─────────────────── */
console.log('\n' + '─'.repeat(46));
if (fail) {
  console.log('失败明细：');
  failures.forEach(f => console.log('  ✗ ' + f));
}
console.log(`────────── ${pass} 通过 / ${fail} 失败 ──────────`);
process.exit(fail ? 1 : 0);
