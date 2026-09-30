/* ============================================================
   模拟"别人的电脑"：把真实世界的安装位置全造一遍，看能找到多少
   覆盖：C 盘 / E 盘 / 官方启动器 / PCL / HMCL / Prism / MultiMC
        / Modrinth / CurseForge / 奇葩自定义路径
   测的是 main.js 的真实扫描函数（桩替换 electron），不复制逻辑。
   ============================================================ */
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

let PASS = 0, FAIL = 0;
const ok = (name, cond, extra) => {
  if (cond) { PASS++; console.log('  [OK]   ' + name); }
  else { FAIL++; console.log('  [FAIL] ' + name + (extra ? '  -> ' + extra : '')); }
};

/* ---------- 造一台"别人的电脑" ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-pc-'));
const C = path.join(tmp, 'C');
const E = path.join(tmp, 'E');
const APPDATA = path.join(C, 'Users', 'player', 'AppData', 'Roaming');

const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (dir, tag) => fs.writeFileSync(path.join(dir, 'crash-2026-01-01-' + tag + '.txt'),
  'java.lang.RuntimeException: ' + tag + '\n\tat net.minecraft.client.main.Main.main(Main.java:1)');

// ── C 盘 ────────────────────────────────
put(mk(APPDATA, '.minecraft', 'crash-reports'), 'official');            // 官方启动器默认位置
put(mk(APPDATA, '.minecraft', 'versions', '1.21.1', 'crash-reports'), 'official-inst');
put(mk(APPDATA, 'PrismLauncher', 'instances', 'modpack-a', '.minecraft', 'crash-reports'), 'prism');
put(mk(APPDATA, 'CurseForge', 'minecraft', 'Instances', 'pack-b', 'crash-reports'), 'curseforge');
put(mk(APPDATA, '.multimc', 'instances', 'inst-c', 'crash-reports'), 'multimc');
put(mk(APPDATA, 'com.modrinth.instances', 'inst-d', '.minecraft', 'crash-reports'), 'modrinth');
mk(APPDATA, '.hmcl');                                                   // HMCL 配置目录（本身不是游戏目录）
put(mk(C, '我的世界', '.minecraft', 'versions', 'forge-1.21', 'crash-reports'), 'c-mcworld');
put(mk(C, 'Games', '.minecraft', 'crash-reports'), 'c-games');

// ── E 盘 ────────────────────────────────
put(mk(E, '我的世界', '.minecraft', 'crash-reports'), 'e-mcworld');
put(mk(E, 'PCL', '.minecraft', 'versions', '1.21.1-Forge', 'crash-reports'), 'e-pcl');
put(mk(E, 'HMCL', '.minecraft', 'crash-reports'), 'e-hmcl');
put(mk(E, 'Minecraft', '.minecraft', 'crash-reports'), 'e-minecraft');
put(mk(E, '游戏', 'MC', '.minecraft', 'crash-reports'), 'e-game-mc');
// 奇葩：名字不沾边的深层自定义目录（这是浅搜的已知盲区）
put(mk(E, '随便什么名字', '子目录', '.minecraft', 'crash-reports'), 'e-weird');

/* ---------- 装桩，加载真实 main.js ---------- */
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') {
    const ud = path.join(tmp, 'userdata'); fs.mkdirSync(ud, { recursive: true });
    return {
      app: { getPath: () => ud, whenReady: () => Promise.resolve(), on: () => {}, quit: () => {} },
      BrowserWindow: function () { return { isDestroyed: () => false, webContents: { send: () => {} }, loadFile: () => {} }; },
      ipcMain: { handle: () => {} }, dialog: {},
      shell: { showItemInFolder: () => {}, openPath: () => {} },
    };
  }
  return origLoad.apply(this, arguments);
};
process.env.APPDATA = APPDATA;          // 模拟别人的 Roaming
const main = require('./main.js');
Module._load = origLoad;

const DRIVES = [C + path.sep, E + path.sep];

console.log('\n一、内置候选（各启动器在 %APPDATA% 的默认位置）');
const built = main.builtinRoots();
const bNames = built.map(r => r.name);
console.log('   找到: ' + bNames.join(' / '));
ok('官方启动器 .minecraft', bNames.includes('标准 .minecraft'));
ok('Prism Launcher', bNames.includes('Prism Launcher'));
ok('CurseForge', bNames.includes('CurseForge'));
ok('MultiMC', bNames.includes('MultiMC'));
ok('Modrinth App', bNames.includes('Modrinth App'));

console.log('\n二、磁盘浅搜（C 盘 + E 盘）');
const disc = main.discoverRoots(DRIVES);
const dDirs = disc.map(r => r.dir);
console.log('   找到 ' + disc.length + ' 个:');
disc.forEach(r => console.log('     ' + path.relative(tmp, r.dir)));
// 一律用"相对这台假电脑"的路径判断，别用绝对路径
// （临时目录本身在 C:\Users\... 下，绝对路径做 includes 会误判）
const relOf = (d) => path.relative(tmp, d).toLowerCase();
const dRel = dDirs.map(relOf);
const has = (frag) => dRel.some(d => d.indexOf(frag.toLowerCase()) >= 0);
ok('C 盘 我的世界\\.minecraft', has(path.join('C', '我的世界', '.minecraft')));
ok('C 盘 Games\\.minecraft', has(path.join('C', 'Games', '.minecraft')));
ok('E 盘 我的世界\\.minecraft', has(path.join('E', '我的世界', '.minecraft')));
ok('E 盘 PCL\\.minecraft', has(path.join('E', 'PCL', '.minecraft')));
ok('E 盘 HMCL\\.minecraft', has(path.join('E', 'HMCL', '.minecraft')));
ok('E 盘 Minecraft\\.minecraft', has(path.join('E', 'Minecraft', '.minecraft')));
ok('E 盘 游戏\\MC\\.minecraft（三层，已支持）', has(path.join('E', '游戏', 'MC', '.minecraft')));
ok('不会误把 Users 当游戏目录', !dRel.some(d => d.indexOf('users') >= 0));

console.log('\n三、全盘汇总 scanAll()');
const r = main.scanAll(DRIVES);
console.log('   扫到目录 ' + r.scannedDirs + ' 个，报告 ' + r.reports.length + ' 份');
r.roots.filter(x => x.count > 0).forEach(x =>
  console.log('     [' + x.count + '] ' + path.relative(tmp, x.dir)));

// 用"文件名里是否含 -tag.txt"判断，别用正则剥前缀（剥错会误判）
const got = (t) => r.reports.some(f => f.file.indexOf('-' + t + '.txt') >= 0);
ok('官方启动器（Roaming\\.minecraft）', got('official'));
ok('官方启动器多实例 versions\\1.21.1', got('official-inst'));
ok('Prism', got('prism'));
ok('CurseForge', got('curseforge'));
ok('MultiMC', got('multimc'));
ok('Modrinth', got('modrinth'));
ok('E 盘 游戏\\MC 三层结构', got('e-game-mc'));
ok('C 盘 我的世界', got('c-mcworld'));
ok('C 盘 Games', got('c-games'));
ok('E 盘 我的世界', got('e-mcworld'));
ok('E 盘 PCL', got('e-pcl'));
ok('E 盘 HMCL', got('e-hmcl'));
ok('E 盘 Minecraft', got('e-minecraft'));

console.log('\n四、已知盲区（诚实记录，不是 bug）');
ok('深层奇葩路径确实扫不到（需手动添加目录）', !got('e-weird'));
ok('scannedDirs > 0 → 界面显示"没问题"而非"未找到"', r.scannedDirs > 0);

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log('\n────────────────────────');
console.log(`通过 ${PASS} 项，失败 ${FAIL} 项`);
process.exit(FAIL ? 1 : 0);
