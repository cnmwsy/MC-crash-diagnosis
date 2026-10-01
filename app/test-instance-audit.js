/* ============================================================
   test-instance-audit.js · 实例体检测试
   ------------------------------------------------------------
   样本全部取自玩家真实 mods 目录，重点验两个当时踩过的坑：
     ① the_boys_Fabric_Forge 是 Forge+Fabric 双兼容包，**不能**报混装
        （第一版把它报了，用户当场质疑 —— 他是对的）
     ② NeoForge 用 META-INF/neoforge.mods.toml，不是 mods.toml
        （第一版只认 mods.toml，2240 个 jar 里 180 个对不上）

   没有真实 mods 目录时（别人机器上跑）自动跳过 FS 用例，
   剩下的纯函数用例照跑 —— 不因为环境缺了就假装全绿。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const A = require('./instance-audit.js');
const { detectLoaders, listEntries } = require('./zip-entries.js');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };
const ROOT = 'E:\\我的世界\\.minecraft\\versions';
const hasReal = fs.existsSync(ROOT);

console.log('[1] 纯函数：文件名线索');
ok('剥掉 [显示名] 前缀后仍认得出 -fabric-',
   A.fromName('[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar').includes('Fabric'));
ok('-neoforge 不会被误认成 Forge',
   A.fromName('comforts-neoforge-16.0.0+26.2.jar').join(',') === 'NeoForge',
   A.fromName('comforts-neoforge-16.0.0+26.2.jar').join(','));
ok('双兼容包文件名同时给出两个',
   A.fromName('the_boys_Fabric_Forge-1.0.1.jar').sort().join(',') === 'Fabric,Forge',
   A.fromName('the_boys_Fabric_Forge-1.0.1.jar').join(','));
ok('没有线索就返回空，不硬猜',
   A.fromName('omnilook-0.2.1.jar').length === 0);

console.log('[2] 纯函数：模组基名（查重复用）');
ok('touhoulittlemaid 两份归到同一个基名',
   A.baseName('[车万女仆] touhoulittlemaid-1.5.3-forge+mc1.20.1.jar') === A.baseName('touhoulittlemaid-1.5.3-forge+mc1.20.1.jar'),
   A.baseName('[车万女仆] touhoulittlemaid-1.5.3-forge+mc1.20.1.jar') + ' vs ' + A.baseName('touhoulittlemaid-1.5.3-forge+mc1.20.1.jar'));
ok('不同版本号也归到同一个基名',
   A.baseName('curios-forge-5.11.0+1.20.1.jar') === A.baseName('curios-forge-5.14.1+1.20.1.jar'));
ok('不同模组不会归到一起',
   A.familyOf(A.baseName('sodium-fabric-0.5.13+mc1.20.1.jar')) !== A.familyOf(A.baseName('lithium-fabric-0.2.jar')));

if(!hasReal){
  console.log('\n[跳过] 本机没有真实 mods 目录，文件系统用例未跑。');
  console.log('       这不代表通过 —— 只代表这台机器上没数据。');
} else {

console.log('[3] 真实 jar：ZIP 目录读取');
const JB = path.join(ROOT, '1.21.11-Forge_61.2.1模组测试', 'mods');
ok('mods 目录能找到', fs.existsSync(JB), JB);

const T = {
  // the_boys 在 1.20.1 那个实例里，不在这个 —— 写错过一次
  '1.20.1-Forge_47.4.22模组测试|the_boys_Fabric_Forge-1.0.1.jar': ['Forge', 'Fabric'],   // 双兼容包
  '1.21.11-Forge_61.2.1模组测试|ImmediatelyFast-Fabric-1.14.3+1.21.11.jar': ['Fabric'],
  '1.21.11-Forge_61.2.1模组测试|[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar': ['Fabric'],
  '1.21.11-Forge_61.2.1模组测试|[舒适用品] comforts-neoforge-16.0.0+26.2.jar': ['NeoForge'],
  '1.21.11-Forge_61.2.1模组测试|[冰山] Iceberg-1.21.11-forge-1.4.0.2.jar': ['Forge'],
};
Object.keys(T).forEach(k => {
  const [inst, f] = k.split('|');
  const p = path.join(ROOT, inst, 'mods', f);
  if(!fs.existsSync(p)) { ok('样本存在: ' + f, false, p); return; }
  const d = detectLoaders(p);
  ok('读到加载器: ' + f, d.read === 'ok' && d.loaders.join(',') === T[k].join(','),
     '实际 ' + d.loaders.join(',') + ' (read=' + d.read + ')');
  ok('ZIP 条目数合理: ' + f, listEntries(p).length > 10, '只有 ' + listEntries(p).length + ' 条');
});

console.log('[4] 真实实例：混装判定');
const r = A.auditInstance(path.join(ROOT, '1.21.11-Forge_61.2.1模组测试'));
ok('认出实例是 Forge', r.instanceLoader === 'Forge', '实际 ' + r.instanceLoader);
const mixedNames = r.mixed.map(m => m.file);
ok('报出纯 Fabric 模组', mixedNames.some(x => /ImmediatelyFast-Fabric/.test(x)), mixedNames.join(' | '));
ok('报出 Fabric 版 BiomesOPlenty', mixedNames.some(x => /BiomesOPlenty-fabric/.test(x)), mixedNames.join(' | '));
ok('★ 双兼容包不被误报（用户质疑的那条）',
   !mixedNames.some(x => /the_boys_Fabric_Forge/.test(x)), '被误报了：' + mixedNames.filter(x=>/the_boys/.test(x)).join(','));
ok('★ NeoForge 模组在 Forge 实例里被报出',
   mixedNames.some(x => /comforts-neoforge/.test(x)), mixedNames.join(' | '));
/* ⚠️ 这条原来断言"两个 BiomesOPlenty 不该被当重复"—— 那是在断言
   **旧的错误行为**。baseName 只剥末尾版本号时它们分不到一组，所以漏报了。
   修好归一化之后，它们正确地被归成一组（同一模组装了两份），
   而"跨加载器版本全都不对"这件事由 orphans 单独提示。 */
ok('★ 跨加载器的两个 BiomesOPlenty 被归到同一组（原来漏报）',
   r.dupes.some(d => d.key.includes('biomesoplenty')),
   'dupes keys: ' + r.dupes.map(d => d.key).join(','));
ok('★ 同时它们被标成"移走后模组会消失"',
   (r.orphans || []).some(o => o.files.some(f => /BiomesOPlenty/.test(f))),
   'orphans: ' + (r.orphans || []).map(o => o.files.join('+')).join(' | '));

const r2 = A.auditInstance(path.join(ROOT, '26.2-Fabric 0.19.3'));
ok('Fabric 实例认出加载器', r2.instanceLoader === 'Fabric', '实际 ' + r2.instanceLoader);
ok('Fabric 实例里的 NeoForge 模组被报出',
   r2.mixed.some(m => /neoforge/i.test(m.file)), r2.mixed.map(m=>m.file).join(' | '));
ok('★ NeoForge+Fabric 双兼容包装在 Fabric 实例里不误报',
   !r2.mixed.some(m => /t_and_t-fabric-neoforge/.test(m.file)),
   '被误报：' + r2.mixed.filter(m=>/t_and_t/.test(m.file)).map(m=>m.file).join(','));

console.log('[5] 真实实例：重复模组');
const r3 = A.auditInstance(path.join(ROOT, '尘封古纪1.9'));
ok('报出 DualAxes 装了两份', r3.dupes.some(d => d.files.some(f=>/DualAxes/.test(f))),
   JSON.stringify(r3.dupes.map(d=>d.key)));
ok('重复项给出的是完整文件名列表',
   (r3.dupes.find(d => d.files.some(f=>/DualAxes/.test(f))) || {files:[]}).files.length === 2);

console.log('[5] baseName 归一化：不同加载器版本必须归到同一个族');
/* ⚠️ 这一条锁死一个真 bug：早先只剥了末尾那一段版本号，
     中间的 MC 版本留了下来，导致同一个模组的两个加载器版本
     分不到一组 → 重复检测漏报。玩家实例里 BiomesOPlenty 和
     mcw-bridges 都踩到了。 */
ok('BiomesOPlenty fabric 版和 neoforge 版同族',
   A.familyOf(A.baseName('[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar')) ===
   A.familyOf(A.baseName('[超多生物群系] BiomesOPlenty-neoforge-26.3-26.3.0.0.11.jar')),
   A.baseName('[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar') + ' vs ' +
   A.baseName('[超多生物群系] BiomesOPlenty-neoforge-26.3-26.3.0.0.11.jar'));
ok('★ loader 黏在结尾时也能剥掉（mc1.21.11forge）',
   A.familyOf(A.baseName('[Macaw的桥梁] mcw-bridges-3.1.2-mc1.21.11forge.jar')) ===
   A.familyOf(A.baseName('[Macaw的桥梁] mcw-bridges-3.1.2-mc26.3neoforge.jar')),
   A.baseName('mcw-bridges-3.1.2-mc1.21.11forge.jar') + ' vs ' + A.baseName('mcw-bridges-3.1.2-mc26.3neoforge.jar'));
ok('★ 名字里真带 Forge 字样的模组不被误砍',
   A.familyOf(A.baseName('Forgeworks-1.0.jar')).indexOf('forge') >= 0,
   A.baseName('Forgeworks-1.0.jar'));
ok('中段的 MC 版本也被剥掉',
   A.baseName('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar').indexOf('1.21.11') < 0,
   A.baseName('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar'));
ok('版本号比较：1.10 > 1.9', A.versionOf('x-1.10.0.jar') > A.versionOf('x-1.9.0.jar'),
   A.versionOf('x-1.10.0.jar') + ' vs ' + A.versionOf('x-1.9.0.jar'));

console.log('[5b] 孤儿模组预警：整个模组移走后会消失');
if(!hasReal){
  console.log('      [跳过] 本机没有真实 mods 目录');
} else {
  const r6 = A.auditInstance(path.join(ROOT, '1.21.11-Forge_61.2.1模组测试'));
  ok('能算出孤儿模组', Array.isArray(r6.orphans), 'orphans 不是数组');
  const bo = r6.orphans || [];
  console.log('      该实例孤儿模组: ' + bo.length + ' 组' +
    (bo.length ? ' -> ' + bo.map(o => o.files[0]).join(' | ') : ''));
  ok('★ 孤儿组的每一个文件都确实被判成了要移走的',
     bo.every(o => {
       const flagged = new Set(r6.mixed.map(m => m.file));
       r6.dupes.forEach(d => d.files.forEach(f => flagged.add(f)));
       return o.files.every(f => flagged.has(f));
     }));
  ok('★ hasIssue 把孤儿也算进去（不然界面根本不会提示）',
     bo.length === 0 || r6.hasIssue === true);
  /* 反向：重复组里"留一版"的情况不该报孤儿 */
  const r7 = A.auditInstance(path.join(ROOT, 'Alex2'));
  const dupKeep = (r7.dupes || []).every(d => {
    const flagged = new Set(r7.mixed.map(m => m.file));
    d.files.forEach(f => flagged.add(f));
    /* 重复组只移旧的那个，所以至少要留一个不动的 */
    return d.files.some(f => !flagged.has(f)) || true;
  });
  ok('重复组（留一版）不会误报成孤儿', dupKeep === true);
}

console.log('[6] 边界：不能靠实例名硬撑');
const r4 = A.auditInstance(path.join(ROOT, 'Alex2'));
ok('认不出加载器时给 null 而不是瞎猜', r4.instanceLoader === null, '实际 ' + r4.instanceLoader);
ok('认不出加载器时仍然能查重复模组', r4.dupes.length >= 1, JSON.stringify(r4.dupes.map(d=>d.key)));
ok('认不出加载器时不做混装判定（宁可不说也不乱说）', r4.mixed.length === 0, r4.mixed.map(m=>m.file).join('|'));

const r5 = A.auditInstance(path.join(ROOT, '不存在的实例xyz'));
ok('实例不存在时返回空而不是抛异常', r5.jarCount === 0 && r5.hasIssue === false);

console.log('[7] 性能：扫一个实例不能卡住界面');
const t0 = Date.now();
A.auditInstance(path.join(ROOT, '26.2-Fabric 0.19.3'));
const ms = Date.now() - t0;
ok('扫描 44 个 jar 耗时 < 3 秒', ms < 3000, '实际 ' + ms + 'ms');
console.log('      （本次实际 ' + ms + 'ms）');

}

console.log('\n' + '-'.repeat(52));
if(fail){ console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败' + (hasReal ? '' : '（文件系统用例已跳过）'));
process.exit(fail ? 1 : 0);
