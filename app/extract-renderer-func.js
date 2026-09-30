/* ============================================================
   extract-renderer-func.js · 从 renderer.js 里抽出函数给 Node 测试用
   ------------------------------------------------------------
   为什么要单独做一个模块：renderer.js 是给 <script> 加载的，
   Node 里 require 不了（contextIsolation）。测试要测**产品真正在跑的那份
   代码**，就只能把函数源码切出来 new Function 出来执行。

   之前 test-extreme.js 自带一个括号配对器，它有三个漏：
     ① 不跳注释  —— 注释里写 /* jar 文件名里 [方括号] ... *\/ 就会把
        配对算歪，函数被切短，测试报"语法错误"而不是"断言失败"，
        报错信息完全指不到真凶
     ② 不跳正则字面量 —— 正则里的 [ ] ( ) 会被当成配对符号
     ③ 正则/除号和注释的边界判断不严谨
   这个版本按 注释 / 字符串 / 模板串 / 正则 四态扫描。

   导出：sliceFunc(src, name)  带定位错误信息
        extractMatch(src, re)   抽 const X = /.../;  这种声明
   ============================================================ */
'use strict';

/* 能不能把 / 当成正则开头？取决于上一个有效 token。
   简化判定：前一个非空白字符是 标识符/数字/)/]/} 之类"能结束表达式"的东西时，
   这个 / 是除号，否则是正则开头。 */
const REGEX_CAN_FOLLOW = /[\w$)\]}"'`]/;

function scan(src, start) {
  /* 返回函数体结束位置（不含）。start 指向函数的 '{' */
  let d = 0, i = start;
  let prev = '';                 // 上一个非空白非注释字符
  while (i < src.length) {
    const c = src[i];

    /* 行注释 */
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    /* 块注释 */
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    /* 字符串 / 模板串 */
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === q) { i++; break; }
        i++;
      }
      prev = 'x';
      continue;
    }
    /* 正则字面量 */
    if (c === '/') {
      if (REGEX_CAN_FOLLOW.test(prev)) { prev = c; i++; continue; }   // 除号
      i++;
      let inClass = false;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) { i++; break; }
        else if (src[i] === '\n') break;    // 没闭合，当普通字符处理
        i++;
      }
      while (i < src.length && /[a-z]/.test(src[i])) i++;   // 修饰符
      prev = 'x';
      continue;
    }

    if (c === '{' || c === '(' || c === '[') d++;
    else if (c === '}' || c === ')' || c === ']') {
      d--;
      if (d === 0) return i + 1;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  throw new Error('括号未闭合 —— 从偏移 ' + start + ' 扫到文件尾都没归零');
}

function sliceFunc(src, name) {
  const a = src.indexOf('function ' + name);
  if (a < 0) throw new Error('renderer.js 里找不到函数 ' + name);
  const b = src.indexOf('{', a);
  const end = scan(src, b);
  const body = src.slice(a, end);
  /* 切短了要立刻报出来，别让测试挂在一个看不懂的语法错误上 */
  if (end - a < 60 || !body.trimEnd().endsWith('}'))
    throw new Error('切 ' + name + ' 时切短了（长度 ' + (end - a) + '）');
  return body;
}

/* 抽 `const NAME = /.../flags;` 或 `const NAME = ...;` 这类模块级声明 */
function extractMatch(src, re) {
  const m = src.match(re);
  if (!m) throw new Error('renderer.js 里没匹配到: ' + re);
  return m[0];
}

module.exports = { sliceFunc, extractMatch, scan };
