/* ============================================================
   方块智算 · 主进程
   职责：扫描本机 Minecraft 崩溃日志目录 → 读取最近报告 → 交给界面诊断
   ============================================================ */
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const modLocator = require('./mod-locator');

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

/* ---------------- 内置候选目录（各启动器的默认位置） ---------------- */
function builtinRoots() {
  const roaming = process.env.APPDATA || '';
  const home = os.homedir();
  return [
    { name: '标准 .minecraft', dir: path.join(roaming, '.minecraft') },
    { name: 'PCL2', dir: path.join(roaming, 'PCL') },
    { name: 'HMCL', dir: path.join(roaming, '.hmcl') },
    { name: 'Prism Launcher', dir: path.join(roaming, 'PrismLauncher', 'instances') },
    { name: 'Modrinth App', dir: path.join(roaming, 'com.modrinth.instances') },
    { name: 'MultiMC', dir: path.join(roaming, '.multimc', 'instances') },
    { name: 'CurseForge', dir: path.join(roaming, 'CurseForge', 'minecraft', 'Instances') },
  ].filter(r => r.dir && fs.existsSync(r.dir))
   .map(r => ({ ...r, builtin: true }));
}

/* ---------------- 扫描：一个根目录下所有 crash-reports ----------------
   认两种常见结构：
     <root>/crash-reports/*.txt                     （单实例直挂）
     <root>/versions/<实例>/crash-reports/*.txt     （PCL2/HMCL 多实例）
     <root>/<实例>/crash-reports/*.txt              （MultiMC/Prism 实例目录）
------------------------------------------------------------------ */
const CRASH_FILE = /^crash-.*\.txt$/i;

function listCrashFiles(dir) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }

  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    if (e.name === 'crash-reports') {
      out.push(...readCrashDir(sub, e.name));
    } else if (e.name === 'versions' || e.name === 'instances' || e.name === 'InstanceFolder') {
      // 二级：多实例容器
      let subs = [];
      try { subs = fs.readdirSync(sub, { withFileTypes: true }).filter(x => x.isDirectory()); } catch {}
      for (const s of subs) {
        const cr = path.join(sub, s.name, 'crash-reports');
        if (fs.existsSync(cr)) out.push(...readCrashDir(cr, s.name));
      }
    }
  }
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
function scanAll() {
  const cfg = readCfg();
  const roots = [...builtinRoots(), ...(cfg.roots || []).filter(r => r.dir && fs.existsSync(r.dir))];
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
  return { reports: all, roots: perRoot };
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

/* ---------------- IPC ---------------- */
// 版本号：界面右下角显示，用来确认跑的是哪一版
ipcMain.handle('ver', () => app.getVersion());

ipcMain.handle('scan', () => scanAll());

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
      return { ok: true, content: buf.toString('utf8'), size: st.size, tail: st.size > TAIL };
    } finally { fs.closeSync(fd); }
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

/* 打开崩溃日志所在文件夹 */
ipcMain.handle('reveal', (_e, p) => {
  try { shell.showItemInFolder(p); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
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
