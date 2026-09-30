/* ============================================================
   test-fml-report.js · Forge 模组加载失败标准报告的识别
   ------------------------------------------------------------
   这套测试的样本是**玩家真机报告的原文**（2026-10-01 07:38:54），
   不是我编的。它暴露了三个真 bug：
     ① 模组名和 jar 路径全丢 —— findCulprit 不认 -- MOD x -- 格式
     ② 真因（版本不匹配）识别不出 —— requires minecraft 没有卦覆盖
     ③ 误判成「Forge/Fabric 混装」 —— Mod loading error has occurred
        被挂到了「混 器」卦，而它其实是所有 Forge 加载崩溃的通用壳
   ============================================================ */
const fs = require('fs');
const path = require('path');
const GUA = require('./gua.json');
const RS = require('./real-signatures.js');
const M = require('./match-gua.js');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

/* ── 抽 renderer.js 里真正在跑的 findCulprit，不复刻 ── */
const { sliceFunc, extractMatch } = require('./extract-renderer-func.js');
const rd = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const NOT_A_MOD_SRC = extractMatch(rd, /const NOT_A_MOD\s*=\s*\/[^\n]*?\/i;/);
const findCulprit = new Function(NOT_A_MOD_SRC + '\n' + sliceFunc(rd, 'findCulprit') + '\nreturn findCulprit;')();

/* ── 玩家真机报告原文（截取关键段，格式与文件里完全一致）── */
const REAL = [
  '---- Minecraft Crash Report ----',
  '// There are four lights!',
  '',
  'Time: 2026-10-01 07:38:54',
  'Description: Mod loading error has occurred',
  '',
  'java.lang.Exception: Mod Loading has failed',
  '\tat TRANSFORMER/net.minecraftforge.forge@61.2.1/net.minecraftforge.logging.CrashReportExtender.dumpModLoadingCrashReport(CrashReportExtender.java:49)',
  '',
  'A detailed walkthrough of the error, its code path and all known details is as follows:',
  '-----------------------------------------------------------------------------------',
  '',
  '-- Head --',
  'Thread: Render thread',
  'Suspected Mods: NONE',
  'Stacktrace:',
  '',
  '-- MOD xaerominimap --',
  'Details:',
  '\tMod File: /E:/我的世界/.minecraft/versions/1.21.11-Forge_61.2.1模组测试/mods/[Xaero的小地图] Xaeros_Minimap_1.19.4_Forge_1.13.jar',
  '\tFailure message: Mod xaerominimap requires minecraft 1.13.2',
  '\t\tCurrently, minecraft is 1.21.11',
  '\tMod Version: 1.19.4',
  '\tMod Issue URL: https://minecraft.curseforge.com/projects/xaeros-minimap/issues',
  '\tException message: MISSING EXCEPTION MESSAGE',
  'Stacktrace:',
  '\tat TRANSFORMER/net.minecraftforge.forge@61.2.1/net.minecraftforge.logging.CrashReportExtender.lambda$dumpModLoadingCrashReport$7(CrashReportExtender.java:52)',
  '',
  'Minecraft Version: 1.21.11',
  'Mod List:',
  '-- MOD xaerominimap --',
].join('\n');

console.log('[1] 点名模块：Forge 模组加载失败格式');

const cul = findCulprit(REAL);
ok('点得出模组', !!cul, 'findCulprit 返回 null');
if (cul) {
  ok('模组 id 正确', cul.id === 'xaerominimap', '实际 ' + cul.id);
  ok('显示名从 [方括号] 取', cul.name === 'Xaero的小地图', '实际 ' + cul.name);
  ok('jar 文件名正确', cul.jar === '[Xaero的小地图] Xaeros_Minimap_1.19.4_Forge_1.13.jar', '实际 ' + cul.jar);
  ok('完整路径还原成 Windows 格式', cul.jarPath === 'E:\\我的世界\\.minecraft\\versions\\1.21.11-Forge_61.2.1模组测试\\mods\\[Xaero的小地图] Xaeros_Minimap_1.19.4_Forge_1.13.jar', '实际 ' + cul.jarPath);
  ok('jar 名可当搜索键用（不带路径）', cul.jar && cul.jar.indexOf('\\') === -1 && cul.jar.indexOf('/') === -1, '含分隔符，locateMod 会匹配不上');
  ok('抓到失败原因', /requires minecraft 1\.13\.2/.test(cul.reason || ''), '实际 ' + cul.reason);
  ok('抓到模组版本', cul.modVer === '1.19.4', '实际 ' + cul.modVer);
  ok('抓到要求版本', cul.needMC === '1.13.2', '实际 ' + cul.needMC);
  ok('抓到游戏版本', cul.gameVer === '1.21.11', '实际 ' + cul.gameVer);
  ok('判定版本不匹配', cul.mismatch === true, '实际 ' + cul.mismatch);
}

console.log('[2] 诊断卦：不能误判成「Forge/Fabric 混装」');

/* 打完补丁的卦库 */
const RULES = GUA.map(g => Object.assign({}, g, { kw: g.kw.slice() }));
RS.SIG.forEach(s => {
  const t = RULES.find(g => g.en === s.gua);
  if (!t) return;
  s.kw.forEach(k => { if (!t.kw.some(y => y.toLowerCase() === k.toLowerCase())) t.kw.push(k); });
  if (s.exclude) t.exclude = (t.exclude || []).concat(s.exclude.filter(e => !(t.exclude || []).includes(e)));
});
RS.FIXES.concat(RS.PRECISION).forEach(f => {
  RULES.filter(g => g.en === f.gua && (!f.guaName || g.name.trim() === f.guaName.trim())).forEach(t => {
    t.kw = t.kw.filter(k => !(f.removeKw || []).some(r => r.toLowerCase() === k.toLowerCase()));
    (f.exclude || []).forEach(e => { t.exclude = t.exclude || []; if (!t.exclude.includes(e)) t.exclude.push(e); });
  });
});

const hits = M.diagnose(REAL, RULES) || [];
const names = hits.map(h => h.g.name.trim());
ok('能诊断出错误类型', hits.length > 0, '没命中任何卦');
ok('判成版本冲突而不是混装', names.indexOf('失 和') !== -1 || hits.some(h => h.g.en === 'VERSION CONFLICT'),
   '实际 [' + names.join(',') + ']');
ok('不再误判成 Forge/Fabric 混装', !hits.some(h => h.g.en === 'LOADER MISMATCH'),
   hits.filter(h => h.g.en === 'LOADER MISMATCH').map(h => h.m.join(',')).join(','));
ok('混器卦的通用壳词已从卦库移除',
   !RULES.some(g => g.en === 'LOADER MISMATCH' && g.kw.some(k => k === 'Mod loading error has occurred')));

console.log('[3] 回归：老的三种点名格式不能被我改坏');
const OLD = [
  ['Mixin 格式', 'org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [entity_sound_features.mixins.json:MixinWeighed] from phase [DEFAULT] in config [entity_sound_features.mixins.json] FAILED during APPLY', 'entity_sound_features'],
  ['Suspected Mods 格式', 'Suspected Mods:\n\tminecraft (minecraft-1.21.11.jar)\n\tforge (forge-1.21.11.jar)\n\tsodium (sodium-0.6.jar)', 'sodium'],
  ['from mod 格式', 'Caused by: x.y.Z from mod rubidium', 'rubidium'],
  ['Mod ID 格式', "Mod ID: 'oculus'", 'oculus'],
];
OLD.forEach(([label, text, want]) => {
  const c = findCulprit(text);
  ok('老格式仍能点名：' + label, c && c.id === want, '实际 ' + (c ? c.id : 'null'));
});
ok('Suspected Mods: NONE 时不乱点名',
   findCulprit('Suspected Mods: NONE\n\tat com.foo.Bar.baz(Bar.java:1)') === null);
ok('没模组信息时不硬点',
   findCulprit('java.lang.NullPointerException\n\tat com.foo.Bar.baz(Bar.java:1)') === null);

console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
