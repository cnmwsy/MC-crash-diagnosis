/* 一次性跑测器：跑全部 test-*.js，汇总通过/失败。
   为什么要单独写：PowerShell 的 Out-String 会把中文输出按 GBK 编码，
   汇总正则永远匹配不上「通过 / 失败」，结果全是 -1，看着像全挂其实没跑。 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const files = fs.readdirSync(dir).filter(f => /^test-.*\.js$/.test(f)).sort();
let tp = 0, tf = 0, bad = [];

for (const f of files) {
  let out = '', code = 0;
  try {
    out = execFileSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    out = (e.stdout || '') + (e.stderr || '');
    code = e.status == null ? -1 : e.status;
  }
  /* 各测试的汇总行格式不统一，至少三种：
       "40 通过 / 2 失败" / "通过 28 项，失败 0 项" / "全部通过"
     只认第一种会漏掉一堆，本来就分不清真假。 */
  const m = [...out.matchAll(/(?:(\d+)\s*通过\s*\/\s*(\d+)\s*失败)|(?:通过\s*(\d+)\s*项[，,]\s*失败\s*(\d+)\s*项)/g)].pop();
  if (m) {
    const p = m[1] != null ? +m[1] : +m[3];
    const q = m[2] != null ? +m[2] : +m[4];
    tp += p; tf += q;
    console.log((q || code ? 'FAIL ' : 'ok   ') + f.padEnd(24) + p + '/' + (p + q));
    if (q || code) {
      /* 失败时必须打出问题行。汇总数字只告诉你"有几个红"，
         不告诉你"红在哪" —— 那等于要人再去猜。 */
      const bad = out.split(/\r?\n/).filter(l => /✗|←|^\s*x\s|Error:|错误：/.test(l));
      if (bad.length) bad.slice(0, 20).forEach(l => console.log('       ' + l.trim().slice(0, 200)));
      else out.trim().split(/\r?\n/).slice(-3).forEach(l => console.log('       ' + l.slice(0, 200)));
    }
    if (q || code) bad.push(f);
  } else if (code === 0 && /全部通过|ALL PASS/.test(out)) {
    console.log('ok   ' + f.padEnd(24) + '（全过，无计数）');
  } else {
    console.log('??   ' + f.padEnd(24) + '（无汇总行，exit=' + code + '）');
    const tail = out.trim().split(/\r?\n/).slice(-4).join(' | ');
    if (tail) console.log('       ' + tail.slice(0, 300));
    bad.push(f);
  }
}
console.log('-'.repeat(46));
console.log('合计 ' + tp + ' 通过 / ' + tf + ' 失败，' + files.length + ' 个测试文件' +
            (bad.length ? '，异常：' + bad.join(', ') : '，全绿'));
process.exit(bad.length || tf ? 1 : 0);
