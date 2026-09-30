/* 诊断用：把「某份日志命中了哪些卦、分别命中哪个关键词、在第几行」全打出来。
   定位误判必须看证据，不能靠猜。 */
const fs = require('fs'), path = require('path');
const { decodeLog } = require('./log-decode.js');
const GUA = require('./gua.json');
const RS = require('./real-signatures.js');

const NEW = new Set(RS.SIG.flatMap(s => s.kw.map(k => k.toLowerCase())));

const files = process.argv.slice(2);
if (!files.length) { console.log('用法: node _why.js <日志路径...>'); process.exit(2); }

for (const f of files) {
  const r = decodeLog(fs.readFileSync(f));
  const lines = r.text.split(/\r?\n/);
  console.log('\n===== ' + path.basename(path.dirname(path.dirname(f))) + ' / ' + path.basename(f) +
              '  [' + r.encoding + ', ' + lines.length + ' 行] =====');
  for (const g of GUA) {
    const found = [];
    lines.forEach((ln, i) => {
      const low = ln.toLowerCase();
      for (const k of g.kw) {
        if (low.indexOf(k.toLowerCase()) === -1) continue;
        if (g.exclude && g.exclude.some(e => low.indexOf(e.toLowerCase()) !== -1)) continue;
        found.push({ k, i, isNew: NEW.has(k.toLowerCase()), ln: ln.trim().slice(0, 150) });
      }
    });
    if (!found.length) continue;
    console.log('\n  [' + g.name.trim() + ' / ' + g.en + '] 命中 ' + found.length + ' 处');
    found.slice(0, 4).forEach(x => {
      console.log('    ' + (x.isNew ? '[本轮新增] ' : '[原有] ') + x.k);
      console.log('      第' + (x.i + 1) + '行: ' + x.ln);
    });
    if (found.length > 4) console.log('    ...还有 ' + (found.length - 4) + ' 处');
  }
}
