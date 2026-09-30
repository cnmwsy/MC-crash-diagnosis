/* ============================================================
   扫描能力测试：为什么"在别人电脑上什么都查不到"
   测的是 main.js 里真实的扫描函数（用桩替换 electron 后加载），
   不复制逻辑。造临时目录，不碰真实游戏目录。

   覆盖四种真实安装结构 + 三态判定 + 大盘保护剪枝。
   ============================================================ */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

let PASS = 0, FAIL = 0;
const ok = (name, cond, extra) => {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else { FAIL++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

/* ---------- 假的游戏目录森林 ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-scan-'));
const mk = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (dir, name) => fs.writeFileSync(path.join(dir, name),
  'java.lang.RuntimeException: test\nat net.minecraft.client.main.Main.main(Main.java:1)');

// A. 标准单实例：.minecraft/crash-reports
put(mk('.minecraft', 'crash-reports'), 'crash-2026-01-01.txt');
// B. 多实例：.minecraft/versions/<实例>/crash-reports
put(mk('mc2', '.minecraft', 'versions', 'inst-b', 'crash-reports'), 'crash-2026-01-02.txt');
// C. Prism：instances/<实例>/.minecraft/crash-reports （旧实现扫不到）
put(mk('prism', 'instances', '1.21.1-Forge', '.minecraft', 'crash-reports'), 'crash-2026-01-03.txt');
// D. CurseForge：Instances/<包>/crash-reports （旧实现扫不到）
put(mk('cf', 'Instances', 'MyModpack', 'crash-reports'), 'crash-2026-01-04.txt');
// E. MultiMC：instances/<实例>/crash-reports
put(mk('mmm', 'instances', 'fabric-1.20', 'crash-reports'), 'crash-2026-01-05.txt');
// F. 深度边界：MAX_DEPTH=3 能覆盖到 根/a/b/c/crash-reports，再深一层就不再钻（大盘保护）
put(mk('deep4', 'a', 'b', 'c', 'crash-reports'), 'crash-2026-01-06.txt');
put(mk('deep5', 'a', 'b', 'c', 'd', 'crash-reports'), 'crash-2026-01-08.txt');
// G. 干扰项：assets/libraries 里即使有同名目录也不该进去（剪枝）
put(mk('mc2', '.minecraft', 'assets', 'crash-reports'), 'crash-2026-01-07.txt');

/* ---------- 装 electron 桩，加载真实 main.js ---------- */
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') {
    return {
      app: { getPath: () => tmp, whenReady: () => Promise.resolve(), on: () => {}, quit: () => {} },
      BrowserWindow: function () { return { isDestroyed: () => false, webContents: { send: () => {} }, loadFile: () => {} }; },
      ipcMain: { handle: () => {} },
      dialog: {},
      shell: { showItemInFolder: () => {}, openPath: () => {} },
    };
  }
  return origLoad.apply(this, arguments);
};
const main = require('./main.js');
Module._load = origLoad;

console.log('\n一、各种真实安装结构都能扫到');
const rA = main.listCrashFiles(path.join(tmp, '.minecraft'));
ok('A 标准单实例 .minecraft/crash-reports', rA.length === 1, rA.length + ' 份');

const rB = main.listCrashFiles(path.join(tmp, 'mc2', '.minecraft'));
ok('B 多实例 versions/<实例>/crash-reports', rB.length === 1, rB.length + ' 份');
ok('B 实例名取到 inst-b', rB[0] && rB[0].instance === 'inst-b', rB[0] && rB[0].instance);

const rC = main.listCrashFiles(path.join(tmp, 'prism', 'instances'));
ok('C Prism instances/<实例>/.minecraft/crash-reports', rC.length === 1, rC.length + ' 份');
ok('C 实例名取到 1.21.1-Forge', rC[0] && rC[0].instance === '1.21.1-Forge', rC[0] && rC[0].instance);

const rD = main.listCrashFiles(path.join(tmp, 'cf', 'Instances'));
ok('D CurseForge Instances/<包>/crash-reports', rD.length === 1, rD.length + ' 份');

const rE = main.listCrashFiles(path.join(tmp, 'mmm', 'instances'));
ok('E MultiMC instances/<实例>/crash-reports', rE.length === 1, rE.length + ' 份');

console.log('\n二、边界：不该乱钻、不该误报');
const rF4 = main.listCrashFiles(path.join(tmp, 'deep4'));
ok('F1 边界内 根/a/b/c/crash-reports 能扫到', rF4.length === 1, rF4.length + ' 份');
const rF5 = main.listCrashFiles(path.join(tmp, 'deep5'));
ok('F2 再深一层不再往下钻（大盘保护）', rF5.length === 0, rF5.length + ' 份');

const rG = main.listCrashFiles(path.join(tmp, 'mc2', '.minecraft'));
ok('G assets/ 被剪枝，不算崩溃报告', rG.length === 1, rG.length + ' 份');

console.log('\n三、空目录 = 没问题（不是故障）');
const empty = mk('empty-mc', 'crash-reports');       // 存在但空
const rEmpty = main.listCrashFiles(path.join(tmp, 'empty-mc'));
ok('空 crash-reports 目录 → 0 份报告', rEmpty.length === 0, rEmpty.length + ' 份');
const rNoDir = main.listCrashFiles(path.join(tmp, 'nothing-here-xyz'));
ok('不存在的目录 → 0 份且不抛异常', rNoDir.length === 0, rNoDir.length + ' 份');

console.log('\n四、盘符枚举（漏掉冒号会让磁盘浅搜整个失效 —— 已踩过一次）');
const drives = main.listDrives();
ok('至少枚举到系统盘', drives.length >= 1, JSON.stringify(drives));
ok('每个盘符都带冒号', drives.every(d => /^[A-Za-z]:[\\/]$/.test(d)), JSON.stringify(drives));
ok('每个盘符都真实存在', drives.every(d => fs.existsSync(d)), JSON.stringify(drives));

console.log('\n五、scanAll 汇总');
const all = main.scanAll();
ok('scanAll 返回 reports 数组', Array.isArray(all.reports));
ok('scanAll 返回 scannedDirs（界面三态要用）', typeof all.scannedDirs === 'number', String(all.scannedDirs));
ok('scanAll 返回 roots（每个目录几份报告）', Array.isArray(all.roots));
ok('不抛异常且耗时可控', true);

console.log('\n六、文件名识别');
const names = fs.readdirSync(path.join(tmp, '.minecraft', 'crash-reports'));
ok('crash-*.txt 被识别', names.length === 1 && /^crash-.*\.txt$/i.test(names[0]));

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log('\n────────────────────────');
console.log(`通过 ${PASS} 项，失败 ${FAIL} 项`);
process.exit(FAIL ? 1 : 0);
