/* ============================================================
   test-instance-audit.js · 实例体检测试
   ------------------------------------------------------------
   ⚠️ 文件系统用例**不用玩家真实 mods 目录**，全部用 mkjar.js 现造合成 jar。
      原因：原来直接读真实的 mods 目录，玩家一隔离，测试就报"样本不存在" ——
      那是假红，跟产品对不对没关系。测试不能依赖会变的世界。
      （真实语料的验证由 real-corpus-check.js / manual 那一节负责。）

   重点验三个当时踩过的坑：
     ① the_boys_Fabric_Forge 是 Forge+Fabric 双兼容包，**不能**报混装
        （第一版报了，用户当场质疑 —— 他是对的）
     ② NeoForge 用 META-INF/neoforge.mods.toml，不是 mods.toml
        （第一版只认 mods.toml，2240 个真实 jar 里 180 个对不上）
     ③ baseName 只剥末尾版本号 → 跨加载器版本分不到一组 → 重复漏报
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const A = require('./instance-audit.js');
const { detectLoaders, listEntries } = require('./zip-entries.js');
const { mkjar } = require('./mkjar.js');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

/* ══════ 1. 纯函数：文件名线索 ══════ */
console.log('[1] 纯函数：文件名线索');
ok('剥掉 [显示名] 前缀后仍认得出 -fabric-',
   A.fromName('[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar').includes('Fabric'));
ok('-neoforge 不会被误认成 Forge',
   A.fromName('comforts-neoforge-16.0.0+26.2.jar').join(',') === 'NeoForge',
   A.fromName('comforts-neoforge-16.0.0+26.2.jar').join(','));
ok('★ 下划线写法也认得出（the_boys_Fabric_Forge 用的是 _）',
   A.fromName('the_boys_Fabric_Forge-1.0.1.jar').sort().join(',') === 'Fabric,Forge',
   A.fromName('the_boys_Fabric_Forge-1.0.1.jar').join(','));
ok('没有线索就返回空，不硬猜', A.fromName('omnilook-0.2.1.jar').length === 0);

/* ══════ 2. 纯函数：模组基名 ══════ */
console.log('[2] 纯函数：模组基名（查重复用）');
ok('★ 只剥了末尾版本号会把中段的 MC 版本留下（这是原来的 bug）',
   A.baseName('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar').indexOf('1.21.11') < 0,
   '实际 ' + A.baseName('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar'));
ok('★ 不同加载器的同一模组归到同一个族',
   A.familyOf(A.baseName('BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar')) ===
   A.familyOf(A.baseName('BiomesOPlenty-neoforge-26.3-26.3.0.0.11.jar')));
ok('★ loader 黏在结尾时也能剥掉（mc1.21.11forge）',
   A.familyOf(A.baseName('mcw-bridges-3.1.2-mc1.21.11forge.jar')) ===
   A.familyOf(A.baseName('mcw-bridges-3.1.2-mc26.3neoforge.jar')));
ok('★ 名字里真带 Forge 字样的模组不被误砍',
   A.familyOf(A.baseName('Forgeworks-1.0.jar')).indexOf('forge') >= 0,
   A.baseName('Forgeworks-1.0.jar'));
ok('★ [中文前缀] 不影响归一',
   A.familyOf(A.baseName('[车万女仆] touhoulittlemaid-1.5.3-forge+mc1.20.1.jar')) ===
   A.familyOf(A.baseName('touhoulittlemaid-1.5.3-forge+mc1.20.1.jar')));
ok('不同模组不会归到一起',
   A.familyOf(A.baseName('sodium-fabric-0.5.13+mc1.20.1.jar')) !== A.familyOf(A.baseName('lithium-fabric-0.2.jar')));
ok('版本号比较：1.10 > 1.9（字符串比较会选错）',
   A.versionOf('x-1.10.0.jar') > A.versionOf('x-1.9.0.jar'),
   A.versionOf('x-1.10.0.jar') + ' vs ' + A.versionOf('x-1.9.0.jar'));

/* ══════ 3. 合成实例 ══════ */
console.log('[3] 合成实例（现造 jar，不碰玩家真实目录）');

const ROOT = path.join(os.tmpdir(), 'audit-t-' + process.pid + '-' + Math.random().toString(36).slice(2, 7));
let inst = path.join(ROOT, 'versions', '1.21.11-Forge_61.2.1模组测试');
let mods = path.join(inst, 'mods');
fs.mkdirSync(mods, { recursive: true });
/* 实例自己得是个 Forge 实例：版本 json 的 inheritsFrom */
fs.writeFileSync(path.join(inst, '1.21.11-Forge_61.2.1.json'),
  JSON.stringify({ id: '1.21.11-Forge_61.2.1', inheritsFrom: '1.21.1-forge' }));

/* 文件名提成常量 —— 早先在这里直接写两遍字面量，结果 mkjar 造的是
   "[冰山] Iceberg-...jar"、断言查的是 "Iceberg-...jar"，自己跟自己错开了。 */
const ICEBERG   = '[冰山] Iceberg-1.21.11-forge-1.4.0.2.jar';
const COMFORTS  = '[舒适用品] comforts-neoforge-16.0.0+26.2.jar';
const THE_BOYS  = 'the_boys_Fabric_Forge-1.0.1.jar';
const WEIRD     = 'weirdthing-1.0.jar';
const IMFAST    = 'ImmediatelyFast-Fabric-1.14.3+1.21.11.jar';
const BIOMES_F  = '[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar';
const MCW_F     = '[Macaw的桥梁] mcw-bridges-3.1.2-mc1.21.11forge.jar';
const MCW_N     = '[Macaw的桥梁] mcw-bridges-3.1.2-mc26.3neoforge.jar';
const SODIUM    = 'sodium-forge-0.6.13+mc1.21.6.jar';
const TH1       = 'touhoulittlemaid-1.5.3-forge+mc1.20.1.jar';
const TH2       = '[车万女仆] touhoulittlemaid-1.5.3-forge+mc1.20.1.jar';

mkjar(path.join(mods, IMFAST),   { fabric: true });
mkjar(path.join(mods, BIOMES_F), { fabric: true });
mkjar(path.join(mods, COMFORTS), { neoforge: true });
mkjar(path.join(mods, MCW_F),    { forge: true });
mkjar(path.join(mods, MCW_N),    { neoforge: true });
mkjar(path.join(mods, SODIUM),   { forge: true });
mkjar(path.join(mods, ICEBERG),  { forge: true });
/* 重复组：同一个模组装两份 */
mkjar(path.join(mods, TH1), { forge: true });
mkjar(path.join(mods, TH2), { forge: true });
/* 双兼容包：内部同时有 mods.toml 和 fabric.mod.json */
mkjar(path.join(mods, THE_BOYS), { forge: true, fabric: true });
/* 认不出加载器的：内部什么声明都没有 */
mkjar(path.join(mods, WEIRD), { extra: { 'a.txt': 'x' } });
ok('11 个合成 jar 都造出来了', fs.readdirSync(mods).length === 11, fs.readdirSync(mods).length + ' 个');

/* ══════ 4. ZIP 读取 ══════ */
console.log('[4] ZIP 目录读取');
ok('能读出条目', listEntries(path.join(mods, ICEBERG)).length >= 1,
   '路径=' + path.join(mods, ICEBERG) + ' 存在=' + fs.existsSync(path.join(mods, ICEBERG)));
ok('★ 读得出 mods.toml → Forge',
   detectLoaders(path.join(mods, ICEBERG)).loaders.join(',') === 'Forge');
ok('★ 读得出 neoforge.mods.toml → NeoForge（第一版只认 mods.toml，这里全错）',
   detectLoaders(path.join(mods, COMFORTS)).loaders.join(',') === 'NeoForge');
ok('★ 双兼容包两个都认得出来',
   detectLoaders(path.join(mods, THE_BOYS)).loaders.sort().join(',') === 'Fabric,Forge',
   detectLoaders(path.join(mods, THE_BOYS)).loaders.join(','));
ok('没有任何声明文件时如实返回空', detectLoaders(path.join(mods, WEIRD)).loaders.length === 0);

/* ══════ 5. 混装判定 ══════ */
console.log('[5] 混装判定');
const r = A.auditInstance(inst);
const mixedNames = r.mixed.map(m => m.file);
ok('认出实例是 Forge（从版本 json 的 inheritsFrom）', r.instanceLoader === 'Forge', '实际 ' + r.instanceLoader);
ok('报出纯 Fabric 模组', mixedNames.some(x => /ImmediatelyFast-Fabric/.test(x)), mixedNames.join(' | '));
ok('报出 Fabric 版 BiomesOPlenty', mixedNames.some(x => /BiomesOPlenty-fabric/.test(x)), mixedNames.join(' | '));
ok('★ NeoForge 专用模组在 Forge 实例里被报出',
   mixedNames.some(x => /comforts-neoforge/.test(x)), mixedNames.join(' | '));
ok('★ mcw-bridges 的 neoforge 版被报出、forge 版不被报',
   mixedNames.some(x => /mc26\.3neoforge/.test(x)) && !mixedNames.some(x => /mc1\.21\.11forge/.test(x)),
   mixedNames.join(' | '));
ok('★ 双兼容包不被误报（用户当时质疑的就是这条）',
   !mixedNames.some(x => /the_boys/.test(x)), '被误报：' + mixedNames.filter(x => /the_boys/.test(x)).join(','));
ok('正常的 Forge 模组不被误报',
   !mixedNames.some(x => /sodium-forge/.test(x) || /Iceberg/.test(x)), mixedNames.join(' | '));
/* 读不出声明、文件名也看不出加载器的 jar：既不能算"确认混装"，
   也不算"疑似混装"—— 我们对它一无所知，乱说反而是噪音。 */
ok('★ 完全认不出来的 jar 两个列表都不进（不乱说）',
   !r.mixed.some(m => /weirdthing/.test(m.file)) && !r.suspect.some(m => /weirdthing/.test(m.file)),
   'mixed=' + r.mixed.map(m => m.file).join('|') + ' suspect=' + r.suspect.map(m => m.file).join('|'));

/* ══════ 6. 重复模组 ══════ */
console.log('[6] 重复模组');
ok('报出 touhoulittlemaid 装了两份', r.dupes.some(d => d.key.includes('touhoulittlemaid')),
   JSON.stringify(r.dupes.map(d => d.key)));
ok('★ BiomesOPlenty 只有一个版本，不算重复',
   !r.dupes.some(d => d.key.includes('biomesoplenty')), JSON.stringify(r.dupes.map(d => d.key)));
ok('★ mcw-bridges 的 forge 版 + neoforge 版也算重复（跨加载器）',
   r.dupes.some(d => d.key.includes('mcwbridges')), JSON.stringify(r.dupes.map(d => d.key)));

/* ══════ 7. 孤儿模组（移走后整个消失） ══════ */
console.log('[7] 孤儿模组预警');
/* ★ 关键：**只装了一版、而且那版还是别的加载器的**，移走后一样会消失。
   这是玩家最常见的情况，早先我加了"至少 2 个文件"的门槛，
   结果这种最典型的场景反而漏了。 */
ok('★ BiomesOPlenty 只装了一版且是错的 → 也算孤儿',
   (r.orphans || []).some(o => o.files.some(f => /BiomesOPlenty/.test(f))),
   JSON.stringify((r.orphans || []).map(o => o.files.join('+'))));
ok('★ 只有一版的也要算（不是只有多版才算）',
   (r.orphans || []).some(o => o.files.length === 1),
   JSON.stringify((r.orphans || []).map(o => o.files.length)));
ok('★ mcw-bridges 有 forge 版可留 → 不算孤儿',
   !(r.orphans || []).some(o => o.files.some(f => /mcw-bridges/.test(f))),
   JSON.stringify((r.orphans || []).map(o => o.files.join('+'))));
ok('★ 正常的 forge 模组不算孤儿',
   !(r.orphans || []).some(o => o.files.some(f => /sodium-forge/.test(f) || /Iceberg/.test(f))));
ok('★ hasIssue 把孤儿算进去（不然界面不提示）', (r.orphans || []).length > 0 && r.hasIssue === true);

/* ══════ 8. 边界 ══════ */
console.log('[8] 边界');
const noLoader = path.join(ROOT, 'versions', 'Alex2');
fs.mkdirSync(path.join(noLoader, 'mods'), { recursive: true });
mkjar(path.join(noLoader, 'mods', 'alpha-1.0.jar'), { forge: true });
const r4 = A.auditInstance(noLoader);
ok('认不出加载器时给 null 而不是瞎猜', r4.instanceLoader === null, '实际 ' + r4.instanceLoader);
ok('认不出加载器时不做混装判定（宁可不说也不乱说）', r4.mixed.length === 0, r4.mixed.map(m => m.file).join('|'));
const r5 = A.auditInstance(path.join(ROOT, 'versions', '不存在的实例xyz'));
ok('实例不存在时返回空而不是抛异常', r5.jarCount === 0 && r5.hasIssue === false);

/* NeoForge 实例：Forge 模组应该能共存（反向不行） */
const nfInst = path.join(ROOT, 'versions', '1.21.6-NeoForge_21.6.20');
const nfMods = path.join(nfInst, 'mods');
fs.mkdirSync(nfMods, { recursive: true });
fs.writeFileSync(path.join(nfInst, '1.21.6-NeoForge_21.6.20.json'),
  JSON.stringify({ id: 'x', inheritsFrom: '1.21.1-neoforge' }));
mkjar(path.join(nfMods, 'forgemod-1.0.jar'), { forge: true });          // 纯 Forge
mkjar(path.join(nfMods, 'both-1.0.jar'), { forge: true, fabric: true });
mkjar(path.join(nfMods, 'fabriconly-1.0.jar'), { fabric: true });
const r6 = A.auditInstance(nfInst);
ok('认得出 NeoForge 实例', r6.instanceLoader === 'NeoForge', '实际 ' + r6.instanceLoader);
ok('★ NeoForge 实例里的纯 Forge 模组不报（向后兼容）',
   !r6.mixed.some(m => /forgemod/.test(m.file)), r6.mixed.map(m => m.file).join(' | '));
ok('★ NeoForge+Fabric 双兼容包装在 NeoForge 实例里不报',
   !r6.mixed.some(m => /both-/.test(m.file)), r6.mixed.map(m => m.file).join(' | '));
ok('★ NeoForge 实例里的纯 Fabric 模组要报',
   r6.mixed.some(m => /fabriconly/.test(m.file)), r6.mixed.map(m => m.file).join(' | '));

/* Fabric 实例：Quilt 模组能共存，Forge 不行 */
const fabInst = path.join(ROOT, 'versions', '26.2-Fabric_0.19.3');
const fabMods = path.join(fabInst, 'mods');
fs.mkdirSync(fabMods, { recursive: true });
fs.writeFileSync(path.join(fabInst, '26.2-Fabric_0.19.3.json'),
  JSON.stringify({ id: 'x', inheritsFrom: 'fabric-loader-0.16.9' }));
mkjar(path.join(fabMods, 'quiltmod-1.0.jar'), { quilt: true, fabric: true });
mkjar(path.join(fabMods, 'forgemod-1.0.jar'), { forge: true });
const r7 = A.auditInstance(fabInst);
ok('认得出 Fabric 实例', r7.instanceLoader === 'Fabric', '实际 ' + r7.instanceLoader);
ok('Fabric 实例里的 Quilt 模组不报（Quilt 兼容 Fabric）',
   !r7.mixed.some(m => /quiltmod/.test(m.file)), r7.mixed.map(m => m.file).join(' | '));
ok('Fabric 实例里的 Forge 模组要报', r7.mixed.some(m => /forgemod/.test(m.file)),
   r7.mixed.map(m => m.file).join(' | '));

/* ══════ 9. 性能 ══════ */
console.log('[9] 性能');
const t0 = Date.now();
A.auditInstance(inst);
const ms = Date.now() - t0;
ok('扫描 10 个 jar 耗时 < 3 秒', ms < 3000, '实际 ' + ms + 'ms');
console.log('      （本次实际 ' + ms + 'ms）');

try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) {}

console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败（文件系统用例跑在临时目录，不依赖玩家真实 mods）');
process.exit(fail ? 1 : 0);
