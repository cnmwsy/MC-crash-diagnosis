'use strict';
/* debug-timeline.js —— debug.log 崩溃时间线提取（降级链第三级）
 *
 * 定位：本模块是【纯逻辑层】，只处理「已经被主进程读进内存的字符串」，
 * 自己绝不碰 fs / fs.promises。文件怎么读、读多少，由 main.js 决定。
 *
 * 为什么 debug.log 需要单独一套逻辑（不能照搬 latest.log 的尾部 512KB 方案）：
 *   1) 体积差 1~2 个数量级（可达 GB），整读必 OOM，所以本模块自带 maxInputBytes 保护；
 *   2) 它是长时间运行的混合记录，堆满启动期 warning 和无关 INFO；
 *   3) 「grep 到一个 Error 就断言它是原因」是典型的误诊——玩家今天修好了又崩一次，
 *      你昨天那条栈顶不一定还是元凶。所以本模块只认【最后一次】致命异常。
 *
 * 纯函数保证：不使用 Date.now() / Math.random() / 任何外部状态，
 * 同一输入永远得到同一输出（本项目明令禁止诊断结果有随机性）。
 */

const DEFAULTS = {
  maxInputBytes: 8 * 1024 * 1024, // 默认 8MB：够装下最近一次崩溃现场，又不至于卡住 UI
  context: 7,                     // fatalLine 前后各取几行
  maxLineLen: 1000,               // 单行截断长度，防止 10MB 一行把渲染层撑爆
  maxContextLines: 60,            // context 总条数上限
  maxCausedBy: 40,                // Caused by 链最多收集多少条
  pick: 'last'                    // 'last' = 取最后一次崩溃（默认）；'priority' = 严格先比信号强度再比行号
};

/* 快速筛：绝大多数正常行（含绝大多数启动期 INFO）连这条都过不了，
 * 先用它把 8MB 压到候选行，能省掉大量正则开销。 */
const QUICK = /fatal|exception|error|caused\s+by|thread|--\s*head\s*--|--\s*stacktrace\s*--/i;

/* 致命信号签名表。level 越高越"硬"：
 *   3 = 几乎无歧义；2 = 崩溃报告骨架；1 = 需要 ERROR/FATAL 级别或落在 Head 区段才算数。
 * 顺序固定 → suspects 输出顺序确定（确定性要求）。 */
const SIGNATURES = [
  { name: 'fatal-level',        level: 3, re: /\/FATAL\]/i },
  { name: 'exception-in-thread', level: 3, re: /Exception in thread\s+"/ },
  { name: 'thread-died',         level: 3, re: /Thread\s+["'][^"']*["']\s+died/i },
  { name: 'unspecified-error',   level: 3, re: /UnspecifiedError|LaunchWrapper|Error\s+loading\s+.*\b(Exit|exit)\s+code/i },
  { name: 'caused-by',           level: 2, re: /Caused by:/ },
  { name: 'crash-head',          level: 2, re: /^\s*--\s*Head\s*--/ },
  { name: 'crash-stacktrace',    level: 2, re: /^\s*--\s*Stacktrace\s*--/ },
  /* 异常/错误名要认全限定名。
     ⚠️ 真实样本（沉浸战斗4.2-fix8/debug.log 第 34467 行）：
       ...: org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException Critical...
     只写 `[A-Za-z_$][\w$]*` 匹配不到 —— `$` 和 `\w` 都不含 `.`，
     于是真崩溃被漏判，而后面展开的堆栈行（裸异常名）反倒能匹配上，
     导致根因丢失。所以分段必须允许点号。 */
  { name: 'java-exception',      level: 1, re: /(?:^|[\s(:])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:Exception|Throwable))(?=[:\s]|$)/ },
  { name: 'java-error',          level: 1, re: /(?:^|[\s(:])(?:[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:Error|Exception))(?=[:\s]|$)/ }
];

/* Java 栈帧 `at com.foo.Bar.baz(Bar.java:42)` —— 出现在 -- Stacktrace -- 之后，
 * 一律不算致命锚点，否则"取最后一个"会取到栈帧而不是异常本身。
 *
 * ⚠️ 不能直接对整行 test：MC 日志行首是 `[10:00:01] [main/FATAL]: at New.java:2`，
 * 时间戳和级别标签在栈帧前面，`^\s*at` 永远匹配不上 —— 那样栈帧会被当成致命行，
 * "取最后一次崩溃"就取到了 at xxx.java:1 而不是真正的异常名。
 * 所以必须先剥掉行首（时间戳 + 线程/级别标签），再判栈帧。
 *
 * ⚠️ 时间戳不能写死 `[2026-09-30 12:00:00]`：中文环境下 MC 把日期写成
 * 「287月2026」并按 GBK 存，行首是 `[287月2026 23:07:01.371]`。
 * 所以这里只认"以 HH:MM:SS 结尾的方括号块"，不管前面是哪种日期格式。 */
const LOG_PREFIX = /^\s*(?:\[[^\]]*?\d{2}:\d{2}:\d{2}(?:\.\d+)?\])?\s*(?:\[[^\]]*\])?\s*(?:\[[^\]]*\])?\s*:\s*/;
/* 栈帧要认两种形态，缺一不可：
 *   ① 带源码位置：at com.foo.Bar.baz(Bar.java:42)      —— 报告里的标准形态
 *   ② 裸方法名  ：at net.minecraft.client.Main.main   —— MC 日志里很常见，没有括号
 * 只写 ① 的话，② 会被当成致命行，"取最后一次崩溃"就取到了栈帧而不是异常名。 */
const STACK_FRAME = /^(?:at\s+[\w$.<>]+(?:\s*\([^)]*\))?|Caused by:|\.\.\.\s*\d+\s*more)/;
/** 剥掉 MC 日志行首，返回"消息正文"；非日志行原样返回。 */
function body(line) {
  const m = LOG_PREFIX.exec(line);
  return m && m[0].length ? line.slice(m[0].length) : line;
}
/* MC 日志行首的级别标签：[Render thread/INFO]、[Server thread/ERROR] */
const LEVEL_TAG = /\[[^\]\/]*\/(FATAL|ERROR|WARN|INFO|DEBUG|TRACE)\]/i;
/* MC 日志行首。三种都要认：
 *   [12:34:56] [main/INFO] ...                       纯时间
 *   [2026-09-30 12:34:56.123] [Render thread/INFO]   ISO 日期
 *   [287月2026 23:07:01.371] [main/INFO]             中文日期（GBK 文件里才有）
 * 写成 `\d{4}-\d{2}-\d{2}` 那种固定格式的话，第三种会整个漏掉 ——
 * 而那正是玩家中文环境下最常见的格式。 */
const LOG_LINE_HEAD = /^\s*\[[^\]]*?\d{2}:\d{2}:\d{2}(?:\.\d+)?\]/;
const TS = /\[([^\]]*?\d{2}:\d{2}:\d{2}(?:\.\d+)?)\]/;

function emptyResult() {
  return {
    found: false, fatalLine: null, fatalLineNo: 0, timestamp: null,
    causedBy: [], context: [], suspects: [], truncated: false
  };
}

/* 单行裁剪：debug.log 里存在极端超长行（压缩栈 / 巨量 mod 列表），
 * 不裁剪会把 UI 和 IPC 序列化一起拖死。 */
function clip(s, max) {
  return s.length > max ? s.slice(0, max) + '…[单行过长已裁剪]' : s;
}

/* 输入保护：非字符串 / 空 / 超长一律有兜底，任何情况下都不抛异常。 */
function coerceInput(text, maxBytes) {
  if (text === null || text === undefined) return { text: '', truncated: false };
  let s;
  if (typeof text === 'string') {
    s = text;
  } else if (Buffer.isBuffer(text)) {   // 顺手兼容 Buffer（main.js 可能直接丢 fs 读出来的 buffer）
    s = text.toString('utf8');
  } else if (typeof text === 'object') {
    try { s = String(text); } catch { s = ''; }
  } else {
    try { s = String(text); } catch { s = ''; }
  }
  if (s.length === 0) return { text: '', truncated: false };

  // 字节数用 Buffer.byteLength 才是真相（中文/emoji 一个字符 >1 字节）
  let bytes = Buffer.byteLength(s, 'utf8');
  if (!(bytes > maxBytes)) return { text: s, truncated: false };

  /* 关键：截断时保留【尾部】而不是头部。
   * debug.log 是追加写的，崩溃现场一定在文件末尾；保留头部只会把玩家几个月前的
   * 旧崩溃当成"最近一次崩溃"，比截断本身更危险。
   *
   * ⚠️⚠️ 这里是踩过的坑：原来写 `s.length * (maxBytes / bytes)`，看着像按比例
   * 换算字符位置，其实**方向反了**。bytes 是「总字节 / 字符数」= 平均每字符字节数，
   * 乘上 maxBytes/bytes 得到的是"总字符数 × 倍数"，直接爆掉：
   *   真实样本：8,332,373 字符 / 12,499,610 字节，maxBytes=8,388,608
   *   → cut = 8332373 × (8388608/12499610) = 2.3e13  → 整份日志被砍成空
   * 于是 extractTimeline 永远返回 found:false，真崩溃一条都抓不到。
   *
   * 正确做法：想保留 maxBytes 字节，先算**每字符平均字节数** bytes/s.length，
   * 再乘它得到该保留多少个**字符**。
   *   const keepChars = Math.floor(s.length * (maxBytes / bytes));   // 8,388,608/12,499,610 × 8,332,373 ≈ 5,592,437
   * 这个值必定落在 [0, s.length]，不会爆。 */
  const avgBytesPerChar = bytes / s.length;
  const keepChars = Math.max(0, Math.min(s.length, Math.floor(maxBytes / avgBytesPerChar)));
  let cut = s.length - keepChars;
  while (cut < s.length && (s.charCodeAt(cut) & 0xdc00) === 0xdc00) cut++; // 别切在代理对中间
  const nl = s.indexOf('\n', cut);
  const start = nl === -1 ? s.length : nl + 1;
  if (start >= s.length) return { text: '', truncated: true, droppedLines: countNewlines(s, 0, s.length) };
  return { text: s.slice(start), truncated: true, droppedLines: countNewlines(s, 0, start) };
}

function countNewlines(s, from, to) {
  let n = 0;
  for (let i = from; i < to; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}

/* 一行能成为"致命锚点"吗？返回 {level, sigs} 或 null。
 * 判定的核心取舍：次级信号（Exception/Error）必须配合 ERROR/FATAL 级别，
 * 否则 "[Server thread/INFO] Loading mod X: found java.lang.Error in metadata" 这种
 * 正常 INFO 会被误判成崩溃 —— 这是 debug.log 里最常见的假阳性来源。 */
function classify(line, inHeadBlock, prevFatal) {
  let best = null;
  const sigs = [];
  for (const s of SIGNATURES) {
    if (!s.re.test(line)) continue;
    sigs.push(s.name);
    let level = s.level;
    if (level < 3) {
      const m = LEVEL_TAG.exec(line);
      if (m) {
        const lv = m[1].toUpperCase();
        // INFO/DEBUG/TRACE 一律不认：那是启动期噪音，不是崩溃。
        //
        // ⚠️ WARN 是个特例，不能一棍子打死：
        // Forge 把"Mixin 注入失败"降级成 WARN 后继续跑，玩家几十秒后才崩。
        // 真实样本（沉浸战斗4.2-fix8/debug.log 第 34467 行）：
        //   [Server thread/WARN] [mixin/]: Mixin apply for mod epicfight failed ...
        //   org.spongepowered...InvalidInjectionException: Critical injection failure ...
        // 根因在 WARN 那行，下面 30 行只是它的堆栈展开。
        // 所以 WARN 只在**命中硬信号**时才认，其余情况（普通 WARN）仍然排除。
        if (lv === 'INFO' || lv === 'DEBUG' || lv === 'TRACE') continue;
      } else if (level < 2 && !inHeadBlock) {
        /* 无级别标签的裸异常行，通常只在崩溃报告 Head 区段内算数。
         *
         * ⚠️ 但有一种必须放行：**上一行是已确认的致命锚点时**。
         * 真实样本（沉浸战斗4.2-fix8/debug.log 第 34467 行起）：
         *   [Server thread/WARN] [mixin/]: Mixin apply for mod X failed ... -> A: org...InvalidInjectionException: ...
         *   org.spongepowered...InvalidInjectionException: Critical injection failure
         *   \tat org.spongepowered...InjectionInfo.validateTargets(...)
         * 根因写在 WARN 行的**正文里**（不是栈帧行），而它下面的异常行**没有级别标签**。
         * 之前这里一刀 continue，导致整段 Mixin 崩溃被判成噪音 —— 真机实测漏判。
         * 所以：致命锚点之后连续 40 行内的裸异常行，认作同一场崩溃的延续。 */
        if (!prevFatal) continue;
      }
    }
    if (!best || level > best.level) best = { level, name: s.name };
  }
  if (!best) return null;
  return { level: best.level, sigs };
}

/**
 * 从 debug.log 文本里提取崩溃时间线。
 * @param {string} text 已读入内存的 debug.log 内容（可以是 Buffer）
 * @param {object} [opts] { maxInputBytes, context, maxLineLen, maxContextLines, maxCausedBy, pick }
 * @returns {{found:boolean, fatalLine:string|null, fatalLineNo:number, timestamp:string|null,
 *            causedBy:Array<{line:string,lineNo:number}>, context:string[], suspects:string[], truncated:boolean}}
 */
function extractTimeline(text, opts) {
  const o = Object.assign({}, DEFAULTS, (opts && typeof opts === 'object') ? opts : {});
  const res = emptyResult();

  try {
    const maxBytes = Number.isFinite(o.maxInputBytes) && o.maxInputBytes > 0 ? o.maxInputBytes : DEFAULTS.maxInputBytes;
    const inp = coerceInput(text, maxBytes);
    res.truncated = inp.truncated === true;
    const base = inp.droppedLines || 0;   // 行号要还原到原文件坐标，否则主 Agent 拿去定位会错行
    if (!inp.text) return res;

    const lines = inp.text.split(/\r?\n/);
    const n = lines.length;

    // 一次前向扫描，记录每个致命锚点（行号 + 强度）。
    // 不用正则全局匹配直接拿 lastIndex：那会漏掉"强度不同"的取舍逻辑。
    const anchors = [];
    let headOpen = false;
    let prevFatal = false;      // 最近 40 行内是否已确认过致命锚点
    let lastFatalIdx = -9999;
    for (let i = 0; i < n; i++) {
      const raw = lines[i];
      if (raw.length === 0) continue;
      // 极端长行：先裁到可判定的长度再匹配，避免 10MB 单行拖垮正则
      const probe = raw.length > 4000 ? raw.slice(0, 4000) : raw;
      if (probe !== raw && !QUICK.test(probe)) {
        if (headOpen) headOpen = false;
        continue;
      }
      if (!QUICK.test(probe)) {
        if (/^\s*--\s*Head\s*--/.test(probe)) headOpen = true;
        else if (/^\s*--\s*Stacktrace\s*--/.test(probe)) headOpen = false;
        continue;
      }
      if (/^\s*--\s*Head\s*--/.test(probe)) headOpen = true;
      if (/^\s*--\s*Stacktrace\s*--/.test(probe)) { headOpen = false; continue; }
      if (STACK_FRAME.test(body(probe))) continue;   // 栈帧/续行不算锚点（要剥掉行首时间戳再判）

      const c = classify(probe, headOpen, prevFatal);
      if (c) { anchors.push({ i, level: c.level, sigs: c.sigs }); prevFatal = true; }
      else if (i - lastFatalIdx > 40) prevFatal = false;   // 隔太远就不是同一场崩溃了
      if (c) lastFatalIdx = i;
    }

    if (anchors.length === 0) return res;

    // 选锚点：
    //  'last'（默认）= 从尾部往回找，取最近一次崩溃。玩家视角"我刚崩的那次"才相关。
    //  'priority'     = 先按强度取最高级中的最后一次，给需要"铁证优先"的场景留口子。
    let chosen;
    if (o.pick === 'priority') {
      let top = anchors[0].level;
      for (const a of anchors) if (a.level > top) top = a.level;
      for (let k = anchors.length - 1; k >= 0; k--) if (anchors[k].level === top) { chosen = anchors[k]; break; }
    } else {
      chosen = anchors[anchors.length - 1];
    }
    if (!chosen) return res;

    const fIdx = chosen.i;
    res.found = true;
    res.fatalLine = clip(lines[fIdx], o.maxLineLen);
    res.fatalLineNo = fIdx + 1 + base;
    const ts = TS.exec(lines[fIdx]);
    res.timestamp = ts ? ts[1] : null;

    // suspects：锚点命中的签名 + 同一行里的其它签名，去重且顺序固定（确定性）
    const seen = new Set(chosen.sigs);
    for (const s of SIGNATURES) if (s.re.test(lines[fIdx].slice(0, 4000))) seen.add(s.name);
    res.suspects = SIGNATURES.filter(s => seen.has(s.name)).map(s => s.name);

    // Caused by 链：从 fatalLine 往后收集。
    // 停止条件：遇到新的 MC 日志行首（说明已经进入下一段正常日志），
    // 或连续 3 行既不是 Caused by 也不是 "..." 续行（说明这段已经读完）。
    /* Caused by 链：从 fatalLine 往后收集。
       栈帧行（`[时间] [线程/级别]: at xxx`）夹在异常行和 Caused by 之间，
       所以**不能**一遇到 MC 日志行首就 break —— 那样会在第一条栈帧处中断，
       导致后面的 Caused by 全部收不到。正确做法：栈帧行直接跳过不计数。 */
    let gap = 0;
    for (let i = fIdx + 1; i < n && res.causedBy.length < o.maxCausedBy; i++) {
      const line = lines[i];
      if (/Caused by:/.test(line)) { res.causedBy.push({ line: clip(line, o.maxLineLen), lineNo: i + 1 + base }); gap = 0; continue; }
      if (/^\s*\.\.\.\s*\d+\s*more/.test(line)) { gap = 0; continue; }
      // 栈帧行：属于这段堆栈，跳过且不计入 gap
      if (STACK_FRAME.test(body(line))) { gap = 0; continue; }
      // 真正的下一条 MC 日志：说明已经进入新的一段，链到此为止
      if (LOG_LINE_HEAD.test(line)) break;
      if (line.trim().length === 0) { gap++; if (gap >= 3) break; continue; }
      gap++;
      if (gap >= 3) break;
    }

    // 上下文：前后各 N 行，给主 Agent 判断"崩之前在干什么"
    const half = Math.max(0, Math.floor(o.context));
    const from = Math.max(0, fIdx - half);
    const to = Math.min(n - 1, fIdx + half);
    for (let i = from; i <= to; i++) {
      if (res.context.length >= o.maxContextLines) break;
      res.context.push((i === fIdx ? '▶ ' : '  ') + clip(lines[i], o.maxLineLen));
    }

    return res;
  } catch (e) {
    // 兜底：畸形输入（非法 UTF-代理对、超大对象等）绝不能把诊断流程炸掉，
    // 宁可返回 found:false 让主 Agent 降级到下一级输入链。
    return emptyResult();
  }
}

module.exports = { extractTimeline, DEFAULTS };
