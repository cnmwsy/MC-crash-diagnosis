/* ============================================================
   崩溃算卦 · 极端场景测试（app 版）
   直接从 app\gua.json 与 app\renderer.js 取真实代码，不复制逻辑
   运行： node app\test-extreme.js
   ============================================================ */
const fs = require('fs');
const path = require('path');

const GUA_PATH = path.join(__dirname, 'gua.json');
const RD_PATH   = path.join(__dirname, 'renderer.js');

const GUA = JSON.parse(fs.readFileSync(GUA_PATH, 'utf8'));
const rd  = fs.readFileSync(RD_PATH, 'utf8');

/* 括号配对提取，跳过字符串字面量 */
function balanced(src, open){
  const pairs = { '{':'}', '[':']' };
  let d = 0, i = open;
  for(; i < src.length; i++){
    const c = src[i];
    // ⚠️ 转义必须优先处理：正则里的 \[ \] 不配对，不跳过就会把函数体截断
    if(c === '\\'){ i++; continue; }
    if(c === '"' || c === "'" || c === '`'){
      const q = c;
      for(i++; i < src.length; i++){ if(src[i]==='\\'){i++;continue;} if(src[i]===q) break; }
      continue;
    }
    if(c === '{' || c === '[') d++;
    else if(c === '}' || c === ']'){ d--; if(d === 0) return i + 1; }
  }
  throw new Error('括号未闭合');
}
function sliceFunc(src, name){
  const a = src.indexOf('function ' + name);
  if(a < 0) throw new Error('renderer.js 里找不到 ' + name);
  const b = src.indexOf('{', a);
  const end = balanced(src, b);
  const body = src.slice(a, end);
  if(end - a < 80 || !body.trimEnd().endsWith('}'))
    throw new Error('切片器把 ' + name + ' 切短了——多半是函数里有"字符类嵌字面 ["的正则，改用 new RegExp 字符串写法');
  return body;
}

/* diagnose 现在只是转发到 match-gua.js，本身不认识 window。
   这里把 GUA 和 MatchGua 一起注进沙箱 —— 和产品里 index.html 引两个 script
   是一回事，测的还是同一份实现。 */
const MatchGua = require('./match-gua.js');
const diagnose = new Function('GUA','MatchGua', sliceFunc(rd,'diagnose') + '\nreturn diagnose;')(GUA, MatchGua);

/* diagnose 返回的是**命中数组**（一份日志点多个卦是常态）。
   这里是极端场景测试，只关心主因，所以统一取 top1。 */
const topGua = r => (Array.isArray(r) && r.length) ? r[0].g : null;

/* ⚠️ 防假通过：卦库没加载出来就直接判测试无效 */
if(!Array.isArray(GUA) || GUA.length < 10){
  console.error('✗✗ 卦库加载失败，测试无效'); process.exit(2);
}
if(GUA.some(g=>!g.bz)){
  console.error('✗✗ 有卦缺 bz 卦位字段：' +
    GUA.filter(g=>!g.bz).map(g=>g.name).join('、')); process.exit(2);
}

const KW = GUA.reduce((s,g)=>s+g.kw.length,0);
console.log(`【自检】卦库 ${GUA.length} 卦 / ${KW} 关键词 / 卦位齐全 —— 下面结果可信`);

/* ============================ 用例 ============================ */
const MUST_NULL = [
  ["空字符串",""],
  ["单个空格","   "],
  ["纯数字","12345678901234567890"],
  ["猫片配文","今天天气不错适合遛猫顺便晒个太阳"],
  ["英文闲聊","hello how are you today"],
  ["游戏内正常聊天","有人一起挖矿吗？我去那边看看"],
  ["乱码损坏","\x00\x01\x02�ÿ���"],
  ["HTML 注入","<script>alert(1)</script>"],
  ["卡阈值下","OutOfMem"],
  ["差一个字母(防误报)","java.lang.OutOfMemoryErro"],
  ["相似但不等(防误报)","DuplicateModFound"],
  ["只有版本号","1.20.1 Forge 47.4.22"],
  ["路径里带 crash 字样","D:\\我的世界\\.minecraft\\versions\\crash-test\\"],
  ["游戏正常日志行","[12:34:56] [main/INFO]: Loading 3 mods"],
  ["全是括号符号","(){}[]<>《》【】——…"],
  ["emoji 轰炸","🎮⛏️🧱💥🔥😭💀"],
];

const MUST_HIT = [
  ["OOM 标准","java.lang.OutOfMemoryError: Java heap space","虚 耗"],
  ["真实沉浸战斗报告","SINYTRA CONNECTOR IS PRESENT!\nEmbeddium instance tainted by mods: [oculus, cullleaves]\njava.lang.IndexOutOfBoundsException: Index 98 out of bounds for length 46","浸 染"],
  ["Rubidium+Embeddium","net.minecraftforge.fml.loading.DuplicateModsFoundException: Found duplicate mods\nMultiple entries with same mod ID","相 冲"],
  /* 这条原来期望「名 讳」——那是因为样本里带了 Fabric 的包名，
     而名讳卦有一条拿包名当关键词的坏词（已在 real-signatures.js FIXES 里删掉）。
     也就是说：这条测试以前是**因为错误的原因而绿**。
     改判「无卦」是**如实反映现状**，不是把测试改绿：
       ClassNotFoundException 在真实语料里 25 份正常日志误触发 992 次
       （Mixin 扫描类的常规 WARN），已从卦库撤掉。
     这是一个**已知盲区**，等有真实崩溃样本证明它足够特指再加回来。 */
  ["类找不到：已知盲区（误判率过高，暂不支持）",
   "java.lang.ClassNotFoundException: net.fabricmc.loader.impl.launch.knot.KnotClient", null],
  ["大小写混写","JAVA.LANG.OUTOFMEMORYERROR","虚 耗"],
  ["带前后噪声","blah blah\njava.lang.OutOfMemoryError\ntrailing","虚 耗"],
  ["存档损坏","Exception reading *\\level.dat\nCaused by: java.util.zip.ZipException: invalid distance too far back","埋 骨"],
  ["缺依赖","Missing or unsupported mandatory dependencies\nMod requires","断 链"],
  ["Java 版本错","java.lang.UnsupportedClassVersionError: class file version 61.0","逆 时"],
  ["显卡","Couldn't set pixel format\nPixel format not accelerated","障 目"],
  ["Watchdog 卡死","java.lang.Error: Watchdog (Client shutdown from post-main)\nServerWatchdog","悬 机"],
  ["长报告只含尾部","[lots of stack]\nCaused by: java.lang.OutOfMemoryError\n","虚 耗"],
];

let pass=0, fail=0;
console.log('\n╔══════════ 一、必须断不出（宁可不出，不可乱断）══════════');
for(const [n,inp] of MUST_NULL){
  let r, err=null;
  try{ r = diagnose(inp); }catch(e){ err = e.message; }
  if(err){ fail++; console.log(` ✗ ${n} → 抛异常 ${err}`); continue; }
  const got = topGua(r) ? topGua(r).name : null;
  const ok = got === null;
  ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} ${n} → ${got ?? '（无卦）'}${ok?'':'  ← 误判！本该无卦'}`);
}
console.log('\n╔══════════ 二、必须断出 ══════════');
for(const [n,inp,want] of MUST_HIT){
  let r, err=null;
  try{ r = diagnose(inp); }catch(e){ err = e.message; }
  if(err){ fail++; console.log(` ✗ ${n} → 抛异常 ${err}`); continue; }
  const got = topGua(r) ? topGua(r).name : null;
  const ok = got === want;
  ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} ${n} → ${got ?? '（无卦）'}${ok?'':'  期望 '+want}`);
}
console.log('\n╔══════════ 三、卦位覆盖 ══════════');
const seen = new Set(GUA.map(g=>g.bz));
['qian','kun','li','zhen','xun','kan','gen','dui'].forEach(k=>{
  const ok = seen.has(k);
  ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} ${k} (${({qian:'乾',kun:'坤',li:'离',zhen:'震',xun:'巽',kan:'坎',gen:'艮',dui:'兑'})[k]}) 有卦归属`);
});
console.log('\n╔══════════ 四、元凶点名 ══════════');
// NOT_A_MOD 是模块级常量，得像 GUA 一样注进去
const NOT_A_MOD_SRC = rd.match(/const NOT_A_MOD\s*=\s*\/[^\n]*?\/i;/)[0];
const findCulprit = new Function(NOT_A_MOD_SRC + '\n' + sliceFunc(rd,'findCulprit') + '\nreturn findCulprit;')();
const CUL_YES = [
  ["Mixin 真实报告（主人 09-28 那份）",
   "Caused by: org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [entity_sound_features.mixins.json:MixinWeighedSoundEvents] from phase [DEFAULT] in config [entity_sound_features.mixins.json] FAILED during APPLY",
   "entity_sound_features"],
  ["Suspected Mods 区块（跳过 minecraft/forge）",
   "Suspected Mods:\n\tminecraft (minecraft-1.21.11.jar)\n\tforge (forge-1.21.11.jar)\n\tsodium (sodium-0.6.jar)",
   "sodium"],
  ["from mod xxx", "java.lang.NoSuchMethodError: 'void net.minecraft.class_1234.method()' from mod rubidium", "rubidium"],
  ["Mod ID: 'xxx'", "Exception during event: Encountered exception\n\tMod ID: 'oculus' failed", "oculus"],
];
const CUL_NO = ["", "今天天气不错适合遛猫", "C:\\games\\mods\\sodium.jar",
  "Suspected Mods:\n\tminecraft (minecraft.jar)\n\tforge (forge.jar)"];
for(const [n,inp,want] of CUL_YES){
  const got = (findCulprit(inp)||{}).id ?? null;
  const ok = got === want; ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} ${n} → ${got ?? '（没点出）'}${ok?'':'  期望 '+want}`);
}
for(const inp of CUL_NO){
  const got = findCulprit(inp);
  const ok = got === null; ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} 不许乱点名：「${String(inp).slice(0,26).replace(/\n/g,'⏎')}」→ ${got?('误报 '+got.id):'没点出'}`);
}
console.log('\n╔══════════ 五、元凶档案（显示名/jar/版本不匹配） ══════════');
const REAL_FRAG = [
  '---- Minecraft Crash Report ----',
  'Minecraft Version: 1.21.11',
  'Description: Initializing game',
  'org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: An unexpected critical error was encountered',
  'Caused by: org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [entity_sound_features.mixins.json:MixinWeighedSoundEvents] from phase [DEFAULT] in config [entity_sound_features.mixins.json] FAILED during APPLY',
  '\tMod List:',
  '\t\t[实体声音特性] entity_sound_features-0.8.2-1.21.9-forge.|Entity Sound Features         |entity_sound_features         |0.8.2               |COMMON_SET|Manifest: NOSIGNATURE',
].join('\n');
{
  const c = findCulprit(REAL_FRAG) || {};
  const t1 = c.id === 'entity_sound_features';
  const t2 = c.name === '实体声音特性';
  const t3 = c.jar === 'entity_sound_features-0.8.2-1.21.9-forge.';
  const t4 = c.gameVer === '1.21.11';
  const t5 = c.jarVer === '1.21.9';
  const t6 = c.mismatch === true;
  [[t1,'元凶 id'],[t2,'显示名'],[t3,'jar 文件'],[t4,'游戏版本'],[t5,'jar 目标版本'],[t6,'判定版本不匹配']]
    .forEach(([ok,nm]) => { ok?pass++:fail++; console.log(` ${ok?'✓':'✗'} ${nm}${ok?'':'  实际 '+JSON.stringify({id:c.id,name:c.name,jar:c.jar,gameVer:c.gameVer,jarVer:c.jarVer,mismatch:c.mismatch})}`); });
  // 版本匹配的情况：不能误报"不匹配"
  const c2 = findCulprit(REAL_FRAG.replace('1.21.9-forge','1.21.11-forge').replace('Minecraft Version: 1.21.11','Minecraft Version: 1.21.11')) || {};
  const ok7 = c2.mismatch === false;
  ok7?pass++:fail++;
  console.log(` ${ok7?'✓':'✗'} 版本一致时不误报（实际 ${JSON.stringify(c2.mismatch)}）`);
}
console.log('\n╔══════════ 六、拖进来的东西是哪一类 ══════════');
const classifyDrop = new Function(sliceFunc(rd,'classifyDrop') + '\nreturn classifyDrop;')();
const DROP_CASES = [
  ["崩溃报告 txt",       ["crash-2026-09-28_02.24.25-client.txt", "text/plain"],       "report"],
  ["日志 log",           ["latest.log", ""],                                            "report"],
  ["json",               ["mc.json", "application/json"],                               "report"],
  ["PCL 报错截图 png",   ["PCL报错.png", "image/png"],                                  "image"],
  ["截图大写后缀",       ["screenshot.JPG", ""],                                        "image"],
  ["webp 截图",          ["clipboard.webp", "image/webp"],                              "image"],
  ["模组 jar 不认",      ["sodium-0.6.jar", ""],                                        "other"],
  ["exe 不认",           ["installer.exe", ""],                                         "other"],
];
for(const [n, args, want] of DROP_CASES){
  const got = classifyDrop(args[0], args[1]);
  const ok = got === want; ok?pass++:fail++;
  console.log(` ${ok?'✓':'✗'} ${n} → ${got}${ok?'':'  期望 '+want}`);
}
/* ── 七、错误等级（Minecraft 稀有度阶梯）──
   等级是展示给用户看的东西，写错就会把"丢档"显示成"小事"，必须锁死。 */
console.log('\n╔══════════ 七、错误等级 ══════════');
const TIER_SRC = rd.match(/const TIER = \{[\s\S]*?\n\};/);
if(!TIER_SRC){ console.error('✗✗ renderer.js 里找不到 TIER 常量，测试无效'); process.exit(2); }
const tierOf = new Function(TIER_SRC[0] + '\n' + sliceFunc(rd,'tierOf') + '\nreturn tierOf;')();

{
  const g = (name, cat) => GUA.find(x => x.cat === cat && x.name !== '埋 骨') || {name, cat};
  const cases = [
    ['埋骨（存档骨架已碎）→ 致命', GUA.find(x=>x.name==='埋 骨') || {name:'埋 骨',cat:'存档'}, '致命'],
    ['存档类（非埋骨）→ 严重',     g('尘 垢','存档'),   '严重'],
    ['加载器类 → 严重',            g('断 链','加载器'), '严重'],
    ['Mod 类 → 稀有',              g('相 冲','Mod'),    '稀有'],
    ['系统类 → 少见',              g('逆 时','系统'),   '少见'],
  ];
  for(const [n, gua, want] of cases){
    const got = (tierOf(gua)||{}).name;
    const ok = got === want; ok?pass++:fail++;
    console.log(` ${ok?'✓':'✗'} ${n} → ${got}${ok?'':'  期望 '+want}`);
  }
  // 每一卦都必须有等级，不能是 undefined（否则徽章会显示空白）
  const missing = GUA.filter(x => !(tierOf(x)||{}).lv).map(x=>x.name);
  const ok1 = missing.length === 0; ok1?pass++:fail++;
  console.log(` ${ok1?'✓':'✗'} 全部 ${GUA.length} 卦都有等级${ok1?'':'  缺：'+missing.join('、')}`);
  // 确定性：同一卦两次必须一样（不能随机会跳级）
  const a = (tierOf(GUA[0])||{}).lv, b = (tierOf(GUA[0])||{}).lv;
  const ok2 = a && a === b; ok2?pass++:fail++;
  console.log(` ${ok2?'✓':'✗'} 同一卦等级恒定（${a}）`);
  // 不能全部挤在同一级，否则这个分级没意义
  const lvs = new Set(GUA.map(x=>(tierOf(x)||{}).lv));
  const ok3 = lvs.size >= 3; ok3?pass++:fail++;
  console.log(` ${ok3?'✓':'✗'} 等级有区分度（实际 ${lvs.size} 档：${[...lvs].join(' ')}）`);
  // 明确不用紫色：等级色里不许出现紫
  const clsAll = Object.values(new Function(TIER_SRC[0] + '\nreturn TIER;')()).map(t=>t.cls);
  const ok4 = clsAll.every(c => /^t-(common|uncommon|rare|severe|fatal)$/.test(c));
  ok4?pass++:fail++;
  console.log(` ${ok4?'✓':'✗'} 等级类名不含紫色档（${clsAll.join(' ')}）`);
}

console.log(`\n────────── ${pass} 通过 / ${fail} 失败 ──────────\n`);
process.exit(fail?1:0);
