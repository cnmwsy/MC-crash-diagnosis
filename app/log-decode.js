/* ============================================================
   log-decode.js · 日志编码兜底解码
   ------------------------------------------------------------
   为什么需要它：
   实测玩家机器上 22 份 MC 日志，**11 份不是 UTF-8**，是 GBK。
   典型行首（GBK 正确解码）：
       [287月2026 23:07:01.371] [main/INFO] [...]
   （Minecraft 在中文环境下把日期写成「8月287日」这种中文格式，
     文件整体按 GBK 存；用 utf8 硬解会得到 [287��2026 ...]，
     于是**所有时间戳正则全部失配**，崩溃点定位直接失效。）
   ============================================================ */

/* 只在 utf8 解码明显出错时才回退，避免误伤真 UTF-8 文件 */
function looksBroken(s) {
  if (typeof s !== 'string' || !s) return false;
  // U+FFFD 替换字符：utf8 解读 GBK 必然产生
  if (s.indexOf('�') >= 0) return true;
  // 控制字符（GBK 误解后残留的不可见字节）
  let ctrl = 0;
  const lim = Math.min(s.length, 4096);
  for (let i = 0; i < lim; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) ctrl++;
  }
  return ctrl > lim * 0.001;
}

/** 用 GBK 重解。Node 内置 TextDecoder 支持 gbk（需 full-icu，多数发行版自带） */
function decodeGbk(buf) {
  try {
    return new (require('util').TextDecoder)('gbk').decode(buf);
  } catch (e) {
    return null;   // 没装 ICU 就老实返回 null，不硬转（latin1 会把中文变成一堆 ï¿½）
  }
}

/**
 * 解码 MC 日志：先 utf8，明显坏掉再回退 GBK。
 * @param {Buffer|string} input
 * @returns {{text:string, encoding:'utf8'|'gbk'|'unknown'}}
 */
function decodeLog(input) {
  if (typeof input === 'string') {
    return { text: input, encoding: looksBroken(input) ? 'gbk' : 'utf8' };
  }
  if (!Buffer.isBuffer(input)) return { text: '', encoding: 'unknown' };

  const utf8 = input.toString('utf8');
  if (!looksBroken(utf8)) return { text: utf8, encoding: 'utf8' };

  const gbk = decodeGbk(input);
  if (gbk && !looksBroken(gbk)) return { text: gbk, encoding: 'gbk' };

  // 两条路都坏：utf8 至少不会把字节吃掉，且能保留 ASCII 结构
  return { text: utf8, encoding: 'unknown' };
}

/**
 * 判断一段文本里有没有 MC 日志行首。
 * GBK 日志的日期是中文（「287月2026」），utf8 版的 LOG_PREFIX 匹配不上，
 * 所以这里放宽：只要行首是 `[数字...] [线程/级别]` 结构就算。
 */
const LINE_HEAD_ANY = /^\s*\[?\d{0,4}[^\]]{0,12}?\d{2}:\d{2}:\d{2}(?:\.\d+)?\]?\s*\[/;

module.exports = { decodeLog, looksBroken, LINE_HEAD_ANY };
