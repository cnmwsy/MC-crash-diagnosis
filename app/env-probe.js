/* ============================================================
   env-probe.js —— Minecraft 环境探测层（纯新增层）

   职责边界（严格遵守）：
     ✅ 只回答"这台机器上 Minecraft 装在哪"
        —— 官方启动器 / PCL2 / HMCL / MultiMC·Prism 实例 / 自定义路径扫描
     ✅ 找不到时提供手动选择目录的入口，并把手动选的目录存下来
     ✅ 探测结果落盘，下次启动直接复用（省掉一次全盘浅搜）
     ❌ 不做任何崩溃诊断、不读卦库、不碰算卦先生模块

   可测试性：所有对外部环境的依赖（%APPDATA%、盘符列表、存储目录）
   都能通过 probe(opts) 注入，测试里可以造一台"假电脑"。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');

const STORE_NAME = 'mc-env.json';

/* 判定"这是不是一个 MC 游戏目录"用打分而不是硬匹配：
   PCL2 / HMCL 的目录里未必有 versions，但通常有 saves / options.txt。 */
const GAME_MIN_SCORE = 3;

function gameScore(dir) {
  let names;
  try { names = new Set(fs.readdirSync(dir)); } catch (e) { return 0; }
  let s = 0;
  if (names.has('versions'))              s += 3;   // 最可靠的特征
  if (names.has('saves'))                 s += 2;
  if (names.has('options.txt'))           s += 2;
  if (names.has('crash-reports'))         s += 2;
  if (names.has('mods'))                  s += 1;
  if (names.has('resourcepacks'))         s += 1;
  if (names.has('launcher_profiles.json')) s += 1;
  return s;
}
function isGameDir(dir) { return gameScore(dir) >= GAME_MIN_SCORE; }

/* 剪枝：这些目录永远不用进去翻，翻了既慢又容易撞权限错误 */
const SKIP_LOWER = new Set([
  'assets', 'libraries', 'node_modules', '.git', '$recycle.bin',
  'system volume information', 'windows', 'winsxs', 'perflogs',
  'program files', 'program files (x86)', 'appdata', 'users',
]);
/* 磁盘浅搜时：只有名字沾边的目录才值得进去看第二层 */
const DISK_HINT = ['games', 'game', '游戏', 'minecraft', 'mc', '我的世界',
                   'pcl', 'pcl2', 'hmcl', 'prismlauncher', 'multimc',
                   'curseforge', 'modrinth', '软件', '单机游戏'];

function readDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
             .filter(x => x.isDirectory() && !SKIP_LOWER.has(x.name.toLowerCase()))
             .map(x => x.name);
  } catch (e) { return []; }
}
function exists(p) { try { return fs.existsSync(p); } catch (e) { return false; } }

/* ---------------- 盘符 ---------------- */
function listDrives() {
  const out = [];
  const homeRoot = path.parse(os.homedir()).root;      // 系统盘优先
  if (homeRoot && exists(homeRoot)) out.push(homeRoot);
  for (let c = 67; c <= 90; c++) {                      // C..Z
    // 必须是 "D:\" 这种带冒号的写法。少了冒号拼成 "D\" 会让 existsSync 全 false
    const d = String.fromCharCode(c) + ':' + path.sep;
    if (out.indexOf(d) >= 0) continue;
    if (exists(d)) out.push(d);
  }
  return out;
}

/* ---------------- 崩溃报告计数（只数数，不做任何诊断） ---------------- */
const CRASH_FILE = /^crash-.*\.txt$/i;
function countCrash(root, maxDepth) {
  const depth = maxDepth == null ? 3 : maxDepth;
  let n = 0, visits = 0;
  (function walk(dir, d) {
    if (d > depth || visits > 20000) return;
    visits++;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    const isCrashDir = path.basename(dir).toLowerCase() === 'crash-reports';
    for (const e of ents) {
      if (!e.isDirectory()) {
        if (isCrashDir && CRASH_FILE.test(e.name)) n++;
        continue;
      }
      if (SKIP_LOWER.has(e.name.toLowerCase())) continue;
      walk(path.join(dir, e.name), d + 1);
    }
  })(root, 0);
  return n;
}

/* ---------------- 各启动器的默认位置 ----------------
   注意：PCL2 / HMCL 都支持用户把游戏目录改到任意位置，
   所以除了它们的默认目录，还要在其内部向下翻两层找真正的游戏目录。 */
function launcherBases(appData, home) {
  const L = [];
  // 1. 官方启动器
  L.push({ launcher: 'official', name: '官方启动器', base: path.join(appData, '.minecraft'), depth: 0 });
  // 2. PCL2
  L.push({ launcher: 'pcl2', name: 'PCL2', base: path.join(appData, 'PCL'),  depth: 2 });
  L.push({ launcher: 'pcl2', name: 'PCL2', base: path.join(appData, 'PCL2'), depth: 2 });
  // 3. HMCL
  L.push({ launcher: 'hmcl', name: 'HMCL', base: path.join(appData, '.hmcl'), depth: 2 });
  L.push({ launcher: 'hmcl', name: 'HMCL', base: path.join(appData, 'HMCL'),  depth: 2 });
  // 4. MultiMC / Prism / Modrinth / CurseForge：instances 下每个子目录是一个实例
  const inst = [
    { launcher: 'prism',   name: 'Prism Launcher', base: path.join(appData, 'PrismLauncher', 'instances') },
    { launcher: 'multimc', name: 'MultiMC',        base: path.join(appData, '.multimc', 'instances') },
    { launcher: 'multimc', name: 'MultiMC',        base: path.join(appData, 'MultiMC', 'instances') },
    { launcher: 'prism',   name: 'Modrinth App',   base: path.join(appData, 'com.modrinth.instances') },
    { launcher: 'prism',   name: 'CurseForge',     base: path.join(appData, 'CurseForge', 'minecraft', 'Instances') },
  ];
  for (const i of inst) L.push({ launcher: i.launcher, name: i.name, base: i.base, depth: 1, instances: true });
  return L.filter(x => x.base);
}

/* 实例目录 → 真正的游戏目录（实例下常见 .minecraft / minecraft / 本身就是） */
function resolveGameDir(dir) {
  if (isGameDir(dir)) return dir;
  for (const sub of ['.minecraft', 'minecraft']) {
    const p = path.join(dir, sub);
    if (isGameDir(p)) return p;
  }
  return null;
}

/* 在一个启动器目录里向下翻几层找游戏目录 */
function collectUnder(base, depth, launcher, launcherName, out) {
  if (!exists(base)) return;
  if (isGameDir(base)) { pushEnv(out, launcher, launcherName, base, base, 'default'); return; }
  (function walk(dir, d) {
    if (d > depth) return;
    for (const name of readDirs(dir)) {
      const p = path.join(dir, name);
      if (isGameDir(p)) { pushEnv(out, launcher, launcherName, p, p, 'under'); continue; }
      if (d < depth) walk(p, d + 1);
    }
  })(base, 1);
}

function countVersions(gameDir) {
  try {
    return fs.readdirSync(path.join(gameDir, 'versions'), { withFileTypes: true })
             .filter(x => x.isDirectory()).length;
  } catch (e) { return 0; }
}

function pushEnv(out, launcher, launcherName, dir, gameDir, how, saved) {
  const gd = String(gameDir || dir);
  const key = path.normalize(gd).toLowerCase();
  if (!key) return;
  if (out.some(x => x.key === key)) return;
  /* 实例名不能直接用 basename(gameDir)：
     第三方启动器（Prism/MultiMC/PCL2）的 gameDir 普遍是 `<实例名>/.minecraft`，
     basename 恒为 ".minecraft"——所有实例都叫同一个名字，
     玩家根本分不清看到的是哪个实例（test-hostile 就是这么失败的）。
     规则：末段是 .minecraft 时取它的上级目录名；否则就用末段。 */
  const segs = path.normalize(gd).split(/[\\/]+/).filter(Boolean);
  const last = segs[segs.length - 1] || '';
  const instName = (last.toLowerCase() === '.minecraft' && segs.length > 1)
    ? segs[segs.length - 2]
    : (last || launcherName);
  out.push({
    key,
    dir: String(dir),
    gameDir: gd,
    launcher,
    launcherName,
    name: instName,
    how: how || 'default',        // default / under / instance / disk / manual / saved
    score: gameScore(gd),
    versions: countVersions(gd),
    crash: countCrash(gd),
    saved: !!saved,
  });
}

/* ---------------- 磁盘浅搜（自定义路径） ---------------- */
function scanDisk(drives, out) {
  for (const drv of drives) {
    for (const a of readDirs(drv)) {
      const pa = path.join(drv, a);
      const na = a.toLowerCase();
      if (na === '.minecraft') { pushEnv(out, 'custom', '自定义路径', pa, pa, 'disk'); continue; }
      if (DISK_HINT.indexOf(na) < 0) continue;
      // "D:\游戏\MC\.minecraft" 这种三层结构很常见，所以向下看两层
      (function walk(dir, d) {
        if (d > 2) return;
        for (const b of readDirs(dir)) {
          const pb = path.join(dir, b);
          if (isGameDir(pb)) { pushEnv(out, 'custom', '自定义路径', pb, pb, 'disk'); continue; }
          if (d < 2) walk(pb, d + 1);
        }
      })(pa, 1);
    }
  }
}

/* ---------------- 持久化（要求 7：找到后保存，下次自动用） ---------------- */
function storePath(storeDir) { return path.join(storeDir || '', STORE_NAME); }

function loadSaved(storeDir) {
  try {
    const j = JSON.parse(fs.readFileSync(storePath(storeDir), 'utf8').replace(/^\uFEFF/, ''));
    return Array.isArray(j && j.roots) ? j.roots : [];
  } catch (e) { return []; }
}
function saveFound(storeDir, roots) {
  const list = (roots || []).map(r => ({
    dir: r.dir, gameDir: r.gameDir, launcher: r.launcher,
    launcherName: r.launcherName, name: r.name, how: r.how,
  }));
  try {
    fs.mkdirSync(storeDir, { recursive: true });
    fs.writeFileSync(storePath(storeDir),
      JSON.stringify({ savedAt: Date.now(), roots: list }, null, 2), 'utf8');
    return true;
  } catch (e) { return false; }
}
/* 手动选择的目录：校验 + 存下来（要求 6 + 7） */
function addManual(storeDir, dir) {
  if (!dir) return { ok: false, reason: 'empty' };
  if (!exists(dir)) return { ok: false, reason: 'missing' };
  const gameDir = resolveGameDir(dir);
  const gd = gameDir || dir;
  const cur = loadSaved(storeDir);
  const key = path.normalize(gd).toLowerCase();
  if (!cur.some(x => path.normalize(String(x.gameDir || x.dir)).toLowerCase() === key)) {
    cur.push({
      dir: String(dir), gameDir: String(gd), launcher: 'manual',
      launcherName: '手动指定', name: path.basename(String(gd)) || '手动指定', how: 'manual',
    });
    saveFound(storeDir, cur);
  }
  return { ok: true, dir: String(dir), gameDir: String(gd), isGame: !!gameDir };
}
function forget(storeDir, dir) {
  const key = path.normalize(String(dir)).toLowerCase();
  const cur = loadSaved(storeDir).filter(x =>
    path.normalize(String(x.gameDir || x.dir)).toLowerCase() !== key);
  saveFound(storeDir, cur);
  return cur.length;
}

/* ---------------- 主入口 ---------------- */
/**
 * probe(opts)
 *   opts.appData   %APPDATA%（测试可注入）
 *   opts.home      用户目录
 *   opts.drives    盘符数组（测试可注入）
 *   opts.storeDir  持久化目录（不传则本次不读不写）
 *   opts.skipDisk  true = 跳过磁盘浅搜
 * 返回 { found, envs, saved, scannedDrives }
 */
function probe(opts) {
  const o = opts || {};
  const appData = o.appData != null ? o.appData : (process.env.APPDATA || '');
  const home    = o.home != null ? o.home : os.homedir();
  const drives  = o.drives || listDrives();
  const storeDir = o.storeDir || null;

  const out = [];

  // ⑦ 已保存的优先：上次找到过就直接复用
  const savedList = storeDir ? loadSaved(storeDir) : [];
  for (const s of savedList) {
    const gd = String(s.gameDir || s.dir || '');
    if (!exists(gd)) continue;
    pushEnv(out, s.launcher || 'saved', s.launcherName || '已保存', s.dir || gd, gd, 'saved', true);
  }

  // ①②③④ 各启动器默认位置（含 MultiMC / Prism 实例）
  for (const L of launcherBases(appData, home)) {
    if (L.instances) {
      if (!exists(L.base)) continue;
      for (const name of readDirs(L.base)) {
        const p = path.join(L.base, name);
        const gd = resolveGameDir(p);
        if (gd) pushEnv(out, L.launcher, L.name, p, gd, 'instance');
      }
      continue;
    }
    collectUnder(L.base, L.depth, L.launcher, L.name, out);
  }

  // ⑤ 自定义路径：磁盘浅搜
  if (!o.skipDisk) scanDisk(drives, out);

  // 命中就存下来，下次直接用。
  // persist:false 用于"只查不写"的场景——主进程每 4 秒盯梢一次，不能每次都落盘。
  if (storeDir && out.length && o.persist !== false) {
    saveFound(storeDir, out.filter(x => x.score >= GAME_MIN_SCORE));
  }

  const envs = out.map(x => { const c = Object.assign({}, x); delete c.key; return c; });
  return { found: envs.length > 0, envs, saved: savedList.length, scannedDrives: drives.length };
}

module.exports = {
  probe, listDrives, isGameDir, gameScore, resolveGameDir,
  countCrash, countVersions, saveFound, loadSaved, addManual, forget,
  launcherBases, scanDisk, STORE_NAME, GAME_MIN_SCORE,
};
