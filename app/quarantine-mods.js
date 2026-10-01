/* ============================================================
   quarantine-mods.js · 把有问题的模组移出 mods，放进一个文件夹
   ------------------------------------------------------------
   为什么是独立模块：这个功能会**真的移动用户的模组文件**，
   必须能单测。写在 main.js 里就只能靠点界面验 —— 而界面恰恰是最难验的。
   纯 fs 操作，不碰 electron，方便测试用临时目录跑。

   ⚠️ 隔离夹**放在实例根目录，不放 mods 里面**：
      Forge 不递归扫描 mods 的子目录，嵌套目录"会被忽略或导致部分加载失败"
      （techyorker.com 关于 Forge JavaFML 的说明）。我们自己的卦库里
      「解囊」卦讲的也是这件事：mods 里出现文件夹，加载器可能当成非法模组。
      诊断工具最不该做的就是把用户的游戏搞起不来。
      代价只是玩家往上退一格看文件夹，收益是不冒这个风险。

   ⚠️ 三条硬规矩：
      1. 移动而不是复制 —— 复制的话 mods 里还留着，等于没处理
      2. 同名一律不覆盖、原位置一律不丢，拿不准就跳过并如实报告
      3. 隔离夹里写一份说明，玩家打开文件夹就知道这些是什么、为什么被挪走
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const QUARANTINE_DIR = '方块智算-待处理';
const README_NAME = '这些是什么.txt';

function quarantineDirOf(modsDir) {
  return path.join(path.dirname(modsDir), QUARANTINE_DIR);
}

/**
 * 把 files 里的 jar 从 modsDir 移到隔离夹
 * @returns {{ok:boolean, dir?:string, moved:string[], skipped:string[], failed:string[], error?:string}}
 */
function quarantine(modsDir, files, opt) {
  const o = opt || {};
  const moved = [], skipped = [], failed = [];

  /* ⚠️ 先确认 mods 目录真的存在。
     早先直接 mkdirSync(隔离夹, {recursive:true})，结果 mods 目录不存在时
     反而把一整条假实例路径建了出来 —— 然后"成功"了 0 个文件。
     这种"没干活还说成功"比报错更坏。 */
  if (!modsDir || !fs.existsSync(modsDir)) {
    return { ok: false, error: 'mods 目录不存在：' + (modsDir || '(没给路径)'), moved, skipped, failed };
  }
  if (!Array.isArray(files)) return { ok: false, error: '文件列表不对', moved, skipped, failed };

  const target = o.targetDir || quarantineDirOf(modsDir);
  try { fs.mkdirSync(target, { recursive: true }); }
  catch (e) { return { ok: false, error: '建不了隔离夹：' + ((e && e.message) || e), moved, skipped, failed }; }

  for (const f of files) {
    const src = path.join(modsDir, f);
    const dst = path.join(target, f);
    try {
      if (!fs.existsSync(src)) { skipped.push(f + '（已经不在 mods 里了）'); continue; }
      if (fs.existsSync(dst)) { skipped.push(f + '（隔离夹里已经有同名文件，没动）'); continue; }
      fs.renameSync(src, dst);
      moved.push(f);
    } catch (e) { failed.push(f + '：' + ((e && e.message) || e)); }
  }

  try {
    const lines = [];
    lines.push('方块智算 · 实例体检隔离出来的文件');
    lines.push('实例：' + (o.instance || ''));
    lines.push('移出时间：' + new Date().toLocaleString('zh-CN'));
    lines.push('原 mods 目录：' + modsDir);
    lines.push('');
    lines.push('== 为什么被挪出来 ==');
    (o.reasons || []).forEach(r => lines.push('  · ' + r));
    if (!(o.reasons || []).length) lines.push('  （没写原因）');
    lines.push('');
    lines.push('== 移出来的文件 ==');
    if (moved.length) moved.forEach(f => lines.push('  ' + f));
    else lines.push('  （一个都没移成）');
    if (skipped.length) { lines.push(''); lines.push('== 没动的 =='); skipped.forEach(f => lines.push('  ' + f)); }
    if (failed.length) { lines.push(''); lines.push('== 失败的 =='); failed.forEach(f => lines.push('  ' + f)); }
    lines.push('');
    lines.push('确认不要了，把**这个文件夹**整个删掉即可。');
    lines.push('后悔了就把里面的 jar 拖回 mods 文件夹，或者回到方块智算点「全部还原」。');
    fs.writeFileSync(path.join(target, README_NAME), lines.join('\r\n'), 'utf8');
  } catch (e) {
    /* 说明文件写不出来不影响隔离本身，如实带一句警告就行 */
    failed.push('（说明文件写不出来：' + ((e && e.message) || e) + '）');
  }

  return { ok: true, dir: target, moved, skipped, failed };
}

/**
 * 把隔离夹里的 jar 搬回 mods
 * @param {string} dir 隔离夹
 * @param {string} modsDir
 * @param {string[]} only 只还原这几个（省略 = 全还原）。
 *        "万一隔离错了"最常见的情况是**错了一两个**，全还原等于把对的也弄没了，
 *        所以这里支持挑着还原。
 * @returns {{ok:boolean, back:string[], fail:string[], cleaned?:boolean, left?:number, error?:string}}
 */
function restore(dir, modsDir, only) {
  const back = [], fail = [];
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '隔离夹已经不在了', back, fail };
  if (!modsDir || !fs.existsSync(modsDir)) {
    return { ok: false, error: 'mods 目录不存在，没法往回搬：' + (modsDir || '(没给路径)'), back, fail };
  }
  const want = Array.isArray(only) && only.length ? new Set(only) : null;
  try {
    fs.readdirSync(dir).filter(x => /\.jar(\.disabled)?$/i.test(x)).forEach(f => {
      if (want && !want.has(f)) return;                        // 挑着还原
      const src = path.join(dir, f), dst = path.join(modsDir, f);
      try {
        if (fs.existsSync(dst)) { fail.push(f + '（mods 里已经有同名文件，没覆盖）'); return; }
        fs.renameSync(src, dst);
        back.push(f);
      } catch (e) { fail.push(f + '：' + ((e && e.message) || e)); }
    });

    /* 全搬回去了就把空夹清掉，免得留个空壳让人以为还有问题。
       还剩东西（挑着还原 / 同名占用）就保持原样，一个都不能少。 */
    let rest = [];
    try { rest = fs.readdirSync(dir).filter(x => /\.jar(\.disabled)?$/i.test(x)); } catch (e) {}
    let cleaned = false;
    if (!rest.length) {
      try {
        fs.readdirSync(dir).forEach(x => fs.unlinkSync(path.join(dir, x)));
        fs.rmdirSync(dir);
        cleaned = true;
      } catch (e) { /* 清场失败不能当成还原失败 */ }
    }
    return { ok: true, back, fail, cleaned, left: rest.length };
  } catch (e) { return { ok: false, error: String((e && e.message) || e), back, fail }; }
}

/** 隔离夹当前还剩什么（面板重开时用） */
function inspect(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  let files = [];
  try { files = fs.readdirSync(dir).filter(x => /\.jar(\.disabled)?$/i.test(x)); } catch (e) { return null; }
  return { dir, count: files.length, files };
}

/**
 * 扫一遍游戏根目录，把**所有**还留着的隔离夹找出来。
 * ⚠️ 为什么必须有这个：还原按钮原来挂在渲染进程的内存变量上，
 *    关掉 App、或者去分析别的报告，按钮就没了 —— 而文件还在盘上。
 *    隔离是持久的，还原入口也必须是持久的，不能靠"这次会话还记得"。
 * @param {string} root 含 versions/ 的那一层
 */
function findQuarantines(root) {
  const out = [];
  let versDir = null;
  let versions = [];
  try { versions = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return out; }
  for (const d of versions) {
    if (!d.isDirectory()) continue;
    if (d.name !== 'versions') continue;
    versDir = path.join(root, d.name);
  }
  if (!versDir) return out;
  let insts = [];
  try { insts = fs.readdirSync(versDir, { withFileTypes: true }); } catch (e) { return out; }
  for (const inst of insts) {
    if (!inst.isDirectory()) continue;
    const qdir = path.join(versDir, inst.name, QUARANTINE_DIR);
    const info = inspect(qdir);
    if (!info || !info.count) continue;             // 空的/不存在的都不算
    /* 把当初写的原因读出来，一并带回给界面 */
    let reasons = [], movedAt = null;
    try {
      const txt = fs.readFileSync(path.join(qdir, README_NAME), 'utf8');
      movedAt = (txt.match(/移出时间：(.+)/) || [])[1] || null;
      reasons = (txt.match(/^  · .+$/gm) || []).map(s => s.replace(/^  · /, ''));
    } catch (e) { /* 说明文件没了就只是没有原因而已 */ }
    out.push({ instance: inst.name, dir: qdir, modsDir: path.join(versDir, inst.name, 'mods'), ...info, reasons, movedAt });
  }
  return out;
}

module.exports = {
  quarantine, restore, inspect, findQuarantines,
  quarantineDirOf, QUARANTINE_DIR, README_NAME,
};
