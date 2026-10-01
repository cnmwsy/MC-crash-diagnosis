/* ============================================================
   mkjar.js · 测试专用的最小 jar 生成器（仅测试用，别进 build.files）
   ------------------------------------------------------------
   为什么需要：instance-audit 的测试原来直接读玩家真实 mods 目录里
   那些 jar，结果玩家一隔离，测试就开始报"样本不存在" ——
   假红，而且和产品对不对没关系。测试不能依赖会变的世界。

   所以这里现造 jar：只往里塞必须的声明文件（mods.toml / neoforge.mods.toml /
   fabric.mod.json / quilt.mod.json），加一个占位内容文件。
   格式是最朴素的 ZIP（STORED，不压缩）—— 够 zip-entries.js 读出中央目录就行。

   用法： mkjar(file, { forge:true, neoforge:false, fabric:false, quilt:false })
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/* entries: [[路径, 内容字符串], ...] */
function buildZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const crc = crc32(data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);          // version needed
    lh.writeUInt16LE(0x0800, 6);      // UTF-8 文件名
    lh.writeUInt16LE(0, 8);           // STORED
    lh.writeUInt16LE(0, 10);          // time
    lh.writeUInt16LE(0x21, 12);       // date（随便一个合法值）
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

/**
 * 造一个 jar
 * @param {string} file 目标路径
 * @param {{forge?:boolean, neoforge?:boolean, fabric?:boolean, quilt?:boolean, extra?:Object}} opt
 */
function mkjar(file, opt) {
  const o = opt || {};
  const entries = [];
  if (o.forge) entries.push(['META-INF/mods.toml', 'modId="x"\n[[dependencies.x]]\nmodId="minecraft"\n']);
  if (o.neoforge) entries.push(['META-INF/neoforge.mods.toml', 'modId="x"\n']);
  if (o.fabric) entries.push(['fabric.mod.json', '{"schemaVersion":1,"id":"x"}']);
  if (o.quilt) entries.push(['quilt.mod.json', '{"schema_version":1,"quilt_loader":{}}']);
  Object.keys(o.extra || {}).forEach(k => entries.push([k, o.extra[k]]));
  if (!entries.length) entries.push(['readme.txt', 'nothing here']);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buildZip(entries));
  return file;
}

module.exports = { mkjar, buildZip, crc32 };
