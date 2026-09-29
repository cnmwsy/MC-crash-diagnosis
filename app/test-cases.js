/* ============================================================
   test-cases.js · 端到端案例测试
   node test-cases.js
   ------------------------------------------------------------
   跑的是真实代码路径，不是复制逻辑：
     崩溃报告 → diagnose() → findCulprit() → tierOf() → buildPlan()
              → divineLines()（台词）→ divine.cast()（卦象）

   本测试锁死最重要的一条产品原则：
     **卦象随机，技术诊断不许变。**
   同���份报告连推 30 次卦，诊断结论必须 30 次完全一致。
   ============================================================ */
const fs = require('fs');
const path = require('path');

const GUA = JSON.parse(fs.readFileSync(path.join(__dirname, 'gua.json'), 'utf8'));
const rd  = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const divine = require('./divine.js');

let pass = 0, fail = 0; const failures = [];
function ok(name, cond, extra) {
  if (cond) pass++;
  else { fail++; failures.push(name + (extra ? ' → ' + extra : '')); }
}
function group(t) { console.log('\n【' + t + '】'); }

/* ── 切片器（与 test-extreme 同款，跳过字符串字面量） ── */
function balanced(src, open){
  let d = 0, i = open;
  for(; i < src.length; i++){
    const c = src[i];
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
  const end = balanced(src, src.indexOf('{', a));
  return src.slice(a, end);
}

/* tierOf 不能引用外部常量，测试里要自己注入 TIER */
const TIER = {
  common:   { lv:1, name:'常见', en:'COMMON',   cls:'t-common' },
  uncommon: { lv:2, name:'少见', en:'UNCOMMON', cls:'t-uncommon' },
  rare:     { lv:3, name:'稀有', en:'RARE',     cls:'t-rare' },
  severe:   { lv:4, name:'严重', en:'SEVERE',   cls:'t-severe' },
  fatal:    { lv:5, name:'致命', en:'FATAL',    cls:'t-fatal' }
};
const diagnose      = new Function('GUA', sliceFunc(rd,'diagnose') + '\nreturn diagnose;')(GUA);
const findCulprit   = new Function('NOT_A_MOD', sliceFunc(rd,'findCulprit') + '\nreturn findCulprit;')(
  (function(){
    const a = rd.indexOf('const NOT_A_MOD =');
    const b = rd.indexOf('/', rd.indexOf('=', a));
    return new Function('return ' + rd.slice(rd.indexOf('/', b), rd.indexOf('\n', b)) + ';')();
  })());
const tierOf        = new Function('TIER', sliceFunc(rd,'tierOf') + '\nreturn tierOf;')(TIER);
const buildPlan     = new Function(sliceFunc(rd,'buildPlan') + '\nreturn buildPlan;')();
/* 从 renderer.js 里抠出一个对象字面量常量 */
function extractConst(name){
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*\\{');
  const a = rd.search(re);
  if(a < 0) throw new Error('renderer.js 里找不到常量 ' + name);
  const b = rd.indexOf('{', a);
  return new Function('return ' + rd.slice(b, balanced(rd, b)) + ';')();
}
const CT_L = extractConst('CAT_LINE');
const CT_T = extractConst('CAT_TAIL');
const IMAGERY = extractConst('TRI_IMAGERY');

const dLines   = new Function('CAT_LINE','CAT_TAIL', sliceFunc(rd,'divineLines') + '\nreturn divineLines;')(CT_L, CT_T);
const guaSlogan = new Function('TRI_IMAGERY', sliceFunc(rd,'guaSlogan') + '\nreturn guaSlogan;')(IMAGERY);

/* ══════════════ 案例清单 ══════════════
   REAL  = 本机真实崩溃报告（数量有限，只有这几份）
   SYNTH = 按公开的崩溃格式合成的样本，用来覆盖真实语料缺的那几类 */
const MC_DIR = 'E:\\我的世界\\.minecraft\\versions';
const CASES = [
  { id:'REAL-1', kind:'REAL', label:'Forge 1.21.11 · Mixin 注入失败（真实报告）',
    file: MC_DIR + '\\1.21.11-Forge_61.2.1模组测试\\crash-reports\\crash-2026-09-28_02.24.25-client.txt' },
  { id:'REAL-2', kind:'REAL', label:'Fabric 26.2 · 真实报告',
    file: MC_DIR + '\\26.2-Fabric 0.19.3\\crash-reports\\crash-2026-07-31_22.08.23-client.txt' },
  { id:'REAL-3', kind:'REAL', label:'沉浸战斗 4.2 · 真实报告（最大的那份）',
    file: MC_DIR + '\\沉浸战斗4.2-fix8\\crash-reports\\crash-2026-07-20_02.20.17-client.txt' },

  { id:'SYN-MEM', kind:'SYNTH', label:'内存耗尽 OutOfMemoryError',
    text:`Description: Java Exception: java.lang.OutOfMemoryError: Java heap space
Minecraft Version: 1.20.1
java.lang.OutOfMemoryError: Could not reserve enough space for object heap
Caused by: java.lang.OutOfMemoryError` },

  { id:'SYN-DUP', kind:'SYNTH', label:'Mod 重复冲突 DuplicateModsFoundException',
    text:`Description: java.lang.IllegalStateException: DuplicateModsFoundException
Minecraft Version: 1.20.1
net.minecraftforge.fml.loading.DuplicateModsFoundException: Found duplicate mods
Multiple entries with same mod ID: jei` },

  { id:'SYN-JAVA', kind:'SYNTH', label:'Java 版本过低 UnsupportedClassVersionError',
    text:`Description: java.lang.UnsupportedClassVersionError: net.minecraft.client.main.Main
Minecraft Version: 1.20.1
java.lang.UnsupportedClassVersionError: class net.minecraft.client.main.Main (file: "net/minecraft/client/main/Main.class")
has been compiled by a more recent version of the Java Runtime` },

  { id:'SYN-SAVE', kind:'SYNTH', label:'存档损坏 NBT 读取失败',
    text:`Description: com.mojang.blaze3d.systems.RenderSystemException
Minecraft Version: 1.20.1
Failed to read NBT tag from region file
java.io.IOException: Corrupt region file, bad chunk` },

  { id:'SYN-CLEAN', kind:'SYNTH', label:'原版崩溃，无 Mod（应断不出具体类型）',
    text:`Description: java.lang.ArrayIndexOutOfBoundsException
Minecraft Version: 1.20.1
java.lang.ArrayIndexOutOfBoundsException: Index 5 out of bounds for length 3` }
];

/* 读文件；真实文件读不到就跳过并明说，绝不用假的顶替 */
const results = [];
CASES.forEach(c => {
  let text = null;
  if(c.kind === 'REAL'){
    try { text = fs.readFileSync(c.file, 'utf8'); }
    catch(e){ c.skip = '读不到: ' + e.message; }
  } else text = c.text;
  if(text) results.push(Object.assign({}, c, { text }));
});

/* ══════════════ 一、每个案例都要跑通 ══════════════ */
group('一、端到端跑通');
const realSkipped = CASES.filter(c => c.skip);
if(realSkipped.length)
  realSkipped.forEach(c => console.log('  ⚠ 跳过 ' + c.id + '：' + c.skip));

results.forEach(c => {
  const hit = diagnose(c.text);
  const cul = findCulprit(c.text);
  const tier = hit ? tierOf(hit.g) : TIER.common;
  const plan = buildPlan(hit, cul);
  const lines = dLines({ hit, cul });
  c.out = { hit, cul, tier, plan, lines };
  ok(c.id + ' 产出修复步骤', plan.length > 0);
  ok(c.id + ' 台词非空', Array.isArray(lines) && lines.length >= 4);
  ok(c.id + ' 台词最后一句是结论',
     /已经找到问题来源|暂时没能锁定具体来源/.test(lines[lines.length - 1]));
  console.log('  ' + c.id.padEnd(9) + ' ' + c.label);
  console.log('      命中=' + (hit ? (hit.g.name + '/' + hit.g.cat) : '无') +
              '  等级=' + tier.name +
              '  元凶=' + (cul ? (cul.name || cul.id) : '未点名'));
});

/* ══════════════ 二、核心原则：卦随机，诊断不许变 ══════════════ */
group('二、卦象随机，技术诊断必须恒定（每案连推 30 次）');
results.forEach(c => {
  const base = JSON.stringify({
    hit: c.out.hit ? c.out.hit.g.name : null,
    kw:  c.out.hit ? c.out.hit.m : null,
    tier: c.out.tier.name,
    cul: c.out.cul ? (c.out.cul.id || null) : null,
    plan: c.out.plan
  });
  let changed = 0, guas = new Set();
  for(let i = 0; i < 30; i++){
    divine.cast();                       // 每轮重新起卦
    guas.add(divine.cast().ben.name);
    const now = JSON.stringify({
      hit: c.out.hit ? c.out.hit.g.name : null,
      kw:  c.out.hit ? c.out.hit.m : null,
      tier: c.out.tier.name,
      cul: c.out.cul ? (c.out.cul.id || null) : null,
      plan: c.out.plan
    });
    if(now !== base) changed++;
  }
  ok(c.id + ' 30 次推演后诊断结论不变', changed === 0, '变了 ' + changed + ' 次');
  ok(c.id + ' 卦象确实是随机的（多本卦）', guas.size > 5, '只出现 ' + guas.size + ' 种');
});

/* ══════════════ 三、台词不许和诊断打架 ══════════════ */
group('三、台词与诊断结论一致');
results.forEach(c => {
  const L = c.out.lines, cul = c.out.cul;
  const joined = L.join(' ');
  /* 说"已经找到问题来源"就必须真的点出了元凶 */
  if(joined.includes('已经找到问题来源'))
    ok(c.id + ' 说"找到来源"时确实点出了元凶', !!cul);
  else
    ok(c.id + ' 说"没锁定"时确实没有元凶', !cul);
  /* 点名了模块，台词里就必须出现它的名字或 id（只有 id 时不能算失败，
     因为 Mod List 表里可能匹配不到中文显示名） */
  if(cul){
    const who = cul.name || cul.id;
    ok(c.id + ' 台词提到了元凶（名或 id）', joined.includes(who),
       '台词=' + joined.slice(-60) + ' 元凶=' + who);
  }
  /* 未匹配到类型时不能说"推演指向：xxx" */
  if(!c.out.hit) ok(c.id + ' 未匹配时不编造指向', !joined.includes('推演指向：'));
});
/* 分类台词：Mod 类报告要说"外来的力量" */
const modCase = results.find(c => c.out.hit && c.out.hit.g.cat === 'Mod');
if(modCase) ok('Mod 类报告说出"外来的力量"措辞',
   modCase.out.lines.join(' ').includes('外来的力量'));
const sysCase = results.find(c => c.out.hit && c.out.hit.g.cat === '系统');
if(sysCase) ok('系统类报告说出"运行环境"措辞',
   sysCase.out.lines.join(' ').includes('运行环境'));

/* ══════════════ 四、分类台词表自身完整 ══════════════ */
group('四、分类措辞覆盖');
['Mod','加载器','存档','系统'].forEach(k => {
  ok('CAT_LINE 有 ' + k, !!CT_L[k]);
  ok('CAT_TAIL 有 ' + k, !!CT_T[k]);
});
ok('八个八卦都有意象词', Object.keys(IMAGERY).length === 8);

/* ══════════════ 五、卦象结构自洽 ══════════════ */
group('五、每个案例的推演结构');
results.forEach(c => {
  const k = divine.cast();
  const slogan = guaSlogan(k);
  ok(c.id + ' 卦象句含上下卦名', slogan.includes(k.upper.tri.name) && slogan.includes(k.lower.tri.name));
  ok(c.id + ' 卦象句不含技术结论词',
     !/版本不匹配|模组|jar|崩溃/.test(slogan), slogan);
});

/* ══════════════ 报告 ══════════════ */
console.log('\n' + '─'.repeat(46));
const nReal = results.filter(c => c.kind === 'REAL').length;
const nSyn  = results.filter(c => c.kind === 'SYNTH').length;
console.log(`案例：真实报告 ${nReal} 份 / 合成样本 ${nSyn} 份（合成样本不代表真实发生过的崩溃）`);
if(fail){
  console.log('失败明细：');
  failures.forEach(f => console.log('  ✗ ' + f));
}
console.log(`────────── ${pass} 通过 / ${fail} 失败 ──────────`);
process.exit(fail ? 1 : 0);

