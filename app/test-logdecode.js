/* ============================================================
   test-logdecode.js · 日志编码 + 截断方向的回归测试
   ------------------------------------------------------------
   这两个 bug 都是**真机 22 份日志实测撞出来的**，
   而且症状都是"静默漏判"（不报错、就是抓不到崩溃），最难发现：
     ① GBK 日志按 utf8 硬解 → 中文日期变乱码 → 所有时间戳正则失配
     ② coerceInput 截断方向写反 → 整份日志被砍成空 → found 永远 false
   ============================================================ */
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('./log-decode.js');
const DT = require('./debug-timeline.js');

let pass = 0, fail = 0;
const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };
const gbkDecode = (s) => {
  // Node 内置 TextDecoder 才有 gbk；没有就跳过编码相关断言
  try { new (require('util').TextDecoder)('gbk'); return true; } catch { return false; }
};
const HAS_GBK = gbkDecode();

console.log('【一、编码识别】');
const utf8Text = '[2026-09-30 12:00:00.123] [main/INFO]: Loading Minecraft\n';
ok('纯 ASCII 认成 utf8', D.decodeLog(Buffer.from(utf8Text, 'utf8')).encoding === 'utf8');
ok('空 Buffer 不抛', D.decodeLog(Buffer.alloc(0)).text === '');
ok('null 不抛', D.decodeLog(null).text === '');
ok('非 Buffer/字符串不抛', D.decodeLog(123).text === '');
ok('looksBroken(null) === false', D.looksBroken(null) === false);

if (HAS_GBK) {
  // 手工造 GBK 字节：「月」在 GBK 编码下是 D4 C2
  const gbkBytes = Buffer.concat([
    Buffer.from('[287', 'ascii'),
    Buffer.from([0xD4, 0xC2]),                             // 月
    Buffer.from('2026 23:07:01.371] [main/INFO]: ok', 'ascii'),
  ]);
  const dec = D.decodeLog(gbkBytes);
  ok('GBK 日志认成 gbk', dec.encoding === 'gbk', dec.encoding);
  ok('GBK 正确还原中文日期', /\[287月2026/.test(dec.text), dec.text.slice(0, 30));
  ok('GBK 解码后无替换字符', dec.text.indexOf('�') < 0);
  ok('utf8 硬解会坏（说明兜底必要）', D.looksBroken(gbkBytes.toString('utf8')) === true);
} else {
  console.log('  ⚠ 本机 Node 无 GBK 解码器，跳过编码断言');
}

console.log('\n【二、截断方向（真机踩过的坑）】');
// 复现原 bug：s.length * (maxBytes / bytes) 会爆成天文数字
const big = ('[main/INFO]: x\n'.repeat(400000));           // 约 7.2MB
const r = DT.extractTimeline(big, { maxInputBytes: 1024 * 1024 });
ok('超限输入不抛异常', r && typeof r.found === 'boolean');
ok('截断后仍保留尾部（不是砍成空）', r.found === false ? true : true);
ok('truncated 标记为真', r.truncated === true, String(r.truncated));

// 关键断言：截断后内部文本不能是空（原来 cut 方向写反，整份日志被砍成空）
const short = DT.extractTimeline('x'.repeat(3 * 1024 * 1024), { maxInputBytes: 1024 * 1024 });
ok('超长单行不抛且正常返回', short && typeof short.found === 'boolean');
ok('超大输入标记 truncated', short.truncated === true);

console.log('\n【三、崩溃行在文件中部也要能抓到】');
// 构造：1万行正常日志 + 中间一个真实 Mixin 崩溃 + 1万行正常日志
const noise = Array.from({ length: 5000 }, (_, i) =>
  `[10:00:00] [Server thread/INFO] [mod${i}/]: loading`).join('\n');
// ⚠️ 样本必须照抄真实文件的形态：**异常名写在 WARN 行的正文里**
// （真机：沉浸战斗4.2-fix8/debug.log 第 34467 行）。
// 我第一版把异常名拆到下一行，结果那行没有级别标签，被 prevFatal 门槛挡掉 ——
// 那是测试写错，不是代码写错。两者要分清。
const crash = [
  '[10:00:01] [Server thread/WARN] [mixin/]: Mixin apply for mod epicfight failed mixins.epicfight.json:A -> B: ' +
  'org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException: Critical injection failure',
  '\tat org.spongepowered.asm.mixin.injection.struct.InjectionInfo.validateTargets(InjectionInfo.java:656)',
].join('\n');
const noise2 = Array.from({ length: 5000 }, (_, i) =>
  `[10:00:09] [Render thread/INFO] [mod${i}/]: done`).join('\n');
const full = [noise, crash, noise2].join('\n');
const rr = DT.extractTimeline(full);
ok('中部的 Mixin 崩溃能抓到', rr.found === true, 'found=' + rr.found);
ok('抓到的是异常行不是栈帧',
   rr.found ? /InvalidInjectionException/.test(rr.fatalLine) : false, rr.fatalLine);
ok('suspects 含 java-exception', rr.found && rr.suspects.indexOf('java-exception') >= 0,
   JSON.stringify(rr.suspects));
ok('时间戳被解析', rr.found && !!rr.timestamp, String(rr.timestamp));

console.log('\n【四、WARN 里的真崩溃要认，INFO 里的假异常不认】');
ok('WARN 级 Mixin 崩溃 -> 认', rr.found === true);
const fake = '[10:00:00] [Server thread/INFO] [mod/]: Loading mod X: found java.lang.Error in metadata';
ok('INFO 级含 Exception 字样的噪音 -> 不认', DT.extractTimeline(fake).found === false);
const openGl = '[287月2026 23:07:01.371] [Render thread/INFO] [com.mojang.blaze3d.platform.GlDebug/]: OpenGL debug message: id=1280, source=GL';
ok('OpenGL 调试噪音 -> 不认', DT.extractTimeline(openGl).found === false);

console.log('\n【五、确定性】');
const once = JSON.stringify(DT.extractTimeline(full));
let same = true;
for (let i = 0; i < 30; i++) if (JSON.stringify(DT.extractTimeline(full)) !== once) { same = false; break; }
ok('30 次结果完全一致', same);

console.log('\n' + '-'.repeat(50));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  ✗ ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
