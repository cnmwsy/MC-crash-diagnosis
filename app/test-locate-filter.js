/* ============================================================
   test-locate-filter.js · 「一眼看出要删哪些」这组功能
   ------------------------------------------------------------
   玩家反馈：「文件夹能打开，但不标明的话怎么看得出来是哪个模组需要删掉」
   根因：Explorer 里没法多选高亮（官方文档：showItemInFolder 是
   "如果可能，请选择文件"，best-effort；explorer /select 只支持单文件）。
   所以解法是"筛选"：复制关键词 → 粘到 Explorer 搜索框 → 只剩要删的显示。

   这里验三件事：
     ① distinctWord 抽出来的词，在该实例真实 mods 目录里**搜得到**，
        而且**不会**误伤不该删的文件
     ② 同一个模组的不同版本能归到同一个筛选词
     ③ 重复模组里挑得出的"留哪个"确实是最新的
   ============================================================ */
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

/* ── 从 renderer.js 里抽出这两个纯函数，测的是产品真正在跑的那份 ── */
const rjs = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
function grab(name) {
  const a = rjs.indexOf('function ' + name);
  if (a < 0) throw new Error('renderer.js 里找不到 ' + name);
  let d = 0, i = rjs.indexOf('{', a), end = -1;
  for (let j = i; j < rjs.length; j++) {
    const c = rjs[j];
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) { end = j + 1; break; } }
  }
  return rjs.slice(a, end);
}
const distinctWord = new Function(grab('distinctWord') + '\nreturn distinctWord;')();
const pickNewer = new Function(grab('pickNewer') + '\nreturn pickNewer;')();
const buildFilterSrc = rjs.match(/function buildFilter\([\s\S]*?\n\}/);

console.log('[1] distinctWord：抽出来的词要能定位到文件');
const CASES = [
  ['ImmediatelyFast-Fabric-1.14.3+1.21.11.jar', 'ImmediatelyFast'],
  ['[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar', 'BiomesOPlenty'],
  ['[舒适用品] comforts-neoforge-16.0.0+26.2.jar', 'comforts'],
  ['[Macaw的桥梁] mcw-bridges-3.1.2-mc26.3neoforge.jar', 'mcw-bridges'],
  ['[一键背包整理Next] InventoryProfilesNext-neoforge-1.21.11-2.2.3.jar', 'InventoryProfilesNext'],
  ['VNC-1.2.1.jar', 'VNC'],
];
CASES.forEach(([f, want]) => {
  const w = distinctWord(f);
  ok('抽出的词包含文件本体: ' + f.slice(0, 40), w.toLowerCase().includes(want.toLowerCase()),
     '实际 "' + w + '"，期望含 "' + want + '"');
  ok('抽出的词在文件名里真的搜得到: ' + f.slice(0, 40),
     f.toLowerCase().includes(w.toLowerCase()), '搜不到 "' + w + '"');
});

console.log('[2] distinctWord：不能抽出噪声');
ok('全是版本的怪文件名不会返回空', distinctWord('[1] 2.6.jar').length > 0, distinctWord('[1] 2.6.jar'));
ok('词长至少 3 位（Explorer 搜索太短会命中一堆）',
   CASES.every(([f]) => distinctWord(f).length >= 3), JSON.stringify(CASES.map(c => distinctWord(c[0]))));
ok('同模组不同版本抽出同一个词（才能用同一个筛选词找全）',
   distinctWord('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar') ===
   distinctWord('BiomesOPlenty-fabric-1.20.1-20.11.0.1.jar'),
   distinctWord('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar') + ' vs ' +
   distinctWord('BiomesOPlenty-fabric-1.20.1-20.11.0.1.jar'));

console.log('[3] pickNewer：重复模组里留哪个');
ok('留版本号大的那个', pickNewer(['curios-forge-5.11.0+1.20.1.jar', 'curios-forge-5.14.1+1.20.1.jar']) === 'curios-forge-5.14.1+1.20.1.jar',
   pickNewer(['curios-forge-5.11.0+1.20.1.jar', 'curios-forge-5.14.1+1.20.1.jar']));
ok('比较的是版本号不是文件名长度',
   pickNewer(['questsadditions-1.4.3.jar', 'questsadditions-1.4.7.jar']) === 'questsadditions-1.4.7.jar',
   pickNewer(['questsadditions-1.4.3.jar', 'questsadditions-1.4.7.jar']));
ok('双位数版本号也排得对',
   pickNewer(['x-1.9.0.jar', 'x-1.10.0.jar']) === 'x-1.10.0.jar',
   pickNewer(['x-1.9.0.jar', 'x-1.10.0.jar']) + '  ← 1.10 > 1.9，靠字符串比较会选错');
ok('只有一个文件时原样返回', pickNewer(['a.jar']) === 'a.jar');
ok('没版本号的挑第一个，不崩', pickNewer(['aaa.jar', 'bbb.jar']).length > 0);

console.log('[4] renderer 静态断言');
ok('有 buildFilter', !!buildFilterSrc, '找不到 buildFilter');
ok('有「复制筛选词」按钮', /id="btnFilter"/.test(rjs));
ok('有「生成待删清单」按钮', /id="btnTodo"/.test(rjs));
ok('清单按钮绑定了 writeTodo', /guaguo\.writeTodo/.test(rjs));
ok('筛选词按钮绑定了 copyText', /guaguo\.copyText/.test(rjs));
ok('界面上说明了"粘到搜索框"', /搜索框/.test(rjs));
ok('preload 暴露 copyText', /copyText:/.test(fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8')));
ok('main 有 file-mtime IPC', /ipcMain\.handle\('file-mtime'/.test(fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')));
ok('main 引入了 clipboard', /clipboard.*=.*require\('electron'\)/.test(fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')));

console.log('[5] 真实实例：筛选词在真实 mods 目录里验一遍');
const ROOT = 'E:\\我的世界\\.minecraft\\versions';
if(!fs.existsSync(ROOT)){
  console.log('      [跳过] 本机没有真实 mods 目录');
} else {
  const { auditInstance } = require('./instance-audit.js');
  const r = auditInstance(path.join(ROOT, '1.21.11-Forge_61.2.1模组测试'));
  const bad = r.mixed.map(m => m.file);
  if(!bad.length){
    console.log('      [跳过] 该实例当前没有混装问题（可能已经被处理掉了）');
  } else {
    const modsDir = path.join(ROOT, '1.21.11-Forge_61.2.1模组测试', 'mods');
    const all = fs.readdirSync(modsDir).filter(x => /\.jar$/i.test(x));
    const words = [];
    bad.forEach(f => { const w = distinctWord(f); if(w && words.indexOf(w) < 0) words.push(w); });
    console.log('      筛选词: ' + words.join(' '));
    /* 每个待删文件都必须能被自己的词搜到 */
    let miss = 0;
    bad.forEach(f => { if(!f.toLowerCase().includes(distinctWord(f).toLowerCase())) { miss++; console.log('      ! 搜不到: ' + f); } });
    ok('每个待删文件都能被自己的筛选词搜到', miss === 0, miss + ' 个搜不到');
    /* 词不能太泛：搜出来的结果里，待删的应该占大多数 */
    const hitAll = all.filter(f => words.some(w => f.toLowerCase().includes(w.toLowerCase())));
    const good = hitAll.filter(f => bad.indexOf(f) >= 0).length;
    ok('筛选词命中集合里待删的占多数（不会误伤一大片）',
       good >= hitAll.length / 2,
       '命中 ' + hitAll.length + ' 个，其中待删 ' + good + ' 个');
    console.log('      实际会显示 ' + hitAll.length + ' 个文件，其中待删 ' + good + ' 个');
  }
}

console.log('\n' + '-'.repeat(52));
if(fail){ console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
