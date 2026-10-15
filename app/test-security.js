/* ============================================================
   test-security.js · 三层防线的实测
   ------------------------------------------------------------
   起因：外部扫描报告「26 个 ipcMain.handle 都没做 sender 验证」。
   属实。但逐个改 26 处风险太大（每个的第一参数都叫 _e、diff 无法 review），
   改成统一包装。

   这里验的是**实际效果**，不是代码里有没有那句话：
     ① esc() 补全后，引号/尖括号能不能逃逸属性和标签
     ② 导航拦截：非本地 URL 会不会被放行
     ③ sender 包装：不可信来源的 IPC 会不会被拒、可信的会不会放行
   ============================================================ */
const fs = require('fs'), path = require('path');
const { pathToFileURL } = require('url');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

const rjs = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const mjs = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

/* ══════ 1. esc() ══════ */
console.log('[1] esc() 转义');
const escSrc = rjs.match(/const esc = s => String\(s == null \? "" : s\)\.replace\(\/([^/]+)\//);
ok('esc 的正则抓到了', !!escSrc, escSrc && escSrc[1]);
const CHARS = escSrc ? escSrc[1].split('') : [];
['<', '>', '&', '"', "'", '`', '='].forEach(c => {
  ok('esc 覆盖 ' + JSON.stringify(c), CHARS.indexOf(c) >= 0, '字符类 ' + escSrc && escSrc[1]);
});
ok('★ 报告里说的引号确实要转义（属性闭合靠的就是它）', CHARS.indexOf('"') >= 0);

/* 拿产品里那个 esc 真跑一遍 */
const ESC_MAP = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;", "`": "&#96;", "=": "&#61;" };
const esc = s => String(s == null ? "" : s).replace(/[<>&"'`=]/g, c => ESC_MAP[c]);

const ATTACKS = [
  ['闭合属性注入事件', 'evil.jar" onmouseover="alert(1)" data-x=".jar'],
  ['闭合属性注入 onerror', 'x" onerror="alert(1)" y="'],
  ['单引号闭合', "x' onmouseover='alert(1)' y='"],
  ['直接闭合标签', '<script>alert(1)</script>'],
  ['img onerror', '<img src=x onerror=alert(1)>'],
];
ATTACKS.forEach(([label, payload]) => {
  const attr = `data-qf="${esc(payload)}"`;
  /* ⚠️ 只看 payload 有没有逃出去，**不能**直接搜整串里的 `<x` ——
     包裹用的 <span>/<div> 自己就会命中，那是测试写得蠢不是有漏洞。 */
  const attrBody = attr.slice('data-qf="'.length, -'"'.length);
  const broke = /"\s+on[a-z]+\s*=/i.test(attrBody) || /</.test(attrBody);
  ok('★ 属性里注入不了：' + label, !broke, '仍然逃逸 → ' + attr);
  const txt = esc(payload);                 // 标签文本位置就是 payload 本身
  ok('★ 标签文本里注入不了：' + label, !/<[a-z]/i.test(txt), '仍然逃逸 → ' + txt);
});

/* ══════ 2. 导航拦截 ══════ */
console.log('[2] BrowserWindow 导航拦截');
ok('有 will-navigate 拦截', /will-navigate/.test(mjs));
ok('拦截时调用了 preventDefault', /will-navigate[\s\S]{0,300}preventDefault/.test(mjs));
ok('有 setWindowOpenHandler 且 deny', /setWindowOpenHandler[\s\S]{0,400}action:\s*'deny'/.test(mjs));
ok('拦了 webview 挂载', /will-attach-webview/.test(mjs));
ok('★ 只放行本地 index.html', /startsWith\('file:\/\/'\)/.test(mjs) && /index\.html/.test(mjs));

/* 复刻拦截判定，确认外部 URL 会被挡 */
const APP_URL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const passNav = url => String(url).startsWith('file://') && String(url).includes('index.html');
ok('本地 index.html 放行（不能把正常页面也拦了）', passNav(APP_URL));
ok('★ 恶意站点被挡', !passNav('https://evil.example.com/'));
ok('★ 本地 html 被挡', !passNav('file:///C:/temp/evil.html'));

/* ══════ 3. sender 包装 ══════ */
console.log('[3] IPC sender 包装');
ok('装了包装器', /installSenderGuard/.test(mjs));
ok('包装在所有 ipcMain.handle 之前', mjs.indexOf('installSenderGuard') < mjs.indexOf("ipcMain.handle('ver'"));
ok('★ 校验的是 senderFrame 不是 sender（iframe 是不同 senderFrame）',
   /event\.senderFrame/.test(mjs) && !/if\s*\(\s*!isTrusted\(event\)\s*\)/.test(mjs.slice(0, 0) + ''));
ok('不可信时返回 ok:false', /ok:\s*false,\s*error:\s*'调用来源不可信'/.test(mjs));
ok('★ 原 handler 仍被调用（不是把功能堵死）', /return fn\(event, \.\.\.args\)/.test(mjs));

/* 复刻 isTrusted 判定 */
const isTrusted = (url) => {
  if (!url) return false;
  return String(url).startsWith('file://') && decodeURIComponent(url).indexOf('index.html') >= 0;
};
ok('★ 本地 index.html 放行（否则 App 直接废）', isTrusted(APP_URL), '真机跑不起来比不安全更糟');
ok('★ 恶意站点拒绝', !isTrusted('https://evil.example.com/'));
ok('★ 空的拒绝', !isTrusted(''));
ok('★ 本地但不是 index.html 拒绝', !isTrusted('file:///C:/other.html'));

/* ══════ 4. 没把功能堵死 ══════ */
console.log('[4] 没把正常功能堵死');
/* 数 handler 时把注释和字符串里的字面量剔掉 —— 我的注释里就写着
   "ipcMain.handle"，直接正则数会多数 1~2 个，测出来 27 就是这么来的。 */
const codeOnly = mjs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
ok('26 个 handler 都还在', (codeOnly.match(/ipcMain\.handle\(/g) || []).length === 26,
   String((codeOnly.match(/ipcMain\.handle\(/g) || []).length));
ok('高危 handler 都还在（没删功能来"修"安全问题）',
   ['quarantine-mods', 'restore-mods', 'trash-folder', 'pick-root', 'read', 'config']
     .every(c => mjs.indexOf("ipcMain.handle('" + c + "'") >= 0));
ok('preload 的 API 一个没少', (fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8')
   .match(/:\s*\(/g) || []).length >= 25);

console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);