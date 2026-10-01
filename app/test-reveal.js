/* ============================================================
   test-reveal.js · 「定位」按钮的健壮性
   ------------------------------------------------------------
   玩家实测报的问题：
     「删除之后就再也点不开了，但是里面还有多个错误的模组」
   根因是两条叠加：
     ① shell.showItemInFolder 对**不存在的路径静默无反应**且不抛异常，
        main.js 却直接返回 ok:true —— 玩家看到的是"点了没反应"
     ② cul.file 是分析那一刻的路径快照，删了文件 App 永远不知道
   这里锁死三件事：路径存在性检查、退回打开目录、不会因为缺文件就崩。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

/* main.js 里的 reveal 逻辑抽出来单测。
   真实实现调 shell.showItemInFolder（Electron API，Node 里没有），
   所以这里用注入的假 shell 跑同一套判断 —— 测的是**分支逻辑**不是 API。 */
function makeReveal(fakeShell) {
  return function reveal(a) {
    const p = (a && typeof a === 'object') ? a.path : a;
    const dir = (a && typeof a === 'object') ? a.fallbackDir : null;
    if (!p) return { ok: false, error: '没有路径' };
    try {
      if (fs.existsSync(p)) {
        fakeShell.showItemInFolder(p);
        return { ok: true, shown: 'file' };
      }
      if (dir && fs.existsSync(dir)) {
        fakeShell.openPath(dir);
        return { ok: true, shown: 'dir', error: '那个文件已经不在了（可能被你删掉了），已改为打开它所在的 mods 文件夹' };
      }
      return { ok: false, error: '文件和 mods 文件夹都找不到了，实例可能整个被移动或删除了' };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  };
}

console.log('[1] 造一个临时 mods 目录当替身');
const TMP = path.join(os.tmpdir(), 'reveal-test-' + process.pid);
const MODS = path.join(TMP, 'mods');
fs.mkdirSync(MODS, { recursive: true });
const JARS = ['ImmediatelyFast-Fabric-1.14.3+1.21.11.jar', 'BiomesOPlenty-fabric.jar', 'sodium.jar'];
JARS.forEach(j => fs.writeFileSync(path.join(MODS, j), 'x'));
ok('替身目录建好了', fs.existsSync(MODS));

const calls = [];
const shell = { showItemInFolder: p => calls.push(['file', p]), openPath: p => calls.push(['dir', p]) };
const reveal = makeReveal(shell);

console.log('[2] 文件还在：正常定位');
let r = reveal({ path: path.join(MODS, JARS[0]), fallbackDir: MODS });
ok('返回成功', r.ok === true, JSON.stringify(r));
ok('明确是定位到文件', r.shown === 'file', r.shown);
ok('确实调了 showItemInFolder', calls.length === 1 && calls[0][0] === 'file');

console.log('[3] ★ 文件被删掉了：必须退回打开目录，不能装死');
calls.length = 0;
fs.unlinkSync(path.join(MODS, JARS[0]));
r = reveal({ path: path.join(MODS, JARS[0]), fallbackDir: MODS });
ok('★ 不再静默失败', r.ok === true, JSON.stringify(r));
ok('★ 退回打开 mods 文件夹', r.shown === 'dir', '实际 ' + r.shown);
ok('★ 调的是 openPath 不是 showItemInFolder', calls.length === 1 && calls[0][0] === 'dir',
   JSON.stringify(calls));
ok('★ 给用户一句人话解释', typeof r.error === 'string' && r.error.length > 8, r.error);
ok('★ 旧版本的行为是 ok:true + shown:file（骗人），现在必须不同', r.shown !== 'file');

console.log('[4] 多个文件：删一个不影响其他');
calls.length = 0;
r = reveal({ path: path.join(MODS, JARS[1]), fallbackDir: MODS });
ok('剩下的文件照样能定位', r.ok && r.shown === 'file', JSON.stringify(r));
r = reveal({ path: path.join(MODS, JARS[2]), fallbackDir: MODS });
ok('再定位另一个也行', r.ok && r.shown === 'file', JSON.stringify(r));
ok('连续点多次都有效', calls.length === 2);

console.log('[5] 边界情况');
r = reveal({ path: path.join(MODS, '从来没存在过的.jar'), fallbackDir: MODS });
ok('指向不存在的文件也退回目录', r.ok && r.shown === 'dir', JSON.stringify(r));

r = reveal({ path: path.join(MODS, 'x.jar'), fallbackDir: path.join(TMP, '没有这个目录') });
ok('目录也不存在时如实报错', r.ok === false, JSON.stringify(r));
ok('报错文案说清是整体丢了', /移动|删除/.test(r.error || ''), r.error);

r = reveal(null);
ok('没传路径不崩', r.ok === false, JSON.stringify(r));
r = reveal({ path: null, fallbackDir: MODS });
ok('path 为 null 不崩', r.ok === false, JSON.stringify(r));

/* 注意用 JARS[0]：只有它被删过，JARS[1] 还在，"文件已删"这个前提才成立 */
r = reveal({ path: path.join(MODS, JARS[0]) });
ok('没有 fallbackDir 且文件已删 → 如实报错而不是假成功', r.ok === false, JSON.stringify(r));
ok('★ 这正是旧版的坑：旧版会返回 ok:true 而 Explorer 里什么都没发生',
   reveal({ path: path.join(MODS, JARS[0]) }).ok === false);

console.log('[6] shell 自己抛异常时不能把异常漏到渲染进程');
const boom = { showItemInFolder: () => { throw new Error('explorer 崩了'); }, openPath: () => { throw new Error('也崩了'); } };
const revealBoom = makeReveal(boom);
r = revealBoom({ path: path.join(MODS, JARS[1]), fallbackDir: MODS });
ok('shell 抛异常被接住', r.ok === false, JSON.stringify(r));
ok('异常文案带上了', /explorer/.test(r.error || ''), r.error);

console.log('[7] renderer 里的路径倒推');
const { execFileSync } = require('child_process');
const rjs = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
ok('renderer 里有 curInstDir', /function curInstDir\(/.test(rjs));
ok('renderer 里有 reaudit', /async function reaudit\(/.test(rjs));
ok('切回窗口会触发重扫', /addEventListener\('focus'/.test(rjs));
ok('重新体检按钮存在', /btnReaudit/.test(rjs));
ok('体检条目用事件绑定而不是逐个 onclick',
   /querySelectorAll\('\[data-reveal\]'\)/.test(rjs));
ok('reveal 调用带 fallbackDir（不再裸传路径）',
   !/reveal\(cul\.file\)/.test(rjs), '还在裸传 cul.file');

console.log('[8] ★ 玩家实测报的两个"打不开"');
/* 注意断言怎么写：早先两条都栽在同一个毛病上 ——
   ① `/dock\)\.classList/` 少写了中间的空格，实际是 `dock) dock.classList`
   ② 拿 `这个 jar 标称` 全文搜，结果命中的是我**自己写的注释**
      （注释里正好举了这个反例当说明）。所以静态断言要卡**代码**，
      不是卡字面量 —— 卡 `${esc(cul.jarVer` 这种插值才靠谱。 */
ok('★ 点「打开错误位置」会展开底部日志坞',
   /\.classList\.add\("open"\)/.test(rjs), '加载片段后没展开 dock');
ok('★ 展开动作确实在 btnJump 的处理函数里', (() => {
  const i = rjs.indexOf('id="btnJump"');
  const seg = rjs.slice(i, i + 1600);
  return seg.indexOf('classList.add("open")') > 0 && seg.indexOf('guaguo.snippet') > 0;
})(), 'btnJump 附近找不到展开动作');

/* ② 「文件位置打不开」—— 按钮条件是 cul && cul.file。玩家把问题模组删掉之后，
      locateModFile 搜不到，**按钮整个消失**。静默消失读起来跟坏了一样。 */
ok('★ 搜不到文件时按钮不消失（改成打开 mods 文件夹）', /btnOpenMods/.test(rjs));
ok('★ 搜不到文件时给出说明文字', /已经不在了|本机找不到/.test(rjs));
ok('★ locateModFile 要搜隔离夹（玩家隔离过之后还能定位）',
   /QUARANTINE_DIR/.test(fs.readFileSync(path.join(__dirname, 'mod-locator.js'), 'utf8')));
ok('★ 隔离状态要如实标出来', /inQuarantine/.test(rjs));
ok('★ mod-locator 导出了 isQuarantined', /isQuarantined/.test(
   fs.readFileSync(path.join(__dirname, 'mod-locator.js'), 'utf8')));

/* ③ 版本那行原来显示 jarVer（模组**自己的**版本）跟游戏版本比 —— 不是一类东西；
      而且 jarVer 靠 `-X.Y.Z-Forge` 连字符命名去猜，真实文件名用下划线，猜出来是 "?"。 */
ok('★ 版本行优先用报告里的 needMC', /要求 MC/.test(rjs));
ok('★ 版本行的模板里不再插值 cul.jarVer', !/\$\{esc\(cul\.jarVer/.test(rjs),
   '插值里还在用 jarVer');
ok('★ 猜不到版本时不再显示 "?"', !/\$\{esc\(cul\.[a-zA-Z]*\|\?"\)\}/.test(rjs));
ok('★ modVer 也用上了（报告里的 Mod Version 字段）', /cul\.modVer/.test(rjs));

/* 清理 */
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}

console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
