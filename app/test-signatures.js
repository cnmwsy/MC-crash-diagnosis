/* ============================================================
   test-signatures.js · 8 类错误的识别能力 + 误判测试
   ------------------------------------------------------------
   核心不是"能匹配到"，而是**三件事都要成立**：
     ① 8 类都够得着（补丁并进现有卦后没有哪一类断链）
     ② 真崩溃样本能命中对应卦
     ③ 正常日志 / INFO 噪音**不能**被误判
   ③ 才是关键 —— 上一轮就是"OpenGL debug message"这种 INFO 噪音
   被当成了 6 个实例全崩的证据。

   本文件 require 的是**产品真实使用的** match-gua.js，不是复刻。
   ============================================================ */
const GUA = require('./gua.json');
const RS = require('./real-signatures.js');
const M = require('./match-gua.js');

let pass = 0, fail = 0;
const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };
const nm = s => String(s).trim();

/* ---- 把补丁套到现有卦上，得到"打完补丁的卦库"（等同 add-sig.js 的效果）---- */
function effective() {
  const out = GUA.map(g => Object.assign({}, g, { kw: g.kw.slice() }));
  RS.SIG.forEach(s => {
    const t = out.find(g => g.en === s.gua);
    if (!t) return;
    s.kw.forEach(k => { if (!t.kw.some(y => y.toLowerCase() === k.toLowerCase())) t.kw.push(k); });
    if (s.exclude) t.exclude = (t.exclude || []).concat(s.exclude.filter(e => !(t.exclude || []).includes(e)));
  });
  RS.FIXES.forEach(f => {
    const t = out.find(g => g.en === f.gua);
    if (!t) return;
    t.kw = t.kw.filter(k => !f.removeKw.some(r => r.toLowerCase() === k.toLowerCase()));
  });
  return out;
}
const RULES = effective();
const hitNames = txt => (M.diagnose(txt, RULES) || []).map(h => nm(h.g.name));
const has = (txt, en) => (M.diagnose(txt, RULES) || []).some(h => h.g.en === en);
const top1 = txt => { const r = M.diagnose(txt, RULES); return r ? r[0].g.en : null; };

/* ══════════ 一、8 类可达性 ══════════ */
console.log('[1] 8 类可达性');

RS.SIG.forEach(s => {
  ok('卦存在: ' + s.gua, !!GUA.find(g => g.en === s.gua), 'gua.json 里没有这个 en');
  const t = RULES.find(g => g.en === s.gua);
  ok('关键词够用: ' + s.id, t && t.kw.length >= 3, '合并后只有 ' + (t ? t.kw.length : 0) + ' 条');
});
/* 8 类是用户点名要覆盖的，必须一个不少地锁死。
   补丁可以超出 8（class-not-found 就是写反样本时发现的第 9 类），
   但超出的部分要如实报出来，不能悄悄把 8 类稀释掉。 */
const NEED8 = ['java-version', 'missing-dep', 'dup-mod', 'mixin-fail',
               'loader-fail', 'oom', 'gpu', 'corrupt-file'];
const IDS = [...new Set(RS.SIG.map(s => s.id))];
NEED8.forEach(id => ok('点名要覆盖的类别在: ' + id, IDS.includes(id)));
ok('类别数 >= 8（可超出，但不得少于）', IDS.length >= 8, '实际 ' + IDS.length);
const extra = IDS.filter(i => !NEED8.includes(i));
if (extra.length) console.log('      [额外发现] ' + extra.join(', ') + '（超出用户点名的 8 类）');
ok('每类都有来源标注', RS.SIG.every(s => ['R', 'D', 'C', 'X'].includes(s.src)));
/* X 级 = 真实语料已证明会误判、故意留空的类。
   它必须有明确的出处，否则就变成了"懒得查"的伪装。 */
RS.SIG.filter(s => s.src === 'X').forEach(s => {
  ok('X 级必须写明为什么不启用: ' + s.id, !!s.srcUrl && String(s.srcUrl).length > 8);
  ok('X 级必须真的没有关键词: ' + s.id, s.kw.length === 0, '还剩 ' + s.kw.length + ' 条');
});
/* 显式记空的 dup-mod 要被看见：它是"查过了没有增量"，不是"忘了填" */
const dup = RS.SIG.find(s => s.id === 'dup-mod');
ok('dup-mod 空补丁是查证结果不是漏填', Array.isArray(dup.kw));

/* ══════════ 二、正样本：真崩溃必须命中对应卦 ══════════ */
console.log('[2] 正样本：8 类真崩溃必须命中');

const POS = [
  ['JAVA VERSION', 'java.lang.UnsupportedClassVersionError: net/minecraft/server/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0'],
  /* ⚠️ 这条是**老 Forge 1.7.10–1.12.2** 的真实措辞（Shockbyte 收录的崩溃报告 +
     minexhost 指南）。我上一版把它误当成 Fabric 的，还照着编了个 Fabric 样本，
     结果测出来"关键词不命中"——查证后确认是**样本写错了**，不是词错了。 */
  ['DEPENDENCY', '---- Minecraft Crash Report ----\nDescription: Exception in server tick loop\nMissing Mods: Aroma1997Core : [1.0.2.13,), mods are missing, or you have the wrong versions installed\ncpw.mods.fml.common.MissingModsException\n\tat cpw.mods.fml.common.Loader.sortModList(Loader.java:244)'],
  ['MOD CONFLICT', 'net.minecraftforge.fml.loading.DuplicateModsFoundException: Found duplicate mods: [jei-1.20.1-15.2.0.27.jar, jei-1.20.1-15.3.0.4.jar]'],
  ['MIXIN FAILURE', '[Server thread/WARN] [mixin/]: Mixin apply for mod epicfight failed mixins.epicfight.json:A -> B: org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException: Critical injection failure: @Redirect annotation could not find any targets matching'],
  ['LOADER MISMATCH', 'net.minecraftforge.fml.loading.FMLModLoadingException: Mod loading error has occurred'],
  ['MEMORY', 'java.lang.OutOfMemoryError: Java heap space\n\tat net.minecraft.client.Minecraft.run(Minecraft.java:1210)'],
  ['GRAPHICS', 'org.lwjgl.LWJGLException: No OpenGL context found in the current thread\n\tat org.lwjgl.opengl.Display.create(Display.java:1015)'],
  ['WORLD DATA', 'net.minecraft.nbt.CompressedStreamTools: java.io.IOException: Failed to read NBT tag\n\tat net.minecraft.world.chunk.ChunkIO.read(ChunkIO.java:55)'],
];
POS.forEach(([en, text]) => {
  ok('命中 ' + en, has(text, en), '实际=[' + hitNames(text).join(',') + ']');
});

/* 真实崩溃里 Fabric 包名不能抢走主因 */
const FABRIC_INFO = '[main/INFO] [net.fabricmc.loader.impl.launch.knot.KnotClient/]: Loading 84 mods: minecraft, fabric, fabric-api';
const FABRIC_STACK = 'net.fabricmc.loader.impl.launch.knot.KnotClient: ModResolutionException: Mod fabric-api: v0.91.0 is not a valid choice';
ok('Fabric 包名：正常 INFO 行不点亮任何卦', hitNames(FABRIC_INFO).length === 0, '实际=[' + hitNames(FABRIC_INFO).join(',') + ']');
ok('Fabric 包名堆栈行不抢主因', top1(FABRIC_STACK) === 'DEPENDENCY', 'top1=' + top1(FABRIC_STACK));

/* 一份日志同时点多个卦时，必须全给出来（重复 Mod 必然连带加载器异常） */
const MULTI = [
  'net.minecraftforge.fml.loading.DuplicateModsFoundException: Found duplicate mods: [jei-1.20.1-15.2.0.27.jar, jei-1.20.1-15.3.0.4.jar]',
  'Caused by: net.minecraftforge.fml.loading.ModLoadingException: Mod loading errors occurred',
].join('\n');
ok('多命中全量返回而非截断', hitNames(MULTI).length >= 2, '只返回了 [' + hitNames(MULTI).join(',') + ']');
ok('多命中时主因排第一', top1(MULTI) === 'MOD CONFLICT', 'top1=' + top1(MULTI));
ok('主因排第一', top1(POS[1][1]) === 'DEPENDENCY', 'top1=' + top1(POS[1][1]));

/* ══════════ 三、反样本：正常日志绝不能被误判 ══════════ */
console.log('[3] 反样本：正常日志不能误判');

const NEG = [
  ['正常启动 INFO', '[287月2026 23:07:01.371] [main/INFO] [cpw.mods.modlauncher.Launcher/]: ModLauncher running: args=[]'],
  ['正常游戏循环', '[12:34:56] [Render thread/INFO] [net.minecraft.client.Minecraft/]: Stopping!'],
  ['保存世界', "[12:34:56] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: Saving chunks for level 'ServerLevel[Overworld]'/minecraft:overworld"],
  ['OpenGL 调试噪音', '[Render thread/INFO] [com.mojang.blaze3d.platform.GlDebug/]: OpenGL debug message: id=1280, source=GL, type=GL_ERROR, severity=GL_DEBUG_SEVERITY_NOTIFICATION'],
  ['GL 调试（多行）', '[Render thread/INFO] [GlDebug/]: OpenGL debug message: id=1286, source=GL, type=GL_INVALID_ENUM, severity=GL_DEBUG_SEVERITY_NOTIFICATION'],
  ['玩家退出', '[Server thread/INFO] [ServerGamePacketListenerImpl/]: lichaohong lost connection: 断开连接'],
  ['Mod 加载列表', '[main/INFO] [ModList/]: Loading 142 mods: minecraft, forge, jei, architectury'],
  ['资源包提示', "Couldn't find a valid low resolution resource pack, using default"],
  ['Java 版本号出现在正常日志里', '[main/INFO] [Launcher/]: Java 8 (1.8.0_401) 64bit, Intel(R) Core(TM) i5-10400 CPU'],
  ['Mixin 调试 INFO', '[main/INFO] [MixinTransformDebug/]: Mixin debug info for class com.mojang.blaze3d.systems.RenderSystem'],
  ['Forge 正常 INFO（含包名）', '[main/INFO] [net.minecraftforge.fml.loading.ModLoadingStage/]: Loading item mods'],
  ['正常 Fabric 启动', '[main/INFO] [net.fabricmc.loader.impl.launch.knot.KnotClient/]: Loading 84 mods: minecraft, fabric, fabric-api'],
];
NEG.forEach(([label, text]) => {
  const h = hitNames(text);
  ok('不误判：' + label, h.length === 0, '误判成 [' + h.join(',') + ']');
});

/* ══════════ 三之二、反样本：真实语料里的噪音行 ══════════
   这批**逐字取自玩家本机 25 份日志**，不是编的。
   作用：把 PRECISION 那轮踩过的坑钉死 —— 以后谁把这些词加回去，
   这里立刻红。改这批之前请先看 real-signatures.js 里的 why。 */
console.log('\n[3b] 反样本：真实日志噪音行（防复发）');

const NOISE = [
  ['Mixin 扫描类（992 次噪音源）', '[main/WARN] [mixin/]: Error loading class: vazkii/botania/client/gui/HUDHandler (java.lang.ClassNotFoundException: vazkii.botan)'],
  ['Sodium 着色器补丁（同���行刷 133 遍）', '[Render thread/WARN]: Patched fract(worldpos.y + 0.001) to fract(worldpos.y + 0.01) to fix waving water disconnecting from other water blocks'],
  ['Forge 模组发现进度行', '[main/DEBUG] [net.minecraftforge.fml.loading.moddiscovery.ModFileParser/LOADING]: Considering mod file candidate E:\\mc\\libraries\\net\\minecraft\\ver\\1.20.1\\foo.jar'],
  ['资源包模型缺失告警', "[Worker-Main-5/WARN]: Exception loading blockstate definition: 'cratedelight:blockstates/brown_mushroom_crate.json' missing model for variant: 'cratedelight:b'"],
  ['模型烘焙告警', "[Worker-Main-11/WARN] [net.minecraft.client.resources.model.ModelBakery/]: Unable to load model: 'maidmarriage:x#inventory' referencing missing"],
  ['模型加载失败（ERROR 级但非致命）', '[Worker-Main-2/ERROR] [net.minecraft.client.resources.model.ModelManager/]: Failed to load model xiaoxuesjz:models/custom/baoxian.json'],
  ['资源包扫描 DEBUG', '[Render thread/DEBUG] [net.minecraftforge.resource.ResourcePackLoader/CORE]: Generating PackInfo named mod:entity_model_features for mod file E:\\mc\\x.jar'],
  ['模组 id 撞上 resourcepack', '[Render thread/INFO]: Reloading ResourceManager: vanilla, fabric (aclodgrabber, advanced_runtime_resource_pack, animatica)'],
  ['watchdog 配置项名', "[main/WARN]: Option 'mixin.feature.integrated_server_watchdog' overriden (by user configuration) to 'false'"],
  ['watchdog 模组名', '[main/DEBUG] [net.minecraftforge.fml.loading.moddiscovery.ModFileInfo/LOADING]: Found valid mod file fullstackwatchdog-1.0.1+1.19.2-forge.jar'],
  ['Failed to load mod 是 model 的子串', '[Worker-Main-2/ERROR] [net.minecraft.client.resources.model.ModelManager/]: Failed to load model bucket_of_frog:models/item/cold.json'],
  ['KubeJS 配方解析告警', "[KubeJS Recipe Event Worker 0/WARN]: Error parsing recipe dramaticdoors:x[minecraft:crafting_shaped]: {\"type\":\"minecraft:crafting_"],
  ['geckolib 解析告警', '[Worker-ResourceReload-8/INFO] [STDERR/]: [software.bernie.geckolib.core.molang.MolangParser:parseSymbolsMolang:259]: java.lang.IndexOutOfBoundsException'],
  ['音效播放告警', '[pool-15-thread-2/INFO]: [STDERR]: Error playing adjusted averaged sound: Index 1 out of bounds for length 0'],
  ['模组后台拉 GitHub 超时', "[Thread-15/WARN]: Cannot read file from 'https://raw.githubusercontent.com/x/y.json': Connection timed out"],
  ['模组 Patreon 检查超时', '[Render thread/WARN]: io exception while checking patreon: Read timed out'],
  ['模组拉贡献者名单超时', '[Thread-20/WARN]: Failed to fetch contributors data from url https://raw.githubusercontent.com/x/y'],
  ['异步 chunk loading 成功消息', '[Server thread/INFO]: Async chunk loading for player lichaohong completed'],
  ['nightconfig 监视线程堆栈帧', 'at com.electronwill.nightconfig.core.file.FileWatcher$WatcherThread.run(FileWatcher.java:181) ~[core-3.6.4.jar]'],
  ['OpenGL 提示语（非报错）', '[Render thread/INFO]: Creating GLProxy... If this is the last message you see there must have been an OpenGL error.'],
];
NOISE.forEach(([label, text]) => {
  const h = hitNames(text);
  ok('真实噪音不误判：' + label, h.length === 0, '误判成 [' + h.join(',') + ']');
});

/* 关键：噪音被排掉，但**真信号**不能被一起排掉。
   遥断那一卦的排除串很容易误伤真的服务器掉线，这里钉死。 */
ok('保住真信号：连不上 MC 服务器',
   has('io.netty.channel.AbstractChannel$AnnotatedConnectException: Connection timed out: getsockopt: HOST/26.240.183.73:25565', 'CONNECTION'),
   '行级排除把 25565 服务器超时误伤了');
ok('保住真信号：真实 Caused by 异常链',
   has('Caused by: java.lang.NoSuchMethodError: \'dev.kosmx.x.Bar.baz(int)\'', 'INCOMPATIBLE'),
   'STDERR/FileWatcher 排除误伤了真异常');
ok('保住真信号：资源包命名真问题',
   has("[Render thread/WARN]: Non [a-z0-9_.-] character in namespace minecraft_K in pack CHS.zip, ignoring", 'PATH ENCODING'),
   'WARN/DEBUG 排除误伤了真问题');

/* ══════════ 四、行级排除专项（漏诊比误判更严重） ══════════ */
console.log('[4] 行级排除：噪音行作废、真报错行必须留');

const MIXED = [
  '[Render thread/INFO] [GlDebug/]: OpenGL debug message: id=1286, type=GL_INVALID_ENUM, severity=GL_DEBUG_SEVERITY_NOTIFICATION',
  '[Render thread/INFO] [GlDebug/]: OpenGL debug message: id=1282, type=GL_OUT_OF_MEMORY, severity=GL_DEBUG_SEVERITY_NOTIFICATION',
  'org.lwjgl.LWJGLException: GLFW error 65542: [INITIALIZE] Failed to initialize GLFW',
].join('\n');
ok('同篇含噪音+真报错时仍能诊断出显卡', has(MIXED, 'GRAPHICS'), '实际=[' + hitNames(MIXED).join(',') + ']');
ok('同篇含噪音+真报错时噪音词不进结果',
   !(M.diagnose(MIXED, RULES) || []).some(h => h.m.includes('GL_INVALID_ENUM')),
   'GL_INVALID_ENUM 不该出现在结果里');
ok('纯噪音篇不诊断', M.diagnose(NEG[4][1], RULES) === null);

const c = M.compile(RULES).find(x => x.g.en === 'GRAPHICS');
ok('exclude 真的作用在命中的那一行', M.matchLine(c, NEG[4][1]) === null);
ok('exclude 不误伤同篇其他行', M.matchLine(c, MIXED.split('\n')[2]) !== null);

/* ══════════ 五、关键词质量 ══════════ */
console.log('[5] 关键词质量');

const allKw = RULES.flatMap(g => g.kw);
const allLow = allKw.map(k => k.toLowerCase());
ok('跨卦关键词不重复（重复会让两个卦同时命中打架）',
   new Set(allLow).size === allLow.length,
   allLow.filter((k, i) => allLow.indexOf(k) !== i).join(', '));

RS.SIG.forEach(s => s.kw.forEach(k => {
  ok('不含高危通用词: ' + k, !RS.RISKY.includes(k), s.id);
}));
/* 用了高危的 GL 词，就必须配 exclude，否则是定时炸弹 */
RS.SIG.forEach(s => {
  const gl = s.kw.some(k => /GL_INVALID_ENUM|GL_OUT_OF_MEMORY|OpenGL error/i.test(k));
  ok('GL 类必须配 exclude: ' + s.id, !gl || (s.exclude && s.exclude.length > 0));
});
/* 带 exclude 的卦，噪音行必须真的匹配得到 exclude */
RS.SIG.filter(s => s.exclude).forEach(s => {
  const hit = NEG.find(([, t]) => s.exclude.some(e => t.toLowerCase().includes(e.toLowerCase())));
  ok('exclude 有对应实测噪音样本: ' + s.id, !!hit, 'exclude 词在反样本里没出现，等于没验证');
});

/* 已存在误判的修复必须真的生效 —— 否则这轮白查。
   名讳这一条是「删词」：删掉后既不能误判，也不能靠 exclude 糊弄过去。 */
RS.FIXES.forEach(f => {
  const t = RULES.find(g => g.en === f.gua);
  ok('FIXES 卦存在: ' + f.gua, !!t);
  ok('FIXES 删掉的词已不在卦里: ' + f.gua,
     t && f.removeKw.every(r => !t.kw.some(k => k.toLowerCase() === r.toLowerCase())));
  ok('FIXES 没把卦删空: ' + f.gua, t && t.kw.length >= 2, '还剩 ' + (t ? t.kw.length : 0) + ' 条');
  ok('FIXES 写了原因: ' + f.gua, !!(f.why && f.why.length > 8));
});

/* ══════════ 六、确定性 ══════════ */
console.log('[6] 确定性');
[POS[3][1], POS[1][1], MIXED, NEG[0][1]].forEach((t, i) => {
  const a = JSON.stringify(M.diagnose(t, RULES));
  let det = true;
  for (let n = 0; n < 50; n++) if (JSON.stringify(M.diagnose(t, RULES)) !== a) { det = false; break; }
  ok('50 次结果完全一致 #' + (i + 1), det);
});
/* 顺序无关：打乱输入行的顺序，命中集合必须一致（不能靠行序偷懒） */
const shuf = MIXED.split('\n').reverse().join('\n');
ok('乱序后命中集合一致',
   JSON.stringify((M.diagnose(MIXED, RULES) || []).map(h => nm(h.g.name)).sort()) ===
   JSON.stringify((M.diagnose(shuf, RULES) || []).map(h => nm(h.g.name)).sort()));

/* ══════════ 报告 ══════════ */
console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
const nw = RS.SIG.reduce((s, x) => s + x.kw.length, 0);
console.log('补丁新增 ' + nw + ' 条关键词 | 卦库 ' + RULES.length + ' 卦 / ' + allKw.length + ' 关键词');
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
