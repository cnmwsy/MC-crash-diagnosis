/* ============================================================
   instance-audit.js · 实例体检：直接读 mods 目录，不依赖崩溃报告
   ------------------------------------------------------------
   为什么要有这个：崩溃报告一次只能告诉你**第一个**撞上的问题。
   玩家 2026-10-01 那次就是：Forge 排序器走到 Xaero 版本不对就中止了，
   同一个实例里还躺着两个 Fabric 模组，报告压根没提。
   修好一个才会露出下一个 —— 那就得**直接看文件夹**。

   判定依据分两层，能读 jar 内部就用内部的，读不了才退回文件名并标「疑似」：
     内部（准）：  META-INF/mods.toml          → Forge
                  META-INF/neoforge.mods.toml → NeoForge
                  fabric.mod.json             → Fabric
                  quilt.mod.json              → Quilt
                  两个都有 = 双兼容包，**不算混装**
                  ⚠️ NeoForge 用的是 neoforge.mods.toml，不是 mods.toml。
                     第一版只认 mods.toml，2240 个 jar 里 180 个对不上，
                     comforts/sodium/Jade/iris 一票 NeoForge 全被当成"没元数据"。
     文件名（弱）：-fabric- / -neoforge- / -forge- 这类标记
                  跟内部对不上时**不静默**，标成「疑似」交给玩家判断。

   刻意**不做**：从文件名推 MC 版本。CurseForge 命名是
   <mod>-<MC版本>-<loader>-<模组版本>，两段格式一样，分不出来，
   硬猜会造出几十条假警报。MC 版本错配交给崩溃报告自己说。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { detectLoaders } = require('./zip-entries.js');

/* ── 实例用的加载器 ──
   优先读版本 json（准），读不到才从目录名猜。 */
function instanceLoader(instDir) {
  let j = null;
  try { j = JSON.parse(fs.readFileSync(path.join(instDir, instDir, '1.20.1.json'), 'utf8')); } catch (e) {}
  if (!j) {
    try {
      const f = fs.readdirSync(instDir).find(x => /\.json$/i.test(x) && /^[\d]/.test(x));
      if (f) j = JSON.parse(fs.readFileSync(path.join(instDir, f), 'utf8'));
    } catch (e) {}
  }
  if (j && j.inheritsFrom) {
    const b = String(j.inheritsFrom).toLowerCase();
    if (b.includes('neoforge')) return { loader: 'NeoForge', from: '版本json' };
    if (b.includes('forge')) return { loader: 'Forge', from: '版本json' };
    if (b.includes('fabric')) return { loader: 'Fabric', from: '版本json' };
    if (b.includes('quilt')) return { loader: 'Quilt', from: '版本json' };
  }
  const n = path.basename(instDir).toLowerCase();
  const g = /neoforge/.test(n) ? 'NeoForge' : /forge/.test(n) ? 'Forge' : /quilt/.test(n) ? 'Quilt' : /fabric/.test(n) ? 'Fabric' : null;
  return { loader: g, from: '目录名推测' };
}

/* ── 从文件名猜（读不了 jar 内部时的降级依据）──
   前缀允许 - 或 _：CurseForge 规范是 -loader-，但玩家整合包里
   the_boys_Fabric_Forge 这种 _loader_ 写法也真实存在
   （第一版只认连字符，把这条判成"没线索"了）。
   注意这只是**降级**依据，读得到 jar 内部时一律以内部声明为准。 */
function fromName(fname) {
  const bare = String(fname).toLowerCase().replace(/^\[[^\]]*\]\s*/, '');
  const out = [];
  const hit = re => { const m = bare.match(re); return !!m; };
  if (hit(/[-_]neoforge[-_.]/)) out.push('NeoForge');
  if (hit(/[-_]fabric[-_.]/)) out.push('Fabric');
  if (hit(/[-_]quilt[-_.]/)) out.push('Quilt');
  if (hit(/[-_]forge[-_.]/) && !hit(/[-_]neoforge[-_.]/)) out.push('Forge');
  return [...new Set(out)];
}

/* ── 模组基名：剥掉 [显示名]、加载器标记、版本号，用来查重复 ──
   只用于"同一个模组装了多份"的判断，**不用于**推 MC 版本。 */
function baseName(fname) {
  return String(fname)
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/[-_+](?:fabric|forge|neoforge|quilt)[-_.]?/gi, '-')
    .replace(/[-_+]mc(?:raft)?[-_.]?\d[\d.]*/gi, '-')
    .replace(/[-_+]\d[\d.+]*(?:\.jar|\.disabled)?$/i, '')
    .replace(/[-_.]+$/, '')
    .toLowerCase();
}

/* 同族名归一：jei ↔ jei-物品管理器、YungsApi ↔ YungsApi（大小写/符号差异） */
function familyOf(base) {
  return base.replace(/[-_.]+/g, '');
}

/**
 * 体检一个实例的 mods 目录
 * @param {string} instDir 实例根目录（含 mods/ 子目录）
 * @param {{deep?:boolean, maxJars?:number}} opt deep=false 时不读 jar 内部（快）
 */
function auditInstance(instDir, opt) {
  const o = opt || {};
  const deep = o.deep !== false;
  const maxJars = o.maxJars || 600;

  const modsDir = path.join(instDir, 'mods');
  let files = [];
  try { files = fs.readdirSync(modsDir); } catch (e) { /* 没有 mods 目录 */ }
  const jars = files.filter(x => /\.jar(\.disabled)?$/i.test(x)).sort();

  const { loader: instLoader, from: loaderFrom } = instanceLoader(instDir);

  const items = [];
  const skipped = jars.length > maxJars ? jars.length - maxJars : 0;
  for (const j of jars.slice(0, maxJars)) {
    const full = path.join(modsDir, j);
    const byName = fromName(j);
    let meta = { loaders: [], read: 'fail' };
    if (deep) { try { meta = detectLoaders(full); } catch (e) { /* 读不了就降级 */ } }

    let loaders, confidence;
    if (meta.read === 'ok' && meta.loaders.length) {
      loaders = meta.loaders; confidence = '准';        // 读到了内部声明
    } else if (meta.read === 'ok' && !meta.loaders.length) {
      loaders = byName; confidence = byName.length ? '疑似' : '无';
      /* 读得到条目但没找到任何声明文件 —— 这本身就可疑：
         标准 Forge/NeoForge/Fabric 模组都有声明文件。 */
      if (!byName.length) confidence = '无法判定';
    } else {
      loaders = byName; confidence = byName.length ? '疑似' : '无法判定';
    }
    items.push({ file: j, path: full, loaders, confidence });
  }

  /* ── 混装判定 ──
     真正的混装 = 这个 jar **不能**在本实例的加载器上工作。
     内部声明里**包含**兼容本实例的加载器的，是双/多兼容包，不算问题。
       （第一版把 Forge+Fabric 这种双兼容包也报成混装，31 条里大半是假的。
         用户当时就质疑过 the_boys_Fabric_Forge —— 他是对的。）

     ⚠️ 兼容性是**有方向**的，不能简单当"同族即可"：
       · NeoForge 是 Forge 的分支 → Forge 模组装在 NeoForge 上一般能跑
       · 反过来不行：NeoForge 专用模组（只有 neoforge.mods.toml）
         装在 Forge 上，NeoForge 专属 API 不存在，多半起不来
         第一版用 sameFamily() 把这类全放过了，comforts-neoforge 那条就漏了。
       · Quilt 能跑 Fabric 模组，反之同理。
     认不出实例加载器时不判，宁可不说也不乱说。 */
  function canRunOn(declared, inst) {
    const has = L => declared.indexOf(L) !== -1;
    switch (inst) {
      case 'Forge':    return has('Forge');
      case 'NeoForge': return has('NeoForge') || has('Forge');
      case 'Fabric':   return has('Fabric');
      case 'Quilt':    return has('Quilt') || has('Fabric');
      default:         return true;
    }
  }
  const mixed = [], suspect = [];
  if (instLoader) {
    for (const it of items) {
      if (!it.loaders.length) continue;
      if (canRunOn(it.loaders, instLoader)) continue;      // 兼容本实例 → 多兼容包，跳过
      if (it.confidence === '准') mixed.push({ ...it, reason: '内部声明为 ' + it.loaders.join('+') + '，不含本实例的 ' + instLoader });
      else suspect.push({ ...it, reason: '文件名像 ' + it.loaders.join('+') + '，且 jar 内没读到本加载器的声明文件' });
    }
  }

  /* ── 重复模组 ──
     同一模组多份是实打实的问题（Forge 会因为重复 mod id 直接拒绝启动），
     所以这里**不**看置信度，只要基名归一后撞上就算。 */
  const groups = new Map();
  for (const it of items) {
    const b = baseName(it.file);
    const fam = familyOf(b);
    if (fam.length < 4) continue;                      // 太短的基名不可靠
    if (!groups.has(fam)) groups.set(fam, []);
    groups.get(fam).push(it.file);
  }
  const dupes = [...groups.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => ({ key: k, files: v }));

  return {
    instance: path.basename(instDir),
    instanceLoader: instLoader,
    loaderFrom,
    jarCount: jars.length,
    scanned: items.length,
    skipped,
    mixed, suspect, dupes,
    hasIssue: mixed.length > 0 || suspect.length > 0 || dupes.length > 0,
  };
}

/* 交叉核对：文件名判断 vs jar 内部元数据。
   两者对不上不是"错"，是要暴露出来让人看的信号。 */
function crossCheck(instDir, opt) {
  const o = opt || {};
  const deep = o.deep !== false;
  const maxJars = o.maxJars || 600;
  const modsDir = path.join(instDir, 'mods');
  let files = [];
  try { files = fs.readdirSync(modsDir); } catch (e) { return null; }
  const jars = files.filter(x => /\.jar$/i.test(x)).sort().slice(0, maxJars);

  let n = 0, agree = 0, noMeta = 0, mismatch = [];
  for (const j of jars) {
    const byName = fromName(j);
    if (!byName.length) continue;                      // 文件名没线索，不参与比对
    n++;
    if (!deep) continue;
    const d = detectLoaders(path.join(modsDir, j));
    if (d.read !== 'ok') { noMeta++; continue; }
    if (!d.loaders.length) {
      noMeta++;
      mismatch.push({ file: j, byName, meta: [], note: 'jar 内没有任何加载器声明文件' });
      continue;
    }
    const a = [...new Set(byName)].sort().join(',');
    const b = [...new Set(d.loaders)].sort().join(',');
    if (a === b || d.loaders.length > 1) agree++;     // 多兼容包不算矛盾
    else mismatch.push({ file: j, byName, meta: d.loaders, note: '文件名与内部声明不一致' });
  }
  return { total: n, agree, noMeta, mismatch };
}

module.exports = { auditInstance, crossCheck, fromName, baseName, familyOf, instanceLoader };
