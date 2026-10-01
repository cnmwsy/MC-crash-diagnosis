/* ============================================================
   loader-audit.js · 扫描所有实例的 mods 目录，找加载器混装 / 版本错配
   ------------------------------------------------------------
   为什么单独做一个：崩溃报告只会报**第一个**被排序器撞上的问题。
   一个坏掉的实例往往同时有好几个问题（版本不对 + 混装 + 缺前置），
   修好一个才会露出下一个 —— 报告本身不会一次告诉你全部。

   这跟"从日志推断"是两回事：这里是直接读实例的 mods 目录，
   属于**事实**，不是猜测。
   ============================================================ */
const fs = require('fs'), path = require('path');

const ROOT = 'E:\\我的世界\\.minecraft\\versions';

/* 从 jar 文件名判断它属于哪个加载器。
   置信度分层很重要 —— 见下面每一条的注释。 */
function judge(fname) {
  const f = fname.toLowerCase();
  // 先剥掉 [中文显示名] 前缀，很多整合包习惯这么命名
  const bare = f.replace(/^\[[^\]]*\]\s*/, '');

  const hits = [];
  // 明确的加载器标记
  if (/-fabric[-_]/.test(bare) || /^fabric[-_]/.test(bare) || /[-_]fabric[-_.]/.test(bare)) hits.push('Fabric');
  if (/-neoforge[-_]/.test(bare) || /^neoforge[-_]/.test(bare) || /[-_]neoforge[-_.]/.test(bare) || /forge.*neoforge|neoforge.*forge/.test(bare)) hits.push('NeoForge');
  if (/-forge[-_]/.test(bare) || /[-_]forge[-_.]/.test(bare) || /forge/.test(bare) && !/neoforge/.test(bare)) hits.push('Forge');
  if (/-quilt[-_]/.test(bare)) hits.push('Quilt');

  // ⚠️ 这里**故意不做**"从文件名推 MC 版本"这件事，试了三版全错：
  //   v1 取第一个 x.y.z              → 抓到模组自己的版本（fabric-api-0.92.11 → 0.92.11）
  //   v2 取 loader 标记后那段          → 还是模组版本（jei-1.20.1-fabric-15.21.0 → 15.21.0）
  //   v3 取最后一个 -x.y.z            → 同样（easy_npc-forge-1.21.11-7.12.1 → 7.12.1）
  // CurseForge 命名是 <mod>-<mc版本>-<loader>-<mod版本>，两段版本号格式一模一样，
  // 光看文件名分不出来。32 个实例能报出 30+ 条"版本错配"，几乎全是假的。
  //
  // 真正可靠的来源只有两个，都不是文件名：
  //   ① 崩溃报告自己说的：Failure message: Mod x requires minecraft 1.13.2
  //      —— 报告里已经查出来了，App 现在就是靠它判定的
  //   ② jar 内部元数据：META-INF/mods.toml（Forge/NeoForge）、
  //      fabric.mod.json（Fabric）里显式声明的 minecraft 依赖版本
  return { loaders: [...new Set(hits)] };
}

/* 实例用哪个加载器：从目录名 + 版本 json 推断 */
function instanceLoader(name) {
  if (/neoforge/i.test(name)) return 'NeoForge';
  if (/forge/i.test(name) && !/neoforge/i.test(name)) return 'Forge';
  if (/fabric/i.test(name)) return 'Fabric';
  if (/quilt/i.test(name)) return 'Quilt';
  return null;
}

const out = [];
let nInst = 0, nMixed = 0, nTotJars = 0, nDupeLoader = 0;
const mixedList = [], dupeList = [];

for (const inst of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!inst.isDirectory()) continue;
  const modsDir = path.join(ROOT, inst.name, 'mods');
  let jars = [];
  try { jars = fs.readdirSync(modsDir).filter(x => /\.jar$/i.test(x)); } catch (e) { continue; }
  if (!jars.length) continue;
  nInst++; nTotJars += jars.length;

  const instLoader = instanceLoader(inst.name);
  /* 实例自己的 MC 版本。
     ⚠️ 实例目录名的版本号在**开头**（"1.21.11-Forge_61.2.1模组测试"），
     第一版只写了 /-(\d+\.\d+)-/ 这种"夹在两个连字符之间"的形态，
     结果 32 个实例一个都没匹配上，版本错配整段检查被静悄悄跳过了 ——
     恰好漏掉了刚刚真机出问题的那一类。 */
  const instMC = ((inst.name.match(/^(\d+\.\d+(?:\.\d+)?)/) ||
                   inst.name.match(/-(\d+\.\d+(?:\.\d+)?)-/) || [])[1]) || null;

  const byLoader = {};
  jars.forEach(j => {
    judge(j).loaders.forEach(L => { (byLoader[L] = byLoader[L] || []).push(j); });
  });

  const found = Object.keys(byLoader);
  /* 实例是 Forge/NeoForge，但目录里有 Fabric/Quilt 模组 → 混装。
     这个判定是**可靠**的：-fabric- / -neoforge- 这类标记在文件名里无歧义，
     跟"推 MC 版本"完全不同，那件事已经证明做不了。 */
  const isMain = instLoader === 'Forge' || instLoader === 'NeoForge';
  const hasFabric = found.includes('Fabric');
  const hasQuilt = found.includes('Quilt');
  if (isMain && (hasFabric || hasQuilt)) {
    nMixed++;
    mixedList.push({ inst: inst.name, instLoader, foreign: hasFabric ? 'Fabric' : 'Quilt',
      files: hasFabric ? byLoader.Fabric : byLoader.Quilt });
  }
  /* 同一个模组装了多份不同加载器的版本（BiomesOPlenty 同时有 -fabric- 和 -neoforge-） */
  const dupeBase = {};
  jars.forEach(j => {
    const base = j.toLowerCase().replace(/^\[[^\]]*\]\s*/, '')
      .replace(/[-_+](fabric|forge|neoforge|quilt)[-_.]?/g, '-')
      .replace(/[-_+]\d[\d.+]*(\.jar|\.disabled)$/, '').replace(/[-_.]+$/, '');
    if (base.length < 4) return;
    (dupeBase[base] = dupeBase[base] || []).push(j);
  });
  Object.keys(dupeBase).forEach(b => {
    if (dupeBase[b].length > 1) { nDupeLoader++; dupeList.push({ inst: inst.name, files: dupeBase[b] }); }
  });
}

out.push('扫描了 ' + nInst + ' 个有 mods 的实例，共 ' + nTotJars + ' 个 jar');
out.push('');
out.push('=== 加载器混装（Forge/NeoForge 实例里出现 Fabric/Quilt 模组）: ' + nMixed + ' 个实例 ===');
mixedList.forEach(m => {
  out.push('  ' + m.inst + '   [实例是 ' + m.instLoader + ']');
  m.files.forEach(f => out.push('      ' + f));
});
out.push('');
out.push('=== 同一模组装了多份不同加载器的版本: ' + nDupeLoader + ' 处 ===');
dupeList.forEach(d => {
  out.push('  ' + d.inst);
  d.files.forEach(f => out.push('      ' + f));
});

fs.writeFileSync(path.join(__dirname, 'loader-audit.md'), out.join('\n'), 'utf8');
console.log(out.slice(0, 3).join('\n'));
console.log('已写 loader-audit.md');
