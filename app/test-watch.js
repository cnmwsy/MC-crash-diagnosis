/* ============================================================
   实时盯梢测试：验证"应用开着时新出现的崩溃能被发现"
   做法：用桩替换 electron 模块，加载真实的 main.js，
        造一个假的 .minecraft 目录，先落基线 → 再塞一份新崩溃 →
        手动触发一次盯梢 → 检查界面是否收到 crash-new 事件。
   不复制 main.js 的逻辑，测的就是真代码。
   ============================================================ */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* ---------- 准备假的游戏目录 ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-watch-'));
const mc = path.join(tmp, '.minecraft');
fs.mkdirSync(path.join(mc, 'crash-reports'), { recursive: true });

const writeCrash = (name, body) => {
  const p = path.join(mc, 'crash-reports', name);
  fs.writeFileSync(p, body || 'java.lang.OutOfMemoryError: Java heap space\nat net.minecraft.client.main.Main.main(Main.java:1)');
  // 让第二份的 mtime 明显更新（有些机器 mtime 精度到秒，等一下）
  const t = new Date(Date.now() + 2000);
  fs.utimesSync(p, t, t);
  return p;
};
const old1 = writeCrash('crash-2026-09-27_10.00.00-client.txt');

/* ---------- 装 electron 桩 ---------- */
const sent = [];                       // 界面收到的事件
const timers = [];                     // 主进程登记的 setInterval
const fakeWin = {
  isDestroyed: () => false,
  webContents: {
    send: (ch, payload) => sent.push({ ch, payload }),
    /* ⚠️ 2026-10-15 补：main.js 加了导航/新窗口/webview 三道拦截，
       都在 createWindow 里挂 win.webContents 上。桩里缺 .on，
       加载真实 main.js 时直接 TypeError 崩掉 —— 这是桩不完整，不是产品 bug，
       但桩不全会让人误以为是新加的代码有问题，所以补齐。 */
    on: () => {},
    setWindowOpenHandler: () => {},
    openDevTools: () => {},
  },
  loadFile: () => {},
};
const electronStub = {
  app: {
    getPath: () => tmp,
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => {},
  },
  BrowserWindow: function () { return fakeWin; },
  ipcMain: { handle: () => {} },
  dialog: {},
  shell: {},
};
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return electronStub;
  return origLoad.apply(this, arguments);
};
const origSetInterval = global.setInterval;
global.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };

/* ---------- 加载真实的 main.js ---------- */
process.env.APPDATA = tmp;             // 让 builtinRoots 认到我们的假 .minecraft
let fail = 0;
const ok = (cond, name) => { console.log((cond ? '  ✓ ' : '  ✗ ') + name); if (!cond) fail++; };

(async () => {
  require(String.raw`E:\MC崩溃诊断App\app\main.js`);
  await new Promise(r => setImmediate(r));   // 让 whenReady().then 跑完

  console.log('【自检】盯梢已启动');
  ok(timers.length === 1, '登记了 1 个轮询定时器（实际 ' + timers.length + '）');
  ok(timers[0] && timers[0].ms === 4000, '轮询间隔 4 秒');
  ok(sent.length === 0, '刚启动不打扰用户（无事件）');

  /* 第 1 次：什么都没变 —— 不该有事件 */
  timers[0].fn();
  ok(sent.length === 0, '没新崩溃时不触发');

  /* 第 2 次：新崩了一次 —— 必须发现 */
  const fresh = writeCrash('crash-2026-09-28_02.10.00-client.txt');
  timers[0].fn();
  ok(sent.length === 1, '新崩溃出现后触发一次（实际 ' + sent.length + '）');
  ok(sent[0] && sent[0].ch === 'crash-new', '事件名 crash-new');
  ok(sent[0] && sent[0].payload && sent[0].payload.path === fresh,
     '推给界面的是最新那份：' + path.basename((sent[0] && sent[0].payload && sent[0].payload.path) || ''));

  /* 第 3 次：没有再新崩 —— 不该重复刷屏 */
  timers[0].fn();
  ok(sent.length === 1, '同一份不会重复提示');

  /* 第 4 次：又崩一次 —— 还要能发现 */
  const fresh2 = writeCrash('crash-2026-09-28_02.11.00-client.txt');
  timers[0].fn();
  ok(sent.length === 2, '第二次新崩溃也能发现');
  ok(sent[1] && sent[1].payload.path === fresh2, '第二次推的是最新那份');

  global.setInterval = origSetInterval;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log('\n────────── ' + (fail ? fail + ' 项失败' : '全部通过') + ' ──────────');
  process.exit(fail ? 1 : 0);
})();
