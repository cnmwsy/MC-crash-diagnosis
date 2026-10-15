/* ============================================================
   方块智算 · 主进程
   职责：扫描本机 Minecraft 崩溃日志目录 → 读取最近报告 → 交给界面诊断
   ============================================================ */
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const modLocator = require('./mod-locator');
const quar = require('./quarantine-mods');
const { auditInstance } = require('./instance-audit');
const debugTimeline = require('./debug-timeline');
const { decodeLog } = require('./log-decode');
/* 新增的一层：只负责"MC 装在哪"（官方/PCL2/HMCL/MultiMC·Prism/自定义/手动）。
   它不参与任何诊断判断，也不碰卦库 —— 诊断核心与算卦模块都不受影响。 */
const envProbe = require('./env-probe');

let win = null;

/* ---------------- 配置持久化（自定义游戏目录） ---------------- */
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');

/* 改名迁移：userData 目录跟着 productName 走，改名后旧目录就读不到了。
   而用户手动添加的游戏目录（E 盘之类）只存在这里，内置路径扫不到——
   不迁移的话，改名一次就等于把用户的扫描目标弄丢，表现为"扫不到任何崩溃报告"。
   所以：新路径没有配置时，回退去旧目录读，并顺手搬到新路径。 */
const LEGACY_APP_DIRS = ['崩溃算卦', 'mc-guaguo'];

function migrateLegacyCfg() {
  const now = cfgPath();
  if (fs.existsSync(now)) return;                     // 新路径已有配置，不动
  const roaming = app.getPath('appData');             // %APPDATA%，不是 userData
  for (const legacy of LEGACY_APP_DIRS) {
    const old = path.join(roaming, legacy, 'config.json');
    if (!fs.existsSync(old)) continue;
    try {
      const raw = fs.readFileSync(old, 'utf8').replace(/^\uFEFF/, '');
      const cfg = JSON.parse(raw);
      fs.mkdirSync(path.dirname(now), { recursive: true });
      fs.writeFileSync(now, JSON.stringify(cfg, null, 2), 'utf8');
      console.log('[config] 已从旧目录迁移:', old, '->', now);
      return;
    } catch (e) { /* 旧文件坏了就跳过，继续找下一个 */ }
  }
}

function readCfg() {
  try {
    // 去掉 UTF-8 BOM：记事本 / PowerShell 写出的文件都带 BOM，不去掉 JSON.parse 会直接抛错
    return JSON.parse(fs.readFileSync(cfgPath(), 'utf8').replace(/^\uFEFF/, ''));
  } catch { return { roots: [] }; }
}
function writeCfg(c) {
  try {
    fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
    fs.writeFileSync(cfgPath(), JSON.stringify(c, null, 2), 'utf8');
  } catch (e) { console.error('配置保存失败', e); }
}

/* ---------------- 已解决清单（0.9.11） ----------------
   crash-reports 是**历史档案**：Minecraft 崩一次就写一份 txt，你修好了它也**不会去删**。
   于是只要文件还在盘上，程序就永远把它当成"当前崩溃"——
     修好了 → 再打开 → 还是那份旧报告 → 永远回不到「没问题」，
     甚至会把几十天前的陈年旧账翻出来当新问题。
   程序无法自己知道"你修好了"，所以「已解决」必须由用户点一下确认，
   记进清单，下次扫描时跳过。
   指纹 = 路径 + mtime + size：同一个文件又崩出一份新的时指纹不匹配，
   保证"又崩了"绝不会被当年的"已解决"误吞。                          */
const solvedPath = () => path.join(app.getPath('userData'), 'solved.json');
const fpOf = f => `${f.path}|${Math.round(f.mtime || 0)}|${f.size || 0}`;

function readSolved() {
  try {
    const j = JSON.parse(fs.readFileSync(solvedPath(), 'utf8').replace(/^\uFEFF/, ''));
    return (j && Array.isArray(j.list)) ? j : { list: [] };
  } catch { return { list: [] }; }
}
function writeSolved(j) {
  try {
    fs.mkdirSync(path.dirname(solvedPath()), { recursive: true });
    fs.writeFileSync(solvedPath(), JSON.stringify(j, null, 2), 'utf8');
  } catch (e) { console.error('已解决清单保存失败', e); }
}

/* 过滤已解决 + 顺手把清单里已经不在盘上的条目清掉（否则清单只会越攒越长） */
function filterSolved(all) {
  const j = readSolved();
  const onDisk = new Set(all.map(fpOf));
  const kept = j.list.filter(x => onDisk.has(x.fp));   // 文件都没了就不用再记
  if (kept.length !== j.list.length) writeSolved({ list: kept });
  const keptSet = new Set(kept.map(x => x.fp));
  const open = all.filter(f => !keptSet.has(fpOf(f)));
  return { reports: open, solvedCount: all.length - open.length };
}

/* ---------------- 内置候选目录（各启动器的默认位置） ---------------- */
function builtinRoots() {
  const roaming = process.env.APPDATA || '';
  const home = os.homedir();
  const list = [
    { name: '标准 .minecraft', dir: path.join(roaming, '.minecraft') },
    { name: 'PCL2', dir: path.join(roaming, 'PCL') },
    { name: 'HMCL', dir: path.join(roaming, '.hmcl') },
    { name: 'Prism Launcher', dir: path.join(roaming, 'PrismLauncher', 'instances') },
    { name: 'Modrinth App', dir: path.join(roaming, 'com.modrinth.instances') },
    { name: 'MultiMC', dir: path.join(roaming, '.multimc', 'instances') },
    { name: 'CurseForge', dir: path.join(roaming, 'CurseForge', 'minecraft', 'Instances') },
  ];
  return dedupeRoots(list).filter(r => r.dir && fs.existsSync(r.dir))
                         .map(r => ({ ...r, builtin: true }));
}

/* ---------------- 磁盘浅搜：找非系统盘上的 .minecraft ----------------
   只认 %APPDATA% 是不够的：绝大多数玩家把 MC 装在 D/E 盘或 PCL 目录里，
   只读 AppData 在别人电脑上表现就是"什么都扫不到"。
   这里只走两层（盘根 → 一层，命中白名单才走第二层），开销可控。 */
const DISK_SUB_HINT = ['games', 'game', '游戏', 'minecraft', 'mc', '我的世界',
                       'pcl', 'pcl2', 'hmcl', 'prismlauncher', 'multimc',
                       'curseforge', 'modrinth', '软件', '单机游戏'];

function listDrives() {
  const drives = [];
  const homeRoot = path.parse(os.homedir()).root;      // 系统盘优先
  if (homeRoot) { try { if (fs.existsSync(homeRoot)) drives.push(homeRoot); } catch {} }
  for (let c = 67; c <= 90; c++) {                      // C..Z
    // 必须是 "D:\" 这种带冒号的盘符。漏掉冒号拼成 "D\" 会让 existsSync 全返回 false，
    // 表现为"磁盘浅搜一个都找不到"（踩过，别再犯）
    const d = String.fromCharCode(c) + ':' + path.sep;
    if (drives.indexOf(d) >= 0) continue;
    try { if (fs.existsSync(d)) drives.push(d); } catch {}
  }
  return drives;
}

/* drivesOverride 供测试注入"假盘"，好模拟别人的电脑；不传就扫真盘 */
function discoverRoots(drivesOverride) {
  const out = [];
  for (const drv of (drivesOverride || listDrives())) {
    let lvl1 = [];
    try { lvl1 = fs.readdirSync(drv, { withFileTypes: true }).filter(x => x.isDirectory()); }
    catch { continue; }
    for (const a of lvl1) {
      const na = a.name.toLowerCase();
      if (SKIP_DIRS.has(a.name) || na === 'appdata' || na === 'windows' || na === 'users') continue;
      const pa = path.join(drv, a.name);
      if (na === '.minecraft') { pushRoot(out, { name: a.name, dir: pa }); continue; }
      if (DISK_SUB_HINT.indexOf(na) < 0) continue;
      // 命中白名单后在里面递归找 .minecraft（最多再两层）。
      // "D:\游戏\MC\.minecraft" 这种三层结构很常见，只走两层会漏。
      scanForMinecraft(pa, 0, out);
    }
  }
  return out.map(r => ({ ...r, discovered: true }));
}

function scanForMinecraft(dir, depth, out) {
  if (depth > 2) return;
  let lvl = [];
  try { lvl = fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory()); }
  catch { return; }
  for (const b of lvl) {
    if (SKIP_DIRS.has(b.name)) continue;
    const pb = path.join(dir, b.name);
    if (b.name.toLowerCase() === '.minecraft') { pushRoot(out, { name: b.name, dir: pb }); continue; }
    scanForMinecraft(pb, depth + 1, out);
  }
}

function pushRoot(arr, r) {
  const key = path.normalize(r.dir).toLowerCase();
  if (arr.some(x => path.normalize(x.dir).toLowerCase() === key)) return;
  arr.push(r);
}
function dedupeRoots(list) {
  const out = [];
  for (const r of list) if (r && r.dir) pushRoot(out, r);
  return out;
}

/* ---------------- 扫描：一个根目录下所有 crash-reports ----------------
   旧实现只认"名字恰好等于 crash-reports 的直接子目录"，
   导致 Prism / MultiMC / Modrinth / CurseForge 的实例目录全被漏掉
   （容器下的子目录是实例名，不叫 crash-reports）。
   现在改成递归找任意层级的 crash-reports，深度上限 3，并剪掉大目录。
------------------------------------------------------------------ */
const CRASH_FILE = /^crash-.*\.txt$/i;
const MAX_DEPTH = 3;
const MAX_DIR_VISITS = 40000;                 // 大盘保护：目录访问计数上限
const SKIP_DIRS = new Set([
  'assets', 'libraries', 'resourcepacks', 'shaderpacks', 'saves', 'screenshots',
  'logs', 'cache', 'node_modules', '.git', '$Recycle.Bin',
  'System Volume Information', 'Windows', 'WinSxS', 'PerfLogs',
  'Program Files', 'Program Files (x86)',
]);
const CONTAINER_NAMES = new Set(['versions', 'instances', 'instancefolder', '.minecraft']);

let _visits = 0;

function findCrashDirs(root, depth, out) {
  if (depth > MAX_DEPTH || _visits > MAX_DIR_VISITS) return;
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
  _visits++;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const name = e.name;
    if (SKIP_DIRS.has(name)) continue;
    const full = path.join(root, name);
    if (name === 'crash-reports') { out.push(full); continue; }   // 命中就不再往下钻
    findCrashDirs(full, depth + 1, out);
  }
}

/* 实例名 = crash-reports 的父目录名；若父目录是容器名（versions/.minecraft 等）再往上一层 */
function instanceOf(crashDir) {
  const parentDir = path.dirname(crashDir);
  const parent = path.basename(parentDir);
  if (CONTAINER_NAMES.has(parent.toLowerCase())) {
    const gp = path.basename(path.dirname(parentDir));
    return gp || parent;
  }
  return parent;
}

function listCrashFiles(dir) {
  const dirs = [];
  findCrashDirs(dir, 0, dirs);
  const out = [];
  for (const d of dirs) out.push(...readCrashDir(d, instanceOf(d)));
  return out;
}

function readCrashDir(crashDir, instanceName) {
  let files = [];
  try { files = fs.readdirSync(crashDir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const f of files) {
    if (!f.isFile() || !CRASH_FILE.test(f.name)) continue;
    const full = path.join(crashDir, f.name);
    let st;
    try { st = fs.statSync(full); } catch { continue; }
    out.push({
      instance: instanceName,
      file: f.name,
      path: full,
      mtime: st.mtimeMs,
      size: st.size,
    });
  }
  return out;
}

/* ---------------- 汇总：所有根目录 → 全部崩溃报告（按时间倒序） ---------------- */
/* ---------------- 环境探测层（新增） ----------------
   把 env-probe 的结果转成扫描用的根目录。
   注意这里传 skipDisk + persist:false：磁盘浅搜交给下面的 discoverRoots，
   而且实时盯梢每 4 秒会调一次 scanAll，不能每次都落盘。          */
function envRoots() {
  try {
    const r = envProbe.probe({
      storeDir: app.getPath('userData'),
      skipDisk: true,          // 避免和 discoverRoots 重复扫盘
      persist: false,          // 只是查，不写
    });
    return r.envs.map(e => ({
      name: e.launcherName + ' · ' + e.name,
      dir: e.gameDir,
      env: e.launcher,
      fromEnv: true,
    }));
  } catch (e) { return []; }
}

function scanAll(drivesOverride) {
  _visits = 0;                                   // 每次扫描重置大盘保护计数
  const cfg = readCfg();
  const custom = (cfg.roots || []).filter(r => r.dir && fs.existsSync(r.dir))
                                  .map(r => ({ ...r, custom: true }));
  const roots = dedupeRoots([
    ...builtinRoots(),
    ...custom,
    ...envRoots(),                               // 新增：环境探测层（含上次保存的路径）
    ...discoverRoots(drivesOverride),
  ]);
  const seen = new Set();
  const all = [];
  const perRoot = [];

  for (const r of roots) {
    const found = listCrashFiles(r.dir);
    for (const f of found) {
      if (seen.has(f.path)) continue;   // 根目录互相嵌套时去重
      seen.add(f.path);
      all.push({ ...f, rootName: r.name, rootDir: r.dir });
    }
    perRoot.push({ ...r, count: found.length });
  }
  all.sort((a, b) => b.mtime - a.mtime);
  return { reports: all, roots: perRoot, scannedDirs: roots.length };
}

/* ---------------- 读一份报告的内容 ---------------- */
function readReport(p) {
  try {
    const raw = fs.readFileSync(p, 'utf8');
    return { ok: true, content: raw, size: raw.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/* ---------------- 实时盯梢：开着应用时也能发现「刚崩的那一次」 ----------------
   启动时只扫一次是不够的——玩家都是开着应用去打游戏，崩了以后不能要求他重启应用。
   做法：每 4 秒比对一次"最新报告指纹"（路径+修改时间+总数），变了就推给界面。
   只读几个目录的文件名和 stat，开销可以忽略。 */
const WATCH_MS = 4000;
let baseline = null, watchTimer = null;

function signature(r) {
  const top = r.reports[0];
  return top ? `${top.path}|${top.mtime}|${r.reports.length}` : `|${r.reports.length}`;
}
function watchTick() {
  let r;
  try { r = scanAll(); } catch { return; }
  const sig = signature(r);
  if (baseline === null) { baseline = sig; return; }   // 第一次只记基线，不打扰用户
  if (sig !== baseline) {
    baseline = sig;
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send('crash-new', r.reports[0] || null);
    }
  }
}

/* ---------------- 窗口 ---------------- */
function createWindow() {
  win = new BrowserWindow({
    // 开大一点：Electron 是 per-monitor DPI 感知的，物理像素 ≠ CSS 宽度，
    // 窗口开窄了中文长句会排到可视区外。宁可留白也不要切字。
    width: 1100, height: 750, minWidth: 900, minHeight: 620,
    backgroundColor: '#0b0b0c',   // 跟 UI 的煤炭黑一致，避免启动瞬间闪白
    title: '方块智算',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // --auto = 演示模式：起来就自动对最新那份报告起卦。
  // 注意别用 loadFile 的 search 选项——它对 search 不加"?"，拼出来是 index.htmlauto=1，
  // 页面 404 不报错、location.search 也是空的，--auto 就永远不生效。
  if (process.argv.includes('--auto')) {
    let q = '?auto=1';
    if (process.argv.includes('--ui-debug')) q += '&debug=1';
    if (process.env.UI_JUMP === '1') q += '&jump=1';   // 验证"打开错误位置"链路
    win.loadURL(require('url').pathToFileURL(path.join(__dirname, 'index.html')).href + q);
  } else {
    win.loadFile('index.html');
  }

  /* ── 导航与新窗口防护 ──
     这个 App 永远只显示本地 index.html，一次也不该被导航到别处。
     一旦被导航走（比如将来加了个能点开的链接、或者被注入的 HTML 触发跳转），
     那个页面会通过 preload 拿到全部 25 个 API —— 包括
     quarantine-mods（移动文件）、trash-folder（丢回收站）、read（读任意文件）。
     所以两道都堵上，这是 Electron 官方推荐的第一道防线，
     也是下面 isTrustedSender() 能起作用的前提。

     ⚠️ 2026-10-15 补：原先一条都没有（REA 扫描报 sender_validation=0 时
     顺带发现的）。当时还没被利用，纯粹是"还没走到那一步"，不等于安全。 */
  const APP_ORIGIN = require('url').pathToFileURL(path.join(__dirname, 'index.html')).href;
  const secLog = m => console.warn('[安全] ' + m);
  win.webContents.on('will-navigate', (ev, url) => {
    if (String(url).startsWith('file://') && String(url).includes('index.html')) return;
    ev.preventDefault();
    secLog('已拦截跳转：' + url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    /* 不在 App 内开新窗口。链接要开的话交给系统默认程序，
       但本 App 现在根本不渲染任何外链，所以直接拦掉最省事。 */
    secLog('已拦截新窗口请求：' + url);
    return { action: 'deny' };
  });
  win.webContents.on('will-attach-webview', (ev) => ev.preventDefault());

  /* 验证用：用 Electron 自己的 capturePage 出图。
     Win32 PrintWindow 抓这个窗口会失真（GPU 合成层取不到，格子渲染成蓝色、
     部分 DOM 直接丢帧），拿它截图会误判成 CSS bug。 */
  const shotPath = process.env.UI_SHOT;
  if (shotPath) {
    const dumpPath = process.env.UI_DUMP;
    if (dumpPath) {
      win.webContents.on('console-message', (_e, _lvl, msg) => {
        try { require('fs').appendFileSync(dumpPath, '[console] ' + msg + '\n'); } catch (e) {}
      });
      win.webContents.on('render-process-gone', (_e, d) => {
        try { require('fs').appendFileSync(dumpPath, '[crash] ' + JSON.stringify(d) + '\n'); } catch (e) {}
      });
    }
    const grab = () => setTimeout(() => {
      if (dumpPath) {
        const probe = "(function(){var t=[];" +
          "t.push('search='+location.search);" +
          "t.push('REPORTS='+(typeof REPORTS!=='undefined'?REPORTS.length:'undef'));" +
          "t.push('CURRENT='+(typeof CURRENT!=='undefined'?(CURRENT?CURRENT.instance:'null'):'undef'));" +
          "t.push('GUA='+(typeof GUA!=='undefined'?GUA.length:'undef'));" +
          "t.push('srcsLi='+document.querySelectorAll('#srcs li').length); t.push('errs='+JSON.stringify(window.__errs)); t.push('guaJsonLen='+(typeof GUA!=='undefined'?GUA.length:'u'));" +
          "t.push('guaguo='+(typeof window.guaguo));" +
          "t.push('scanTitle='+((document.getElementById('scanTitle')||{}).textContent));" +
          "t.push('pct='+((document.getElementById('pct')||{}).textContent));" +
          "t.push('stages='+document.querySelectorAll('#stages li').length);" +
          "t.push('grid='+document.querySelectorAll('#grid i').length);" +
          "t.push('dlog='+document.querySelectorAll('#dlog li').length);" +
          "t.push('dvTag='+((document.getElementById('dvTag')||{}).textContent));" +
          "t.push('scanH='+Math.round((document.getElementById('scan')||{getBoundingClientRect:function(){return{height:-1}}}).getBoundingClientRect().height));" +
          "t.push('DIVINE_ON='+(typeof DIVINE_ON!=='undefined'?DIVINE_ON:'u'));" +
          "t.push('LAST='+(typeof LAST_RESULT!=='undefined'?(LAST_RESULT?'set':'null'):'u'));" +
          /* 0.9.11 报告生命周期 */
          "t.push('SOLVED='+((typeof SOLVED!=='undefined'?SOLVED.allCount:'u')+'/'+((typeof SOLVED!=='undefined'?SOLVED.solvedCount:'u'))));" +
          "t.push('srcTag='+((document.getElementById('srcTag')||{}).textContent));" +
          "t.push('hInst='+((document.getElementById('hInst')||{}).textContent));" +
          "t.push('btnGo='+((document.getElementById('btnGo')||{}).disabled===true?'disabled':'enabled'));" +
          "t.push('btnSolved='+(document.getElementById('btnSolved')?'present':'absent'));" +
          "t.push('undoLi='+document.querySelectorAll('#srcs li.undo').length);" +
          "return t.join(' | ');})()";
        win.webContents.executeJavaScript(probe)
          .then(r => { try { require('fs').writeFileSync(dumpPath, 'PROBE: ' + r + '\n'); } catch (e) {} })
          .catch(e => { try { require('fs').writeFileSync(dumpPath, 'PROBE_ERR: ' + e.message + '\n'); } catch (x) {} });
      }
      win.webContents.capturePage().then(img => {
        try {
          fs.writeFileSync(shotPath, img.toPNG());
          console.log('[ui-shot] ' + shotPath);
        } catch (e) { console.log('[ui-shot] 失败: ' + e.message); }
        setTimeout(() => app.quit(), 400);
      }).catch(e => { console.log('[ui-shot] 捕获异常: ' + e.message); app.quit(); });
    }, Number(process.env.UI_SHOT_DELAY || 9000));
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => { setTimeout(grab, 300); });
    else grab();
  }
}
app.whenReady().then(() => {
  migrateLegacyCfg();          // 改名后先把旧的用户配置搬过来，否则自定义游戏目录会丢
  createWindow();
  // 基线先落一次：应用刚开时就把已有记录算作"旧的"
  try { baseline = signature(scanAll()); } catch {}
  if (!watchTimer) watchTimer = setInterval(watchTick, WATCH_MS);
});
app.on('before-quit', () => { if (watchTimer) { clearInterval(watchTimer); watchTimer = null; } });
app.on('window-all-closed', () => app.quit());

/* ---------------- IPC 来源校验 ----------------
   ⚠️ 2026-10-15 加。起因是一次外部扫描报告"26 个 ipcMain.handle 全都没有
   做 sender 身份验证"—— 属实，一个都没做。

   但要说清它到底防什么、不防什么，别自欺欺人：
     · 防的是「**另一个页面**在调用我们的 IPC」—— 比如窗口被导航到恶意站点、
       或者以后引入了 iframe/webview。
     · **防不了 XSS**：XSS 是在 index.html 里跑的，sender 就是 index.html，
       校验会放行。防 XSS 的是 renderer.js 里那个补全过的 esc()。
     所以这是**纵深防御**，不是主防线。主防线是：
       ① renderer 的 esc()（已补全 " ' ` =）
       ② BrowserWindow 的 will-navigate / setWindowOpenHandler 拦截（已加）
       ③ 这一层

   为什么用包装而不是逐个改 26 个 handler：
   逐个改要动 26 处、每个的第一参数都叫 _e（明确忽略），漏一个就等于没有，
   而且 diff 大到没法 review。包装是**一处**改完全部生效，不可能漏。

   注意必须在任何 ipcMain.handle() 之前安装，所以放在这一段的最前面。 */
(function installSenderGuard(){
  const APP_INDEX = require('url').pathToFileURL(path.join(__dirname, 'index.html')).href;
  const isTrusted = (event) => {
    try {
      /* senderFrame 才是"是谁在发"，event.sender 是"哪个窗口"，
         同一个窗口里的 iframe 是不同 senderFrame —— 这正是要拦的情况。 */
      const u = (event.senderFrame && event.senderFrame.url) || '';
      if (!u) return false;
      return String(u).startsWith('file://') && decodeURIComponent(u).indexOf('index.html') >= 0;
    } catch (e) { return false; }
  };
  const orig = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = function(channel, fn){
    return orig(channel, function(event, ...args){
      if (!isTrusted(event)){
        console.warn('[安全] 拦下来自不可信页面的 IPC：' + channel);
        return { ok: false, error: '调用来源不可信' };
      }
      return fn(event, ...args);
    });
  };
})();

/* ---------------- IPC ---------------- */
// 版本号：界面右下角显示，用来确认跑的是哪一版
ipcMain.handle('ver', () => app.getVersion());

/* scanAll() 保持"盘上有什么就返回什么"的纯净语义（回归测试直接调它，别改）。
   已解决的过滤只在这一层做，界面看到的就是"还有哪些没处理"。 */
ipcMain.handle('scan', () => {
  const r = scanAll();
  const f = filterSolved(r.reports);
  /* 顺带把还留着的隔离夹一起带出去。
     还原入口原来挂在渲染进程的内存变量上，关掉 App 按钮就没了 ——
     而文件还在盘上。隔离是持久的，还原入口也必须持久。 */
  let quarantines = [];
  try { quarantines = quar.findQuarantines(r.roots[0] || ''); } catch (e) { quarantines = []; }
  return {
    reports: f.reports,
    roots: r.roots,
    scannedDirs: r.scannedDirs,
    allCount: r.reports.length,      // 盘上总份数（含已解决）
    solvedCount: f.solvedCount,      // 本次被"已解决"挡掉的数量
    quarantines,                     // 还等着被还原/删除的隔离夹
  };
});

/* 标记为已解决：存指纹 + 便于回看的文件名/实例/时间 */
ipcMain.handle('solved-add', (_e, f) => {
  if (!f || !f.path) return { ok: false, error: '缺少 path' };
  const j = readSolved();
  const fp = fpOf(f);
  if (!j.list.some(x => x.fp === fp)) {
    j.list.push({
      fp, path: f.path,
      file: f.file || path.basename(f.path),
      instance: f.instance || '',
      at: Date.now(),
    });
    writeSolved(j);
  }
  return { ok: true, total: j.list.length };
});

/* 撤销：把已解决清单整个清空（用户点错了 / 想重新看老报告） */
ipcMain.handle('solved-clear', () => {
  const n = readSolved().list.length;
  writeSolved({ list: [] });
  return { ok: true, cleared: n };
});

ipcMain.handle('solved-list', () => readSolved().list);

ipcMain.handle('read', (_e, p) => {
  if (!p || typeof p !== 'string') return { ok: false, error: '路径无效' };
  const r = readReport(p);
  return r.ok ? { ok: true, content: r.content } : r;
});

/* ---------------- latest.log：只取尾部，别把几百 MB 塞进 IPC ----------------
   玩家崩的那一行几乎总在文件末尾；全量读既慢又会撑爆渲染进程内存。 */
ipcMain.handle('latest-log', (_e, a) => {
  const reportPath = a && a.reportPath;
  if (!reportPath || typeof reportPath !== 'string') return { ok: false, error: '缺少 reportPath' };
  const dir = path.resolve(path.dirname(reportPath), '..', 'logs');   // <实例>/logs/latest.log
  const p = path.join(dir, 'latest.log');
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return { ok: false, error: 'latest.log 不是文件' };
    const TAIL = 512 * 1024;                       // 尾部 512 KB 足够覆盖崩溃现场
    const fd = fs.openSync(p, 'r');
    try {
      const len = Math.min(st.size, TAIL);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      /* 中文环境下 MC 的日志是 GBK（日期写成「287月2026」），
         硬解 utf8 会让时间戳全变乱码，正则全部失配。 */
      const dec = decodeLog(buf);
      return { ok: true, content: dec.text, encoding: dec.encoding,
               size: st.size, tail: st.size > TAIL };
    } finally { fs.closeSync(fd); }
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

/* ---------------- debug.log：降级链第三级 ----------------
   没有 crash-report 时，latest.log 之后还能靠它。
   它比 latest.log 大几十倍，所以**不能整读**：只取尾部一段喂给纯函数做时间线提取。
   判定逻辑全在 debug-timeline.js（纯函数、可单测），这里只负责安全地把文件尾巴取出来。 */
const DEBUG_TAIL = 8 * 1024 * 1024;              // 8MB 尾巴，够覆盖一次崩溃现场
ipcMain.handle('debug-log', (_e, a) => {
  const reportPath = a && a.reportPath;
  if (!reportPath || typeof reportPath !== 'string') return { ok: false, error: '缺少 reportPath' };
  const dir = path.resolve(path.dirname(reportPath), '..', 'logs');
  const p = path.join(dir, 'debug.log');
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return { ok: false, error: 'debug.log 不是文件' };
    const fd = fs.openSync(p, 'r');
    let text;
    let encoding = 'utf8';
    let truncated = false;
    try {
      const len = Math.min(st.size, DEBUG_TAIL);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      truncated = st.size > len;
      /* GBK 兜底：中文环境的 MC 日志不是 UTF-8，乱码会让时间线全废 */
      const dec = decodeLog(buf);
      text = dec.text; encoding = dec.encoding;
    } finally { fs.closeSync(fd); }
    const tl = debugTimeline.extractTimeline(text, { truncated });
    return { ok: true, size: st.size, encoding, truncated: truncated || tl.truncated, timeline: tl };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

/* ---------------- 截取错误行上下文，供底部日志坞高亮 ---------------- */
ipcMain.handle('snippet', (_e, a) => {
  const p = a && a.path, line = a && a.line;
  if (!p || typeof p !== 'string') return { ok: false, error: '路径无效' };
  const before = Math.max(0, Number(a.before) || 7);
  const after  = Math.max(0, Number(a.after)  || 7);
  const r = readReport(p);
  if (!r.ok) return r;
  const rows = r.content.split(/\r?\n/);
  const target = Math.min(Math.max(1, Number(line) || 1), rows.length);
  const from = Math.max(1, target - before);
  const to   = Math.min(rows.length, target + after);
  return { ok: true, from, to, line: target, rows: rows.slice(from - 1, to) };
});

/* ---------------- 用系统默认程序打开文件 ---------------- */
ipcMain.handle('open-path', (_e, p) => {
  if (!p || typeof p !== 'string' || !fs.existsSync(p)) return { ok: false, error: '文件不存在' };
  shell.openPath(p);
  return { ok: true };
});

/* ---------------- 定位元凶模组文件 ----------------
   实现挪到 mod-locator.js（要能单测）。要点：按"包含"匹配，不能用开头匹配——
   很多模组文件名带前缀，例如 [实体声音特性] entity_sound_features-0.8.2-1.21.9-forge.jar */
function locateModFile(reportPath, modid, jarName){
  return modLocator.locateModFile(reportPath, modid, jarName);
}

ipcMain.handle('locate-mod', (_e, a) => {
  if(!a || !a.reportPath) return { ok: false };
  const p = locateModFile(a.reportPath, a.modid, a.jar);
  if(p) return { ok: true, path: p };
  // 找不到那个 jar 也别干瞪眼：把 mods 目录交出去，至少把人带对地方
  const md = modLocator.findModsDir(a.reportPath);
  return md ? { ok: false, modsDir: md } : { ok: false };
});

/* ---------------- 实例体检 ----------------
   和崩溃报告**并行**的检查：直接读实例的 mods 目录。
   崩溃报告一次只报第一个撞上的问题（Forge 排序器走到谁就报谁），
   同一个实例里的混装 / 重复模组它压根看不到 —— 那些要自己看文件夹。

   实例目录从报告路径往上推：<实例>/crash-reports/xxx.txt → <实例> */
ipcMain.handle('audit-instance', (_e, a) => {
  if(!a || !a.reportPath) return { ok: false, reason: '没有报告路径' };
  try{
    const instDir = path.resolve(path.dirname(a.reportPath), '..');
    const r = auditInstance(instDir, { deep: a.deep !== false });
    return { ok: true, ...r };
  }catch(e){
    return { ok: false, reason: (e && e.message) || String(e) };
  }
});

/* 在文件夹中定位文件
   ⚠️ 2026-10-01 修：原来直接把路径丢给 shell.showItemInFolder，
      文件不存在时它**静默什么都不做**且不抛异常，于是这里返回 ok:true ——
      玩家看到的是"点了没反应"，界面也没法提示。
      现在先查存在性：不在了就退回打开 mods 文件夹，如实告诉调用方。 */
ipcMain.handle('reveal', (_e, a) => {
  const p = (a && typeof a === 'object') ? a.path : a;
  const dir = (a && typeof a === 'object') ? a.fallbackDir : null;
  if(!p) return { ok: false, error: '没有路径' };
  try{
    if(fs.existsSync(p)){
      shell.showItemInFolder(p);
      return { ok: true, shown: 'file' };
    }
    if(dir && fs.existsSync(dir)){
      shell.openPath(dir);
      return { ok: true, shown: 'dir', error: '那个文件已经不在了（可能被你删掉了），已改为打开它所在的 mods 文件夹' };
    }
    return { ok: false, error: '文件和 mods 文件夹都找不到了，实例可能整个被移动或删除了' };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

/* 单独打开 mods 文件夹（体检结果里每一条都要用） */
ipcMain.handle('reveal-mods', (_e, p) => {
  if(!p) return { ok: false, error: '没有路径' };
  try{
    if(!fs.existsSync(p)) return { ok: false, error: 'mods 文件夹不存在：' + p };
    shell.openPath(p);
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});
/* 隔离 / 还原：逻辑在 quarantine-mods.js（纯 fs，可以单测）。
   这里只做 IPC 转发。隔离夹为什么放在实例根目录而不是 mods 里面、
   为什么不覆盖同名文件，都写在那个文件顶部。 */
ipcMain.handle('quarantine-mods', (_e, a) => {
  if(!a) return { ok: false, error: '参数不对' };
  return quar.quarantine(a.modsDir, a.files, {
    targetDir: a.targetDir, instance: a.instance, reasons: a.reasons
  });
});

ipcMain.handle('restore-mods', (_e, a) => {
  if(!a) return { ok: false, error: '参数不对' };
  return quar.restore(a.dir, a.modsDir, a.only);
});

/* 整个文件夹丢进回收站（不是硬删除，用户还能从回收站捞回来） */
ipcMain.handle('trash-folder', async (_e, p) => {
  if(!p) return { ok: false, error: '没有路径' };
  try{
    if(!fs.existsSync(p)) return { ok: false, error: '文件夹已经不在了' };
    await shell.trashItem(p);
    return { ok: true };
  } catch(e){ return { ok: false, error: String(e && e.message || e) }; }
});

/* 读文件修改时间（重复模组里判断哪份是新的） */
ipcMain.handle('file-mtime', (_e, p) => {
  try{ return fs.statSync(p).mtimeMs; }
  catch (e) { return 0; }
});

/* 写剪贴板。
   为什么需要它：Explorer 里**多选高亮在 Electron 里做不到** ——
   showItemInFolder 官方文档写的是"如果可能，请选择文件"（best-effort），
   explorer.exe /select, 也只支持单文件。没有可靠的多选 API。
   所以"一眼看出哪几个要删"只能靠筛选：把关键词复制走，
   用户粘到 Explorer 搜索框里，就只剩那几个文件显示了。 */
ipcMain.handle('copy-text', (_e, s) => {
  try{ clipboard.writeText(String(s == null ? '' : s)); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

/* 在 mods 目录里留一份「待删清单」文本。
   玩家在 App 里看到清单、切到 Explorer 还要自己比对文件名，很容易漏。
   直接在 mods 目录里放一个 txt，打开文件夹第一眼就看得见。
   只在用户点了按钮时才写，不会自己往人家游戏目录塞东西。 */
ipcMain.handle('write-todo', (_e, a) => {
  if(!a || !a.modsDir || !Array.isArray(a.files)) return { ok: false, error: '参数不对' };
  const target = path.join(a.modsDir, '方块智算-待删清单.txt');
  try{
    const lines = [];
    lines.push('方块智算 · 实例体检发现的问题');
    lines.push('实例：' + (a.instance || ''));
    lines.push('生成时间：' + new Date().toLocaleString('zh-CN'));
    lines.push('');
    lines.push('== 下面这些文件需要处理 ==');
    (a.files || []).forEach(f => lines.push('  [ ] ' + f));
    if(a.notes) lines.push('');
    if(Array.isArray(a.notes)) a.notes.forEach(n => lines.push('  · ' + n));
    lines.push('');
    lines.push('处理完删掉这个 txt 即可。删完切回方块智算会自动重新体检。');
    fs.writeFileSync(target, lines.join('\r\n'), 'utf8');
    return { ok: true, path: target };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
});

/* 添加自定义游戏目录 */
ipcMain.handle('pick-root', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择 Minecraft 游戏目录（含 versions 的那一层）',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const dir = r.filePaths[0];
  const cfg = readCfg();
  if (!cfg.roots.some(x => x.dir === dir)) {
    cfg.roots.push({ name: path.basename(dir) || '自定义目录', dir });
    writeCfg(cfg);
  }
  return { ok: true, dir };
});

// 当前配置
ipcMain.handle('config', () => ({ roots: readCfg().roots || [] }));

/* ---- 环境探测层 IPC（新增层，诊断核心不受影响） ---- */

/* 完整探测一次：官方 / PCL2 / HMCL / MultiMC·Prism / 自定义路径，并落盘 */
ipcMain.handle('probe-env', () => {
  try {
    return envProbe.probe({ storeDir: app.getPath('userData') });
  } catch (e) {
    return { found: false, envs: [], saved: 0, scannedDrives: 0, error: String(e.message || e) };
  }
});

/* 找不到时手动选一个目录：校验 + 存下来，下次自动用 */
ipcMain.handle('env-pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择 Minecraft 游戏目录（含 versions / saves 的那一层）',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const res = envProbe.addManual(app.getPath('userData'), r.filePaths[0]);
  return res;
});

/* 移除某个已保存的目录 */
ipcMain.handle('env-forget', (_e, dir) => {
  try { return { ok: true, left: envProbe.forget(app.getPath('userData'), dir) }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
});

/* GFDL 1.3 要求：使用受该协议保护的文档时，必须随附一份完整的协议全文。
   卦库语料源自 crashmc.com（GlobeMC / 河豚分析，GFDL 1.3），
   所以协议正文必须打进包里、并且在应用内可直接查看，不能只放一行"来源"。 */
ipcMain.handle('license-text', () => {
  try {
    return fs.readFileSync(path.join(__dirname, 'assets', 'GFDL-1.3.txt'), 'utf8');
  } catch (e) {
    return '';
  }
});

/* ---------------- 测试出口 ----------------
   扫描是"在别人电脑上什么都找不到"的头号嫌疑，必须能单测。
   这里把真函数交出去，测试直接用，不复制逻辑。 */
module.exports = {
  scanAll, listCrashFiles, findCrashDirs, instanceOf,
  builtinRoots, discoverRoots, listDrives, readCfg,
  /* 报告生命周期（0.9.11）：已解决清单 */
  fpOf, filterSolved, readSolved, writeSolved, solvedPath,
};
