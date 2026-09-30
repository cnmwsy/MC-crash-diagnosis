/* ============================================================
   test-envprobe.js —— Minecraft 环境探测层测试
   造一台"假电脑"：%APPDATA% 里放官方/PCL2/HMCL/Prism/MultiMC，
   C 盘 E 盘各放自定义路径，外加一个不该被误认的普通目录。
   逐条验：①官方 ②PCL2 ③HMCL ④MultiMC/Prism 实例 ⑤自定义扫描
           ⑥手动选择 ⑦找到后保存、下次自动用
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const P = require('./env-probe');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra ? '  → ' + extra : '')); }
}
function mk(dir, n) {
  fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'options.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'crash-reports'), { recursive: true });
  for (let i = 0; i < (n || 0); i++) {
    fs.writeFileSync(path.join(dir, 'crash-reports', 'crash-2026-09-30_' + i + '.txt'), 'crash');
  }
}

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'envprobe-'));
const AD   = path.join(ROOT, 'appdata');       // 假 %APPDATA%
const DC   = path.join(ROOT, 'driveC');        // 假 C 盘
const DE   = path.join(ROOT, 'driveE');        // 假 E 盘
const STORE = path.join(ROOT, 'store');        // 假持久化目录

/* ① 官方启动器 */
mk(path.join(AD, '.minecraft'), 2);
/* ② PCL2：游戏目录在 PCL 下面的两层内 */
mk(path.join(AD, 'PCL', 'Minecraft', '.minecraft'), 1);
/* ③ HMCL */
mk(path.join(AD, '.hmcl', '.minecraft'), 3);
/* ④ MultiMC / Prism 实例：实例目录下才是 .minecraft */
mk(path.join(AD, 'PrismLauncher', 'instances', '1.21.1-Fabric', '.minecraft'), 1);
mk(path.join(AD, '.multimc', 'instances', 'inst-a', 'minecraft'), 0);
/* ⑤ 自定义路径 */
mk(path.join(DC, '我的世界', '.minecraft'), 1);
mk(path.join(DE, 'Games', 'MC', '.minecraft'), 2);   // 三层结构
/* 不该被认成游戏目录的普通目录 */
fs.mkdirSync(path.join(DE, '随便什么', '子目录'), { recursive: true });

console.log('\n【一】五种安装方式全部探测到');
const r1 = P.probe({ appData: AD, home: ROOT, drives: [DC, DE], storeDir: STORE });
const byLauncher = id => r1.envs.filter(e => e.launcher === id);
ok(byLauncher('official').length === 1, '① 官方启动器 .minecraft', JSON.stringify(byLauncher('official').map(e => e.gameDir)));
ok(byLauncher('pcl2').length >= 1,      '② PCL2（PCL\\Minecraft\\.minecraft）', JSON.stringify(byLauncher('pcl2').map(e => e.gameDir)));
ok(byLauncher('hmcl').length >= 1,      '③ HMCL（.hmcl\\.minecraft）', JSON.stringify(byLauncher('hmcl').map(e => e.gameDir)));
ok(byLauncher('prism').length >= 1,     '④ Prism 实例被识别', JSON.stringify(byLauncher('prism').map(e => e.gameDir)));
ok(byLauncher('multimc').length >= 1,   '④ MultiMC 实例被识别', JSON.stringify(byLauncher('multimc').map(e => e.gameDir)));
ok(byLauncher('custom').length >= 2,    '⑤ 自定义路径扫描（C + E 双盘）', JSON.stringify(byLauncher('custom').map(e => e.gameDir)));
ok(r1.envs.some(e => /Games[\\/]MC/.test(e.gameDir)), '⑤ 三层结构 Games\\MC\\.minecraft 也扫到');

console.log('\n【二】实例目录要解析到真正的游戏目录（不是停在实例名那一层）');
const prism = byLauncher('prism')[0];
ok(prism && /\.minecraft$/.test(prism.gameDir), 'Prism 实例的 gameDir 指向 .minecraft', prism && prism.gameDir);
ok(prism && prism.dir !== prism.gameDir, '实例目录 dir 与游戏目录 gameDir 分开保留', prism && (prism.dir + ' | ' + prism.gameDir));
const mmc = byLauncher('multimc')[0];
ok(mmc && /minecraft$/.test(mmc.gameDir), 'MultiMC 实例的 minecraft 子目录被解析', mmc && mmc.gameDir);

console.log('\n【三】崩溃报告计数（只数数，不做诊断）');
const off = byLauncher('official')[0];
ok(off && off.crash === 2, '官方目录数到 2 份崩溃报告', off && String(off.crash));
const hm = byLauncher('hmcl')[0];
ok(hm && hm.crash === 3, 'HMCL 目录数到 3 份', hm && String(hm.crash));
const empty = byLauncher('multimc')[0];
ok(empty && empty.crash === 0, '没崩溃的实例 = 0 份（不是故障）', empty && String(empty.crash));

console.log('\n【四】不误判');
ok(!r1.envs.some(e => /随便什么/.test(e.gameDir)), '普通目录不被当成游戏目录');
ok(P.isGameDir(path.join(DE, '随便什么', '子目录')) === false, 'isGameDir 对空目录返回 false');
ok(P.isGameDir(path.join(AD, '.minecraft')) === true, 'isGameDir 对真实游戏目录返回 true');

console.log('\n【五】⑦ 找到后保存，下次自动使用');
ok(fs.existsSync(path.join(STORE, P.STORE_NAME)), '探测结果已落盘 mc-env.json');
const r2 = P.probe({ appData: AD, home: ROOT, drives: [DC, DE], storeDir: STORE });
ok(r2.saved > 0, '第二次探测读到了已保存记录', 'saved=' + r2.saved);
ok(r2.envs.some(e => e.saved === true), '复用项被标记 saved=true');
ok(r2.envs.length === r1.envs.length, '两次探测结果数量一致（去重生效）', r1.envs.length + ' vs ' + r2.envs.length);
const r3 = P.probe({ appData: path.join(ROOT, '空appdata'), home: ROOT, drives: [], storeDir: STORE, skipDisk: true });
ok(r3.found === true, '即使启动器默认位为空，靠已保存记录仍能找到环境');

console.log('\n【六】⑥ 找不到时手动选择目录');
const manualDir = path.join(ROOT, '手动指定的目录');
mk(manualDir, 1);
const st = path.join(ROOT, 'store2');
const m = P.addManual(st, manualDir);
ok(m.ok === true, 'addManual 接受有效目录');
ok(m.isGame === true, 'addManual 认出它是游戏目录');
ok(P.addManual(st, path.join(ROOT, '不存在的目录')).ok === false, '不存在的目录被拒绝');
const after = P.loadSaved(st);
ok(after.length === 1 && after[0].launcher === 'manual', '手动目录已写入存储', JSON.stringify(after));
const r4 = P.probe({ appData: path.join(ROOT, '空appdata'), home: ROOT, drives: [], storeDir: st, skipDisk: true });
ok(r4.found === true && r4.envs.some(e => /手动指定/.test(e.gameDir)), '手动目录下次自动生效');

console.log('\n【七】空环境不会崩');
const r5 = P.probe({ appData: path.join(ROOT, '啥都没有'), home: ROOT, drives: [], storeDir: path.join(ROOT, 'store3') });
ok(r5.found === false, '什么都没有 → found=false');
ok(Array.isArray(r5.envs) && r5.envs.length === 0, 'envs 是空数组而不是 undefined');
ok(r5.scannedDrives === 0, 'drives 为空时不抛异常');

console.log('\n【八】忘记已保存的目录');
const n1 = P.loadSaved(st).length;
P.forget(st, manualDir);
ok(P.loadSaved(st).length === n1 - 1, 'forget 移除指定目录', n1 + ' → ' + P.loadSaved(st).length);

console.log('\n────────────────────────────');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
console.log('EXIT=' + (fail ? 1 : 0));
process.exit(fail ? 1 : 0);
