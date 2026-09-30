/* ============================================================
   恶劣环境测试套件（test-hostile.js）

   为什么要有这一套：
     之前所有验证都在**开发者的机器**上跑，而开发者机器恰好是最友好的那种——
     单盘、路径规整、有真实报告、config 早就填好。这掩盖了陌生玩家机器上
     真正会炸的东西：中文/空格/括号路径、多实例、权限拒绝、超长路径、日志降级。

   这份套件就在**这台机器**上造出那些条件（临时目录 + 注入假盘符 + 模拟 EACCES），
   跑的是 main.js / env-probe.js 里**真实的函数**，不复制逻辑。

   它的价值不是"证明程序能跑"，而是**先把问题暴露出来**——
   跑完看失败清单，那就是下一轮要修的 P0。

   设计原则：**分组隔离**。任意一组自己崩了不许带走整份套件，
   否则只看到第一个崩点，后面的真实缺口全被藏起来。
   ============================================================ */
const fs = require('fs');
const os = require('os');
const path = require('path');

let PASS = 0, FAIL = 0;
const FAILED = [];
const ok = (name, cond, extra) => {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else {
    FAIL++; FAILED.push(name + (extra !== undefined ? '  → ' + extra : ''));
    console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : ''));
  }
};
function section(title, fn) {
  console.log('\n' + title);
  try { fn(); }
  catch (e) {
    FAIL++;
    const msg = (e && (e.code || e.message)) || String(e);
    FAILED.push('【整组崩了】' + title.replace(/^\S+\s/, '') + ' → ' + msg);
    console.log('  ✗ 整组抛异常: ' + msg);
  }
}

/* ---------- 造一台"坏电脑" ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-hostile-'));
const storeDir = path.join(tmp, '_store');
fs.mkdirSync(storeDir, { recursive: true });

const mk = (...p) => {
  const d = path.join(...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/* 让一个目录看起来像 Minecraft 游戏目录（达到 GAME_MIN_SCORE=3） */
function dressGame(dir, withCrash) {
  fs.mkdirSync(path.join(dir, 'versions'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'saves'), { recursive: true });
  if (withCrash !== false) {
    const cd = fs.mkdirSync(path.join(dir, 'crash-reports'), { recursive: true });
    fs.writeFileSync(path.join(cd, 'crash-2026-01-01.txt'),
      'java.lang.RuntimeException: boom\n\tat net.minecraft.client.main.Main.main(Main.java:1)');
  }
  return dir;
}

/* ---------- 加载被测模块（桩掉 electron，和 test-scan.js 同一套做法） ---------- */
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') {
    return {
      app: {
        getPath: () => storeDir,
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
const envProbe = require('./env-probe.js');
Module._load = origLoad;

const realReaddir = fs.readdirSync;
const realWriteFile = fs.writeFileSync;
function deny(denyPath, code) {
  return function patched(p, ...rest) {
    if (String(p).indexOf(denyPath) >= 0) {
      const e = new Error('拒绝访问: ' + p);
      e.code = code || 'EACCES';
      e.errno = -4092;
      throw e;
    }
    return realReaddir.call(fs, p, ...rest);
  };
}

/* ============================================================ */
section('一、路径恶劣度（陌生机器上最常见的就是这类路径）', () => {
  const weird = [
    { label: '中文+空格',     dir: '我的世界 正式服' },
    { label: '中文+半角括号', dir: '我的世界 (1.21.1)' },
    { label: '中文+全角括号', dir: '我的世界（整合包）' },
    { label: '英文+空格',     dir: 'My Modpack' },
    { label: '含 & 符号',     dir: 'Mods & Magic' },
    { label: '含 # 符号',     dir: 'Pack #2' },
    { label: '含 % 符号',     dir: '100% Complete' },
    { label: '含 @ 符号',     dir: 'mod@home' },
    { label: '含方括号',      dir: '[Forge] 1.21' },
    { label: '含单引号',      dir: "li's pack" },
    { label: '含 emoji',      dir: 'MC🎮整合' },
    { label: '含全角空格',    dir: '我的世界　整合' },
  ];
  for (const w of weird) {
    let d;
    try { d = dressGame(mk(tmp, 'weird', w.dir)); }
    catch (e) { ok('能造出目录：' + w.label, false, e.code || e.message); continue; }
    const found = envProbe.isGameDir(d);
    const files = main.listCrashFiles(d);
    ok('认得出 + 扫得到报告：' + w.label, found && files.length === 1,
       'isGameDir=' + found + ' reports=' + files.length);
  }
});

/* ============================================================ */
section('二、超长路径（Windows MAX_PATH ≈ 260）', () => {
  let deep = tmp, made = true, errMake = '';
  try {
    for (let i = 0; i < 12; i++) {
      const next = path.join(deep, '很长的子目录名字' + i);
      if (next.length > 240) break;
      deep = mk(next);
    }
  } catch (e) { made = false; errMake = e.code || e.message; }
  ok('能造出深层目录', made, errMake);
  if (made) {
    let r = null, err = null;
    try { r = main.listCrashFiles(deep); } catch (e) { err = e.code || e.message; }
    ok('深层目录扫描不抛异常', err === null, err);
    ok('深层目录返回数组', Array.isArray(r), typeof r);
  }
  let longOK = true, longErr = '';
  try { longOK = Array.isArray(main.listCrashFiles(path.join(tmp, 'x'.repeat(300)))); }
  catch (e) { longOK = false; longErr = e.code || e.message; }
  ok('超长路径（>260）扫描不抛异常', longOK, longErr);
});

/* ============================================================ */
section('三、权限拒绝与异常输入（陌生机器上最常见的静默失败来源）', () => {
  /* 3.1 整个游戏目录不可读 */
  const locked = dressGame(mk(tmp, 'locked', 'game'));
  fs.readdirSync = deny(locked, 'EACCES');
  let e1 = null, r1 = null;
  try { r1 = main.listCrashFiles(locked); } catch (e) { e1 = e.code || e.message; }
  ok('游戏目录被拒 → 不抛异常', e1 === null, e1);
  ok('游戏目录被拒 → 返回空数组（不编造结果）', Array.isArray(r1) && r1.length === 0,
     JSON.stringify(r1 && r1.length));
  fs.readdirSync = realReaddir;

  /* 3.2 crash-reports 目录本身不可读（父目录可读） */
  const lockedSub = dressGame(mk(tmp, 'lockedsub', 'game'));
  fs.readdirSync = deny(path.join(lockedSub, 'crash-reports'), 'EPERM');
  let e2 = null, r2 = null;
  try { r2 = main.listCrashFiles(lockedSub); } catch (e) { e2 = e.code || e.message; }
  ok('crash-reports 被拒 → 不抛异常', e2 === null, e2);
  ok('crash-reports 被拒 → 不静默编出报告', Array.isArray(r2) && r2.length === 0,
     JSON.stringify(r2 && r2.length));
  fs.readdirSync = realReaddir;

  /* 3.3 statSync 抛 ENOENT（文件在扫描期间被删了） */
  const gone = dressGame(mk(tmp, 'gone', 'game'));
  const realStat = fs.statSync;
  fs.statSync = function (p, ...rest) {
    if (String(p).indexOf('crash-2026-01-01.txt') >= 0) {
      const e = new Error('no such file'); e.code = 'ENOENT'; throw e;
    }
    return realStat.call(fs, p, ...rest);
  };
  let e3 = null;
  try { main.listCrashFiles(gone); } catch (e) { e3 = e.code || e.message; }
  ok('报告文件中途消失 → 不抛异常', e3 === null, e3);
  fs.statSync = realStat;

  /* 3.4 路径上有个"同名文件"冒充目录 */
  const fileAsDir = path.join(tmp, 'file-as-dir');
  fs.writeFileSync(fileAsDir, 'i am not a directory');
  let e4 = null, r4 = null;
  try { r4 = main.listCrashFiles(fileAsDir); } catch (e) { e4 = e.code || e.message; }
  ok('把文件当目录扫 → 不抛异常', e4 === null, e4);
  ok('把文件当目录扫 → 返回空', Array.isArray(r4) && r4.length === 0);

  /* 3.5 传 null / undefined / 空串 / 相对路径 */
  let e5 = null;
  try {
    main.listCrashFiles(null);
    main.listCrashFiles(undefined);
    main.listCrashFiles('');
    main.listCrashFiles('.');
  } catch (e) { e5 = e.code || e.message; }
  ok('传 null/undefined/空串 → 不抛异常', e5 === null, e5);

  /* 3.6 envProbe 整棵树被拒 */
  const probeLocked = mk(tmp, 'probe-locked');
  fs.readdirSync = deny(probeLocked, 'EACCES');
  let e6 = null, r6 = null;
  try {
    r6 = envProbe.probe({ appData: probeLocked, home: probeLocked, drives: [], storeDir: null });
  } catch (e) { e6 = e.code || e.message; }
  ok('探测时整棵树被拒 → 不抛异常', e6 === null, e6);
  ok('探测被拒 → found=false 而不是假装找到', r6 && r6.found === false,
     JSON.stringify(r6 && r6.found));
  fs.readdirSync = realReaddir;
});

/* ============================================================ */
section('四、多实例（Prism / MultiMC 玩家常有 5~20 个实例）', () => {
  /* 必须造**程序真正会去找**的那个路径：%APPDATA%\PrismLauncher\instances */
  const instRoot = mk(tmp, 'PrismLauncher', 'instances');
  const instNames = [
    '1.21.1-Forge', '1.20.1-Fabric', '整合包 A', '整合包 (大型)',
    'My Modpack', 'modpack-2026', '测试 & 开发',
  ];
  for (const n of instNames) {
    const root = mk(instRoot, n);
    dressGame(mk(root, '.minecraft'), n !== 'My Modpack');   // My Modpack 故意不放崩溃报告
  }
  mk(instRoot, '空实例');
  fs.writeFileSync(path.join(instRoot, '我是个文件.txt'), 'not a dir');

  const r = envProbe.probe({ appData: tmp, home: tmp, drives: [], storeDir: null });
  const envs = r.envs.filter(e => e.launcher === 'prism');
  ok('扫到实例（期望 ≥6）', envs.length >= 6, envs.length + ' 个');
  ok('空实例不算环境', !envs.some(e => e.name === '空实例'));
  ok('实例下的文件不算环境', !envs.some(e => e.name === '我是个文件.txt'));
  ok('中文实例名能认出来',
     envs.some(e => String(e.name).indexOf('整合包') >= 0 || String(e.name).indexOf('测试') >= 0),
     JSON.stringify(envs.map(e => e.name)));
  ok('带括号的实例名能认出来', envs.some(e => String(e.name).indexOf('(') >= 0));
  ok('没崩溃报告的实例 crash=0', envs.some(e => e.crash === 0));
  ok('有崩溃报告的实例 crash>0', envs.some(e => e.crash > 0));

  /* 实例名大小写重复 → 应该去重（Windows 大小写不敏感，两者是同一目录） */
  const dupRoot = mk(tmp, 'dup', 'instances');
  const dupA = mk(dupRoot, 'MyPack', '.minecraft');
  dressGame(dupA);
  const r2 = envProbe.probe({ appData: path.join(tmp, 'dup'), home: tmp, drives: [], storeDir: null });
  const names = r2.envs.map(e => String(e.name).toLowerCase());
  ok('重复实例不重复计数', names.length === new Set(names).size, JSON.stringify(names));
});

/* ============================================================ */
section('五、crash-reports 内容恶劣（读不动也得说清楚）', () => {
  const nasty = dressGame(mk(tmp, 'nasty', 'game'), false);
  const ncd = mk(nasty, 'crash-reports');
  fs.writeFileSync(path.join(ncd, 'crash-空文件.txt'), '');                          // 0 字节
  fs.writeFileSync(path.join(ncd, 'crash-非法编码.txt'), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
  fs.writeFileSync(path.join(ncd, 'crash-超长单行.txt'), 'x'.repeat(200000));
  fs.writeFileSync(path.join(ncd, 'CRASH-大写.txt'), 'java.lang.RuntimeException');
  fs.writeFileSync(path.join(ncd, '不是崩溃报告.txt'), 'hello');
  fs.writeFileSync(path.join(ncd, 'crash-2026.txt.bak'), 'old');
  mk(ncd, 'crash-是个目录.txt');

  const r = main.listCrashFiles(nasty);
  const names = r.map(f => path.basename(f.path));
  ok('0 字节报告计入（它仍是一份真实崩溃记录）', names.indexOf('crash-空文件.txt') >= 0, names.join(','));
  ok('非法编码报告计入（内容坏 ≠ 没有崩溃）', names.indexOf('crash-非法编码.txt') >= 0);
  ok('超长单行报告计入', names.indexOf('crash-超长单行.txt') >= 0);
  ok('大写 CRASH- 计入（大小写不敏感）', names.indexOf('CRASH-大写.txt') >= 0);
  ok('名字不匹配的不计入', names.indexOf('不是崩溃报告.txt') < 0);
  ok('扩展名不对的不计入', names.indexOf('crash-2026.txt.bak') < 0);
  ok('目录冒充文件的不计入', names.indexOf('crash-是个目录.txt') < 0);
  ok('总数正确（4 份）', r.length === 4, r.length + ' 份');
});

/* ============================================================ */
section('六、持久化恶劣（存不进去 / 存的已经没了）', () => {
  /* 6.1 存储目录不可写 */
  fs.writeFileSync = function (p, ...rest) {
    if (String(p).indexOf('NOWRITE') >= 0) {
      const e = new Error('read-only'); e.code = 'EACCES'; throw e;
    }
    return realWriteFile.call(fs, p, ...rest);
  };
  let e1 = null, saved = null;
  try {
    saved = envProbe.saveFound(path.join(tmp, 'NOWRITE'),
      [{ dir: 'x', gameDir: 'x', launcher: 'a', launcherName: 'b', name: 'c', how: 'd' }]);
  } catch (e) { e1 = e.code || e.message; }
  ok('存储目录不可写 → 不抛异常', e1 === null, e1);
  ok('存储失败返回 false（不是假装成功）', saved === false, String(saved));
  fs.writeFileSync = realWriteFile;

  /* 6.2 mc-env.json 损坏 */
  const badStore = mk(tmp, 'badstore');
  fs.writeFileSync(path.join(badStore, 'mc-env.json'), '{ 这不是 json', 'utf8');
  let e2 = null, r2 = null;
  try { r2 = envProbe.probe({ appData: tmp, home: tmp, drives: [], storeDir: badStore }); }
  catch (e) { e2 = e.code || e.message; }
  ok('mc-env.json 损坏 → 不抛异常', e2 === null, e2);
  ok('mc-env.json 损坏 → 回退空清单继续探测', r2 && Array.isArray(r2.envs));

  /* 6.3 保存过的路径已经被删了 */
  const goneStore = mk(tmp, 'gonestore');
  const goneDir = dressGame(mk(tmp, 'will-be-deleted', 'game'));
  envProbe.saveFound(goneStore,
    [{ dir: goneDir, gameDir: goneDir, launcher: 'manual', launcherName: '手动', name: 'x', how: 'manual' }]);
  fs.rmSync(path.join(tmp, 'will-be-deleted'), { recursive: true, force: true });
  const r3 = envProbe.probe({ appData: tmp, home: tmp, drives: [], storeDir: goneStore });
  ok('已保存但目录没了 → 不出现在结果里',
     !r3.envs.some(e => String(e.gameDir).indexOf('will-be-deleted') >= 0),
     JSON.stringify(r3.envs.map(e => e.gameDir)));
});

/* ============================================================ */
section('七、降级链（没有 crash-report 时能不能靠日志兜底）', () => {
  const logOnly = mk(tmp, 'logonly', 'game');
  mk(logOnly, 'versions');
  mk(logOnly, 'saves');
  const logsDir = mk(logOnly, 'logs');
  fs.writeFileSync(path.join(logOnly, 'logs', 'latest.log'),
    '[12:00:00] [main/ERROR]: Game crashed!\njava.lang.RuntimeException: mod jei failed\n');
  fs.writeFileSync(path.join(logsDir, 'debug.log'),
    '[12:00:00] [main/ERROR]: Exception during mixin prepare\n');

  const r = main.listCrashFiles(logOnly);
  ok('只有 latest.log/debug.log → 扫描返回 0 份（现状记录）', r.length === 0, r.length + ' 份');
  /* ↑ 这是**现状事实**，不是判定对错：
     现在没有 crash-report 时程序确实什么都给不出来。
     产品上若要求"有日志也能诊断"，这就是下一轮要补的 P0（降级链补全）。 */
  console.log('    ↑ 现状：没有 crash-report = 完全无解（降级链未补全）。本条只记录事实。');
});

/* ============================================================ */
section('八、整体健壮性', () => {
  let e = null, t0 = Date.now(), r = null;
  try { r = main.scanAll([]); } catch (err) { e = err.code || err.message; }
  const dt = Date.now() - t0;
  ok('scanAll 在恶劣环境下不抛异常', e === null, e);
  ok('scanAll 返回结构完整',
     r && Array.isArray(r.reports) && Array.isArray(r.roots) && typeof r.scannedDirs === 'number');
  ok('scanAll 耗时可控（<15s）', dt < 15000, dt + 'ms');
});

console.log('\n────────── 汇总 ──────────');
console.log('通过 ' + PASS + ' 项，失败 ' + FAIL + ' 项');
if (FAILED.length) {
  console.log('\n失败清单（这就是下一轮要修的）：');
  FAILED.forEach((f, i) => console.log('  ' + (i + 1) + '. ' + f));
}
console.log('──────────');

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
process.exit(FAIL ? 1 : 0);
