/* ============================================================
   zip-entries.js · 只读 zip/jar 里的文件清单（不解压、不读内容）
   ------------------------------------------------------------
   为什么需要：光看 jar 文件名分不出「Fabric 模组」和「Forge/Fabric
   双兼容包」—— 用户那个 the_boys_Fabric_Forge-1.0.1.jar 就是后者。
   唯一的可靠依据是 jar 内部：
       META-INF/mods.toml      → Forge / NeoForge
       fabric.mod.json         → Fabric
       quilt.mod.json          → Quilt
   两者都有 = 双兼容包，不算混装。

   为什么自己写：只用到 Node 内置的 Buffer，零依赖。
   也只解析「中央目录」里的文件名，不解压任何内容 ——
   几百个 jar 扫一遍是毫秒级的事，不需要为了列个文件名去解压。

   ZIP 结构（只用到这三块）：
     EOCD  0x06054b50  文件末尾，指向中央目录位置
     中央目录项 0x02014b50   每个项末尾有文件名
   ============================================================ */
'use strict';
const fs = require('fs');

const SIG_EOCD = 0x06054b50;
const SIG_CD = 0x02014b50;

const CD_FIXED = 46;          // 中央目录项固定头长度
const EOCD_FIXED = 22;

/**
 * 列出 zip 内的全部条目名（正斜杠分隔，不含解压数据）
 * @returns {string[]}
 */
function listEntries(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size < EOCD_FIXED) return [];

    /* 1) 从文件尾往前找 EOCD。
          尾部可能有注释（最长 65535 字节），所以要多往前扫一段。 */
    const tailLen = Math.min(size, EOCD_FIXED + 0xffff);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - EOCD_FIXED; i >= 0; i--) {
      if (tail.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
    }
    if (eocd < 0) return [];                       // 不是 zip（老 jar / 已损坏）

    /* 2) 中央目录可能带 ZIP64 扩展，先按 32 位读，超界再当读不了处理 */
    const cdCount = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    if (cdOff + cdSize > size) return [];          // 偏移对不上，多半是 ZIP64
    if (!cdCount || !cdSize) return [];

    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOff);

    /* 3) 逐项扫文件名 */
    const out = [];
    let p = 0;
    for (let n = 0; n < cdCount && p + CD_FIXED <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== SIG_CD) break;    // 中途签名不对就停，不硬解析
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const cmtLen = cd.readUInt16LE(p + 32);
      const start = p + CD_FIXED;
      if (start + nameLen > cd.length) break;
      out.push(cd.slice(start, start + nameLen).toString('utf8'));
      p = start + nameLen + extraLen + cmtLen;
    }
    return out;
  } catch (e) {
    return [];        // 读不了就当"没读到"，由调用方降级到文件名判断
  } finally {
    try { if (fd !== undefined) fs.closeSync(fd); } catch (e) {}
  }
}

/* 加载器声明文件。
   ⚠️ NeoForge **不是**用 META-INF/mods.toml，而是 META-INF/neoforge.mods.toml。
   第一版只认 mods.toml，结果 2240 个 jar 里 180 个对不上，
   其中 comfy/sodium/Jade/iris 等一票 NeoForge 模组全被当成"没有元数据"——
   那当然不可能，NeoForge 模组当然有声明文件，是我没认出来。
   （另外 iris-neoforge 同时带 fabric.mod.json，是双兼容包。） */
const FORGE_META = 'meta-inf/mods.toml';
const NEOFORGE_META = 'meta-inf/neoforge.mods.toml';
const FABRIC_META = 'fabric.mod.json';
const QUILT_META = 'quilt.mod.json';

/** 判断一个 jar 属于哪些加载器（读内部元数据，不是猜文件名） */
function detectLoaders(file) {
  const entries = listEntries(file);
  if (!entries.length) return { loaders: [], read: 'fail' };
  const set = new Set(entries.map(e => e.toLowerCase().replace(/^\/+/, '')));
  const loaders = [];
  if (set.has(FORGE_META)) loaders.push('Forge');
  if (set.has(NEOFORGE_META)) loaders.push('NeoForge');
  if (set.has(FABRIC_META)) loaders.push('Fabric');
  if (set.has(QUILT_META)) loaders.push('Quilt');
  return { loaders, read: 'ok', entries: entries.length };
}

module.exports = { listEntries, detectLoaders };
