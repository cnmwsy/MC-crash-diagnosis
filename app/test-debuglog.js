const D = require('./debug-timeline.js');
let fail = 0, pass = 0;
const ok = (n, c, e) => { if (c) { pass++; } else { fail++; console.log('  ✗ ' + n + (e ? ' -> ' + e : '')); } };

// 1. 无异常
ok('无异常 -> found:false', D.extractTimeline('[10:00:00] [main/INFO]: Loading mod foo\n[10:00:01] [main/INFO]: Done').found === false);

// 2. 栈帧不能当致命行
const one = ['[12:00:00] [Render thread/FATAL]: java.lang.OutOfMemoryError: Java heap space',
             '[12:00:00] [Render thread/FATAL]: at net.minecraft.client.Main.main'].join('\n');
const r1 = D.extractTimeline(one);
ok('取异常行而非栈帧', /OutOfMemoryError/.test(r1.fatalLine) && r1.fatalLineNo === 1, r1.fatalLine);

// 3. 多异常取最后一个
const multi = ['[09:00:00] [main/FATAL]: 第一次 java.lang.NullPointerException',
               '[10:00:00] [main/FATAL]: 第二次 java.lang.OutOfMemoryError',
               '[10:00:01] [main/FATAL]: at A.java:1'].join('\n');
const r3 = D.extractTimeline(multi);
ok('多异常取最后一个', r3.fatalLineNo === 2 && /OutOfMemoryError/.test(r3.fatalLine), r3.fatalLine + ' @' + r3.fatalLineNo);

// 4. Caused by 链
const cb = ['[12:00:00] [main/FATAL]: java.lang.RuntimeException: boom',
            'Caused by: com.foo.Bar.leak',
            '\tat com.foo.Bar.leak(Bar.java:10)',
            'Caused by: com.foo.Baz.deep',
            '\tat com.foo.Baz.deep(Baz.java:1)'].join('\n');
const r4 = D.extractTimeline(cb);
ok('Caused by 收集到 2 条', r4.causedBy.length === 2, JSON.stringify(r4.causedBy));
ok('Caused by 行号正确', r4.causedBy[0] && r4.causedBy[0].lineNo === 2, JSON.stringify(r4.causedBy[0]));

// 5. 启动期 warning 不得误判
const noise = ['[10:00:00] [main/INFO]: Loading mod foo: found java.lang.Error in metadata',
               '[10:00:01] [main/WARN]: Couldn\'t load advanced jopt_simple',
               '[10:00:02] [main/INFO]: Environment: CPU 8 cores'].join('\n');
ok('启动 warning 不误判', D.extractTimeline(noise).found === false);

// 6. 边界不抛
[null, '', undefined, '\x00\x01\x02', 'x'.repeat(3e6)].forEach((v, i) => {
  try { const x = D.extractTimeline(v); ok('边界 ' + i, x && typeof x.found === 'boolean'); }
  catch (e) { ok('边界 ' + i, false, e.message); }
});

// 7. 确定性
const det = JSON.stringify(D.extractTimeline(multi));
let same = true;
for (let i = 0; i < 30; i++) if (JSON.stringify(D.extractTimeline(multi)) !== det) { same = false; break; }
ok('30 次结果完全一致', same);

// 8. 字段完整
const need = ['found','fatalLine','fatalLineNo','timestamp','causedBy','context','suspects','truncated'];
ok('返回字段齐全', need.every(k => k in r4), need.filter(k => !(k in r4)).join(','));

console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
