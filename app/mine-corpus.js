/* ============================================================
   语料对账：把河豚文档里每条「关键词」块拉出来，跟现有卦库逐条比
   目的：找出还能扩出哪些卦
   运行： node mine-corpus.js
   ============================================================ */
const fs = require('fs');
const path = require('path');

const GUA = JSON.parse(fs.readFileSync(path.join(__dirname, 'gua.json'), 'utf8'));
const have = new Set();
GUA.forEach(g => g.kw.forEach(k => have.add(k.toLowerCase().trim())));

const dir = 'E:/MC崩溃诊断App/语料';
const files = ['client_vanilla.md', 'client_system.md', 'client_mods.md'];

/* 覆盖判定必须用「子串」语义 —— 断卦是 low.includes(kw)，
   所以只要 语料关键词 含有 卦库关键词，就算命中。
   （语料写 "Maybe try ... resourcepack?" 带问号、卦库不带，一样能命中） */
function coveredBy(k){
  const K = k.toLowerCase().trim();
  if (have.has(K)) return true;
  for (const h of have) if (K.includes(h)) return true;   // 语料更长，卦库是它的子串
  return false;
}

let total = 0, covered = 0;
const miss = [];

/* 按行扫，遇到 H2/H3 开新块。这样不会被正则里的 $ 坑到。 */
for (const f of files) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
  let title = null, body = [];
  const flush = () => {
    if (!title) return;
    const km = body.join('\n').match(/关键词[：:]?\s*\r?\n\s*```\r?\n([\s\S]*?)```/);
    if (!km) return;
    total++;
    // 语料关键词块里常有 // 注释行，那些不是关键词
    const kws = km[1].split('\n')
      .map(s => s.trim()).filter(Boolean)
      .filter(s => !s.startsWith('//'));
    const hit = kws.filter(coveredBy);
    if (kws.length && hit.length === kws.length) covered++;
    else miss.push({ file: f, title, kws, hit });
  };
  for (const line of lines) {
    const h = line.match(/^(#{2,3})\s+(.+?)\s*$/);
    if (h) { flush(); title = h[2].trim(); body = []; }
    else if (title) body.push(line);
  }
  flush();
}

console.log('语料可挖条目 : ' + total);
console.log('已完全覆盖   : ' + covered);
console.log('尚有缺口     : ' + miss.length);
console.log('\n════════ 尚未覆盖的条目 ════════');

miss.forEach((x, i) => {
  console.log('\n[' + (i + 1) + '] ' + x.title + '   (' + x.file + ')');
  x.kws.forEach(k => {
    console.log('   ' + (x.hit.indexOf(k) >= 0 ? '[已覆盖] ' : '[★缺口] ') + k);
  });
});

/* 反向：现有卦库里有多少关键词不来自河豚语料。
   注意：这不等于"编错了"——它们多数来自本机两份真实崩溃报告和通用 MC 报错常识，
   只是说明「出处不是河豚」。 */
const corpusAll = files.map(f => fs.readFileSync(path.join(dir, f), 'utf8').toLowerCase()).join('\n');
const orphan = [];
GUA.forEach(g => g.kw.forEach(k => {
  if (!corpusAll.includes(k.toLowerCase())) orphan.push(g.name.trim() + ' → ' + k);
}));
console.log('\n════════ 现有卦库中「不来自河豚语料」的关键词 ════════');
console.log('（说明出处是别的，不等于错——它们多半来自本机真实崩溃报告）');
if (!orphan.length) console.log('（无）');
else orphan.forEach(o => console.log('  · ' + o));
