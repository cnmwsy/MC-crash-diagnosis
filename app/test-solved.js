/* ============================================================
   报告生命周期测试（0.9.11）
   场景来源：用户修好了崩溃，重开应用，界面还是那份旧报告——
   因为 crash-reports/*.txt 是历史档案，Minecraft 修好了也不会删。
   这一层要保证：用户点「已解决」之后，界面真的能回到「没问题」，
   而且"又崩一次"绝不会被当年的「已解决」误吞。

   测的是 main.js 里真实的 fpOf / filterSolved / readSolved / writeSolved，
   不复制逻辑。临时目录造数据，不碰真实游戏目录。
   ============================================================ */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

let PASS = 0, FAIL = 0;
const ok = (name, cond, extra) => {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else { FAIL++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
};

/* ---------- 假的游戏目录 + 假 userData ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-solved-'));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-solved-ud-'));

/* ---------- 用桩替换 electron 后加载 main.js ---------- */
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') {
    return {
      app: {
        getPath: () => userData,
        getVersion: () => '0.9.11',
        whenReady: () => Promise.resolve(), on: () => {}, quit: () => {},
      },
      BrowserWindow: function () {
        return { isDestroyed: () => false, webContents: { send: () => {} }, loadFile: () => {} };
      },
      ipcMain: { handle: () => {} },
      dialog: {},
      shell: { showItemInFolder: () => {}, openPath: () => {} },
    };
  }
  return origLoad.apply(this, arguments);
};
const main = require('./main.js');
Module._load = origLoad;

const mk = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (dir, name, body) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, body || 'java.lang.RuntimeException: test\nat net.minecraft.client.main.Main.main(Main.java:1)');
  const st = fs.statSync(f);
  return { instance: path.basename(path.dirname(dir)), file: name, path: f, mtime: st.mtimeMs, size: st.size };
};

console.log('\n一、指纹：路径 + mtime + size，三者缺一不可');
const dA = mk('mc', '.minecraft', 'crash-reports');
const A = put(dA, 'crash-2026-09-01.txt');
const A2 = put(dA, 'crash-2026-09-02.txt');
ok('两份不同文件指纹不同', main.fpOf(A) !== main.fpOf(A2));
const A_copy = { ...A };
ok('同文件同状态 → 指纹一致', main.fpOf(A) === main.fpOf(A_copy));
ok('mtime 变了 → 指纹变（又崩一次不会被误吞）',
   main.fpOf(A) !== main.fpOf({ ...A, mtime: A.mtime + 1 }));
ok('size 变了 → 指纹变',
   main.fpOf(A) !== main.fpOf({ ...A, size: A.size + 1 }));
ok('路径变了 → 指纹变',
   main.fpOf(A) !== main.fpOf({ ...A, path: A.path + '.bak' }));

console.log('\n二、标记已解决 → 下次扫描不再算「待处理」');
let all = [A, A2];
let r = main.filterSolved(all);
ok('初始：两份都是待处理', r.reports.length === 2, r.reports.length);
ok('初始：已处理数 = 0', r.solvedCount === 0, r.solvedCount);

main.writeSolved({ list: [{ fp: main.fpOf(A), path: A.path, file: A.file, instance: A.instance, at: Date.now() }] });
r = main.filterSolved(all);
ok('标记一份后：只剩 1 份待处理', r.reports.length === 1, r.reports.length);
ok('标记一份后：已处理数 = 1', r.solvedCount === 1, r.solvedCount);
ok('剩下的正是没被标记的那份', r.reports[0].path === A2.path);
ok('标记写盘了（重启应用还在）', main.readSolved().list.length === 1);

console.log('\n三、全部标记 → 界面能回到「没问题」');
main.writeSolved({ list: [
  { fp: main.fpOf(A),  path: A.path,  file: A.file,  instance: A.instance, at: Date.now() },
  { fp: main.fpOf(A2), path: A2.path, file: A2.file, instance: A2.instance, at: Date.now() },
]});
r = main.filterSolved(all);
ok('待处理清零', r.reports.length === 0, r.reports.length);
ok('已处理数 = 全部份数', r.solvedCount === all.length, r.solvedCount);
/* 界面的三态判定：reports 为空 + scannedDirs>0 → 「没问题 · 已处理 2 份」 */
ok('满足「没问题」的判定条件（0 待处理但扫到了目录）', r.reports.length === 0 && r.solvedCount > 0);

console.log('\n四、又崩一次：同路径新文件必须重新出现');
const dB = mk('mc', '.minecraft', 'crash-reports');
const B = put(dB, 'crash-2026-09-03.txt');
all = [B, A2, A];
r = main.filterSolved(all);
ok('新的一份回来了', r.reports.some(x => x.path === B.path));
ok('旧的仍然被挡住', !r.reports.some(x => x.path === A.path));
ok('新报告就是 REPORTS[0] 的候选（mtime 最新）',
   [...all].sort((a, b) => b.mtime - a.mtime)[0].path === B.path);

console.log('\n五、同一份文件被改动（mtime 变）也该重新出现');
const A_new = { ...A, mtime: A.mtime + 5000, size: A.size + 10 };
r = main.filterSolved([A_new]);
ok('改过之后不再被旧指纹挡住', r.reports.length === 1, r.reports.length);

console.log('\n六、撤销：全部拿回来');
main.writeSolved({ list: [] });
r = main.filterSolved(all);
ok('撤销后全部恢复为待处理', r.reports.length === all.length, r.reports.length);
ok('撤销后已处理数 = 0', r.solvedCount === 0, r.solvedCount);

console.log('\n七、清单自清理：文件被删了就不该一直记着');
main.writeSolved({ list: [
  { fp: main.fpOf(A), path: A.path, file: A.file, instance: A.instance, at: Date.now() },
  { fp: path.join(tmp, '不存在的文件.txt') + '|1|1', path: path.join(tmp, '不存在的文件.txt'), file: 'x', at: Date.now() },
]});
r = main.filterSolved([A, A2]);
ok('清单里已消失的文件被清掉', main.readSolved().list.length === 1, main.readSolved().list.length);
ok('仍在盘上的那份还在清单里', main.readSolved().list[0].fp === main.fpOf(A));

console.log('\n八、异常输入不炸');
ok('空列表', (() => { const x = main.filterSolved([]); return x.reports.length === 0 && x.solvedCount === 0; })());
ok('清单文件损坏 → 回退空清单', (() => {
  fs.writeFileSync(main.solvedPath(), '{ 这不是 json', 'utf8');
  return main.readSolved().list.length === 0;
})());
ok('清单是 null → 回退空清单', (() => {
  fs.writeFileSync(main.solvedPath(), 'null', 'utf8');
  return main.readSolved().list.length === 0;
})());
ok('缺字段的报告对象不炸', (() => {
  try { const x = main.filterSolved([{}, { path: 'x' }]); return Array.isArray(x.reports); }
  catch (e) { return false; }
})());

console.log('\n──────────');
console.log('通过 ' + PASS + ' 项，失败 ' + FAIL + ' 项');
console.log('──────────');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
process.exit(FAIL ? 1 : 0);
