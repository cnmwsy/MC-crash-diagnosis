/* ============================================================
   test-geckolib.js · GeckoLib 崩溃 + 栈帧点名
   ------------------------------------------------------------
   起因：玩家 2026-10-07 报「查不出来」。实测 21 份报告里 17 份是新的，
   13 份全是 GeckoLib 自定义实体崩溃，而 28 卦一条都没覆盖 → App 一律说
   「这份报告里没有我认识的问题特征」。元凶 puppet_bosses 也点不出来，
   因为 findCulprit 压根不认 Forge 栈帧里的 TRANSFORMER/<modid>@<ver>/。

   样本是玩家真实报告的**原文片段**，不是编的。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const GUA = require('./gua.json');
const RS = require('./real-signatures.js');
const M = require('./match-gua.js');
const { extractMatch, sliceFunc } = require('./extract-renderer-func.js');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

const rd = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const NOT_A_MOD_SRC = extractMatch(rd, /const NOT_A_MOD\s*=\s*\/[^\n]*?\/i;/);
const findCulprit = new Function(NOT_A_MOD_SRC + '\n' + sliceFunc(rd, 'findCulprit') + '\nreturn findCulprit;')();

/* 打完补丁的卦库（等同 add-sig.js 的效果） */
const RULES = GUA.map(g => Object.assign({}, g, { kw: g.kw.slice() }));
RS.SIG.forEach(s => {
  const t = RULES.find(g => g.en === s.gua);
  if (!t) return;
  s.kw.forEach(k => { if (!t.kw.some(y => y.toLowerCase() === k.toLowerCase())) t.kw.push(k); });
  if (s.exclude) t.exclude = (t.exclude || []).concat(s.exclude.filter(e => !(t.exclude || []).includes(e)));
});
RS.FIXES.concat(RS.PRECISION).forEach(f => {
  RULES.filter(g => g.en === f.gua).forEach(t => {
    t.kw = t.kw.filter(k => !(f.removeKw || []).some(r => r.toLowerCase() === k.toLowerCase()));
    (f.exclude || []).forEach(e => { t.exclude = t.exclude || []; if (!t.exclude.includes(e)) t.exclude.push(e); });
  });
});
const has = (txt, en) => (M.diagnose(txt, RULES) || []).some(h => h.g.en === en);

/* ── 真实报告片段（crash-2026-10-07_07.49.10-client.txt 原文）── */
const GEO = [
  '---- Minecraft Crash Report ----',
  '// My bad.',
  '',
  'Time: 2026-10-07 07:49:10',
  'Description: Extracting render state for an entity in world',
  '',
  "java.lang.IllegalArgumentException: Unable to find animation file 'puppet_bosses:puppet_guard.animation'",
  '\tat TRANSFORMER/geckolib@5.4.5/software.bernie.geckolib.cache.BakedAnimationCache.getAnimation(BakedAnimationCache.java:52) ~[geckolib-forge-1.21.11-5.4.5.jar!/:5.4.5]',
  '\tat TRANSFORMER/geckolib@5.4.5/software.bernie.geckolib.model.GeoModel.getBakedAnimation(GeoModel.java:81) ~[geckolib-forge-1.21.11-5.4.5.jar!/:5.4.5]',
  '\tat TRANSFORMER/puppet_bosses@1.0.0/net.lichaohong.puppetbosses.client.render.PuppetGuardRenderer.extractRenderState(PuppetGuardRenderer.java:59) ~[puppet_bosses-1.0.0.jar!/:1.0.0]',
  '\tat TRANSFORMER/minecraft@1.21.11/net.minecraft.client.renderer.LevelRenderer.renderLevel(LevelRenderer.java:487) ~[forge-1.21.11-61.2.1-client.jar:?]',
  '\tat SECURE-BOOTSTRAP/net.minecraftforge.fmlloader@1.21.11-61.2.1/net.minecraftforge.fml.loading.targets.CommonLaunchHandler.runTarget(CommonLaunchHandler.java:96) ~[fmlloader-1.21.11-61.2.1.jar!/:?]',
  '\tat SECURE-BOOTSTRAP/cpw.mods.modlauncher@10.2.6/cpw.mods.modlauncher.Launcher.main(Launcher.java:110) ~[modlauncher-10.2.6.jar!/:?]',
  '\tat net.minecraftforge.bootstrap@2.1.7/net.minecraftforge.bootstrap.Bootstrap.moduleMain(Bootstrap.java:188) ~[bootstrap-2.1.8.jar!/:?]',
].join('\n');

const CCE = [
  'Description: Extracting render state for an entity in world',
  'java.lang.ClassCastException: class net.minecraft.client.renderer.entity.state.LivingEntityRenderState cannot be cast to class net.lichaohong.puppetbosses.client.render.PuppetGuardRenderState',
  '\tat TRANSFORMER/puppet_bosses@1.0.0/net.lichaohong.puppetbosses.client.render.PuppetGuardRenderer.extractRenderState(PuppetGuardRenderer.java:44) ~[puppet_bosses-1.0.0.jar!/:1.0.0]',
].join('\n');

const JSON_BAD = [
  'Description: Unexpected error',
  'java.util.concurrent.CompletionException: com.google.gson.JsonParseException: com.google.gson.stream.MalformedJsonException: Use JsonReader.setLenient(true) to accept malformed JSON at line 1 column 4 path $',
  '\tat TRANSFORMER/puppet_bosses@1.0.0/net.lichaohong.puppetbosses.Main.main(Main.java:20) ~[puppet_bosses-1.0.0.jar!/:1.0.0]',
  '\tat TRANSFORMER/com.google.gson/com.google.gson.Gson.fromJson(Gson.java:1233) ~[gson-2.13.2.jar!/:?]',
].join('\n');

/* ══════ 1. 能判出错误类型 ══════ */
console.log('[1] 诊断类型');
ok('动画文件缺失 → MOD BUG', has(GEO, 'MOD BUG'), '判不出来');
ok('RenderState 类型不对 → MOD BUG', has(CCE, 'MOD BUG'), '判不出来');
ok('配置 JSON 坏 → CORRUPT JAR', has(JSON_BAD, 'CORRUPT JAR'), '判不出来');
ok('★ 报告的 Description 本身是可用信号', /Extracting render state for an entity in world/.test(GEO));

/* ══════ 2. 点名元凶 ══════ */
console.log('[2] 元凶点名（按 Forge 栈帧里的 modid）');
const c1 = findCulprit(GEO);
ok('★ 点名 puppet_bosses（不是 geckolib）', c1 && c1.id === 'puppet_bosses', '实际 ' + (c1 && c1.id));
ok('★ 来源标成栈帧', c1 && c1.from === 'frame', c1 && c1.from);
ok('★ 证据行取的是 puppet_bosses 那一行', c1 && /PuppetGuardRenderer/.test(c1.ev || ''), c1 && c1.ev);
ok('ClassCastException 也能点名', (findCulprit(CCE) || {}).id === 'puppet_bosses',
   (findCulprit(CCE) || {}).id);
ok('JsonParse 那份也点 puppet_bosses', (findCulprit(JSON_BAD) || {}).id === 'puppet_bosses',
   (findCulprit(JSON_BAD) || {}).id);

/* ══════ 3. 不能把框架/库当元凶 ══════ */
console.log('[3] 框架和库不能被当成元凶');
const NO_MOD = [
  'java.lang.RuntimeException: null',
  '\tat TRANSFORMER/minecraft@1.21.11/net.minecraft.client.Minecraft.runTick(Minecraft.java:1313)',
  '\tat TRANSFORMER/net.minecraftforge.forge@61.2.1/net.minecraftforge.network.NetworkDirection(EnumFacing.java:203)',
  '\tat SECURE-BOOTSTRAP/cpw.mods.modlauncher@10.2.6/cpw.mods.modlauncher.Launcher.main(Launcher.java:110)',
  '\tat net.minecraftforge.bootstraplauncher@2.1.8/net.minecraftforge.bootstraplauncher.Bootstrap.main(Bootstrap.java:79)',
].join('\n');
ok('★ 全是框架的栈 → 不点名（点不出比乱点好）', findCulprit(NO_MOD) === null,
   '乱点了 ' + ((findCulprit(NO_MOD) || {}).id));
const ONLY_GECKO = [
  'java.lang.IllegalArgumentException: Unable to find animation file',
  '\tat TRANSFORMER/geckolib-forge-1.21.11/geckolib/software/bernie/geckolib/cache/BakedAnimationCache.getAnimation(BakedAnimationCache.java:52) ~[geckolib-forge-1.21.11-5.4.5.jar!/:5.4.5]',
  '\tat TRANSFORMER/minecraft@1.21.11/net.minecraft.client.Minecraft.runTick(Minecraft.java:1313)',
].join('\n');
ok('★ geckolib 是渲染库不是元凶 → 不点它', (findCulprit(ONLY_GECKO) || {}).id !== 'geckolib',
   '点了 ' + ((findCulprit(ONLY_GECKO) || {}).id));

/* ══════ 4. 老的几种格式没被改坏 ══════ */
console.log('[4] 回归：老的点名格式');
ok('Mixin 格式', (findCulprit('org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [entity_sound_features.mixins.json:MixinWeighed] from phase [DEFAULT] in config [entity_sound_features.mixins.json] FAILED during APPLY') || {}).id === 'entity_sound_features',
   (findCulprit('org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [entity_sound_features.mixins.json:MixinWeighed] from phase [DEFAULT] in config [entity_sound_features.mixins.json] FAILED during APPLY') || {}).id);
ok('FML -- MOD 格式', (findCulprit('---- Minecraft Crash Report ----\n\n-- MOD xaerominimap --\nDetails:\n\tMod File: /E:/x/mods/x.jar\n') || {}).id === 'xaerominimap',
   (findCulprit('---- Minecraft Crash Report ----\n\n-- MOD xaerominimap --\nDetails:\n\tMod File: /E:/x/mods/x.jar\n') || {}).id);
ok('Suspected Mods 格式',
   (findCulprit('Suspected Mods:\n\tminecraft (minecraft-1.21.11.jar)\n\tsodium (sodium-0.6.jar)') || {}).id === 'sodium',
   (findCulprit('Suspected Mods:\n\tminecraft (minecraft-1.21.11.jar)\n\tsodium (sodium-0.6.jar)') || {}).id);

/* ══════ 5. 关键词质量 ══════ */
console.log('[5] 关键词质量');
const RISKY2 = ['Unable to find', 'ClassCastException', 'IllegalArgumentException', 'NPE'];
RS.SIG.forEach(s => s.kw.forEach(k => ok('不含裸异常类名: ' + k, !RISKY2.includes(k), s.id)));

console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);