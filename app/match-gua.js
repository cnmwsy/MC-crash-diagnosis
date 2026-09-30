/* ============================================================
   match-gua.js · 诊断匹配内核（Node 与渲染进程共用同一份实现）
   ------------------------------------------------------------
   为什么要单独抽出来、而且写成双模式：
     renderer 开了 contextIsolation，**不能 require**；只能当普通
     <script> 引入。而测试在 Node 里必须能 require。
     之前 renderer 里一份、测试里复刻一份 —— 那是必然漂移的：
     测试全绿不代表真机全绿。所以这里只允许存在一份实现。

   三个设计约束（都来自踩过的坑）：
     ① 确定性：同一输入永远同一输出。不含时间、不含随机、不吃全局状态。
     ② 行级排除：exclude 只作废**命中词所在的那一行**，不是整篇。
        整篇作废会漏诊 —— 真崩溃日志里往往同时有噪音行和真报错行。
     ③ 全量返回：返回所有命中（按强度排序），不只 top1。
        缺前置会同时点亮"缺前置"和"加载器异常"，只给一个会误导。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MatchGua = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function norm(s) { return String(s == null ? '' : s).toLowerCase(); }

  /* 预编译：把每卦的关键词/排除词转小写，避免每次诊断重复 toLowerCase */
  function compile(rules) {
    return (rules || []).map(g => ({
      g,
      kw: (g.kw || []).map(k => ({ raw: k, low: norm(k) })),
      ex: (g.exclude || []).map(k => ({ raw: k, low: norm(k) })),
    }));
  }

  /* 单行命中：先排排除词，再取关键词。
     返回 null 表示这一行对该卦是噪音（如 GlDebug 的 INFO 行）。 */
  function matchLine(c, line) {
    if (!line) return null;
    const low = norm(line);
    for (const e of c.ex) if (low.indexOf(e.low) !== -1) return null;   // 行级排除
    const m = [];
    for (const k of c.kw) if (low.indexOf(k.low) !== -1) m.push(k.raw);
    return m.length ? m : null;
  }

  /* 跨行累积：同一卦在多行命中要去重合并 */
  function diagnose(text, rules) {
    if (!text) return null;
    const lines = String(text).split(/\r?\n/);
    if (String(text).length < 8) return null;

    const hits = [];
    for (const c of compile(rules)) {
      const uniq = new Map();
      for (const line of lines) {
        const m = matchLine(c, line);
        if (m) m.forEach(k => uniq.set(k, true));
      }
      if (uniq.size) hits.push({ g: c.g, m: [...uniq.keys()] });
    }
    if (!hits.length) return null;

    // 命中词多的排前面；同分按卦名排 —— 保证排序稳定可复现
    hits.sort((a, b) => (b.m.length - a.m.length) || (a.g.name < b.g.name ? -1 : a.g.name > b.g.name ? 1 : 0));
    return hits;
  }

  return { diagnose, matchLine, compile };
});
