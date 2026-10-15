/* ============================================================
   Minecraft 崩溃诊断终端 · 渲染进程
   流程：四路输入就绪 → 五阶段诊断（含真实动作）→ 工业风报告
   诊断内核沿用 gua.json 的 28 卦关键词匹配，只换呈现
   ============================================================ */
const $ = s => document.querySelector(s);
/* 拼一个"像 crash-report 路径、但其实指向 logs 的兄弟目录"的假路径。
   主进程的 latest-log / debug-log 都按 <报告所在目录>/../logs 去找，
   所以传 <实例>/crash-reports/x.txt 就能定位到 <实例>/logs/。 */
const pathJoinLogs = instDir => String(instDir).replace(/[\\/]+$/, '') + '\\crash-reports\\_none.txt';

/* 全局错误捕获：启动链是 await 链，中间任何一处抛异常都会静默卡死，
   光看界面只知道"没反应"，不知道卡在哪。把错误攒起来供排查。 */
window.__errs = [];
window.addEventListener('error', e => {
  window.__errs.push((e.message || '') + ' @ ' + (e.filename || '').split(/[\\/]/).pop() + ':' + (e.lineno || '?'));
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  window.__errs.push('未处理的 Promise: ' + ((r && r.message) ? r.message : String(r)));
});
/* HTML 转义。⚠️ 2026-10-15 补全：原来只转 < > &，**不含 " ' ` =**。
   标签文本里那三个够用，但一旦内容进到**属性值**（title="..." / data-xx="..."），
   就能用 " 闭合属性、注入 onmouseover= 之类的事件处理器 —— 这是真的 XSS。
   当时全仓只有三处进属性：游戏目录路径、mods 里的 jar 文件名，
   而 Windows 的文件名和路径里不允许出现 "，所以那条路走不通 ——
   **是 Windows 的字符集在替我挡着，不是代码**。这个假设很脆：
   · 以后从 zip 里读模组列表（zip 内条目名可以有 "）
   · 以后显示取自崩溃报告正文的字符串（报告是任意文本，不受字符集限制）
   · 换到非 Windows 平台
   任何一个成立就破。所以直接补全，别赌。 */
const ESC_MAP = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;", "`": "&#96;", "=": "&#61;" };
const esc = s => String(s == null ? "" : s).replace(/[<>&"'`=]/g, c => ESC_MAP[c]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let GUA = [], REPORTS = [], CURRENT = null, OVERRIDE = null, SHOT = null, tt;
let SCAN_INFO = { scannedDirs:0, roots:[] };
/* 已处理台账：allCount = 盘上总份数（含已处理），solvedCount = 被标记为已处理挡掉的 */
let SOLVED = { allCount:0, solvedCount:0 };
let lastReport = '', lastLog = '';
let DEBUG_TL = null;      // debug.log 提取出的崩溃时间线（降级链第三级）

/* 距今多久 —— 崩溃报告是历史档案，不标时间用户会以为"现在还在崩" */
const agoOf = ms => {
  if(!ms) return "—";
  const d = Date.now() - ms;
  if(d < 0) return "刚刚";
  const h = Math.floor(d / 3600000);
  if(h < 1) return "刚刚";
  if(h < 24) return h + " 小时前";
  const day = Math.floor(d / 86400000);
  if(day < 30) return day + " 天前";
  const mon = Math.floor(day / 30);
  return mon < 12 ? (mon + " 个月前") : (Math.floor(mon / 12) + " 年前");
};

function toast(m){ const t=$("#toast"); t.textContent=m; t.classList.add("on");
  clearTimeout(tt); tt=setTimeout(()=>t.classList.remove("on"),3000); }

/* ═══ 左栏技术界面 + 右栏先生窗口：两个世界同时在场 ═══ */
function enterScan(){
  $("#scan").classList.add("running");
  $("#scanTitle").textContent = "正在分析 · ANALYZING";
  $("#hStage").textContent = "诊断中";
  setDvTag("OBSERVE", true);
  setDvFigure("watch");
}
function resetScan(){
  $("#scan").classList.remove("running");
  $("#scanTitle").textContent = "等待诊断";
  $("#hStage").textContent = "待机";
  $("#power").classList.remove("live");
  setDvTag("IDLE", false);
  setDvFigure("");
}
function clearResult(){
  const b = $("#resBody");
  b.innerHTML = ""; b.hidden = true;
  $("#resIdle").hidden = false;
  const dock = $("#codeBox");
  dock.innerHTML = '<div class="empty">诊断完成后点「打开错误位置」，原文与高亮行会显示在这里</div>';
  $("#dockTag").textContent = "EMPTY";
  const g = $("#dvGua"); if(g) g.classList.remove("show");
}
/* 右栏先生窗口的状态 */
function setDvTag(t, hot){
  const e = $("#dvTag"); if(!e) return;
  e.textContent = t;
  e.classList.toggle("gold", !!hot);
}
function setDvFigure(cls){
  const f = $("#dvChar"); if(!f) return;
  f.classList.remove("watch", "done");
  if(cls) f.classList.add(cls);
}

/* ── 思考链路步骤轴 ──
   7 步常驻在推演面板左侧，用户随时能看到「推演到哪一步了」。
   走过的留金色余痕（done），当前这步点亮（on），未到的保持暗色。
   key 对应 #dvRail 里 li[data-k]，顺序即推演顺序。 */
const RAIL_ORDER = ["obs","up","lo","ben","mv","bian","ex"];
function dvSetStep(key){
  const rail = $("#dvRail"); if(!rail) return;
  const at = RAIL_ORDER.indexOf(key);
  rail.querySelectorAll(".rk").forEach(li => {
    const i = RAIL_ORDER.indexOf(li.getAttribute("data-k"));
    li.classList.toggle("on",   i === at);
    li.classList.toggle("done", at >= 0 && i < at);
  });
}
function dvResetRail(){
  const rail = $("#dvRail"); if(!rail) return;
  rail.querySelectorAll(".rk").forEach(li => li.classList.remove("on","done"));
}

/* 右栏等待态：没开始诊断时别空着一块，给一句引导 */
function dvIdle(){
  const box = $("#dvLines");
  if(!box) return;
  dvResetRail();
  box.innerHTML =
    '<div class="dv-line idle"><span class="cu">»</span>' +
    '<span class="tx">把崩溃丢进来，我给你算一卦。</span></div>' +
    '<div class="dv-line idle"><span class="cu">»</span>' +
    '<span class="tx">卦只是给你一个理解的角度——真正的原因，看右侧「技术诊断」。</span></div>';
}

/* 底部日志坞：默认折叠，点标题栏展开（用户要求不占主要空间） */
$("#dockHd").onclick = () => $("#dock").classList.toggle("open");

/* 诊断过程折叠 / 展开 */
$("#foldHd").onclick = () => {
  const s = $("#scan");
  if(s.classList.contains("done")){
    s.classList.add("running");
    $("#foldMore").textContent = "点此收起";
    $("#scanTitle").textContent = "诊断过程 · PROCESS";
  }else{
    s.classList.remove("running");
    s.classList.add("done");
    $("#foldMore").textContent = "点此展开";
  }
};

/* ═══════════════ 启动 ═══════════════ */
async function init(){
  if(/[?&]debug=1/.test(location.search)){
    const d=$("#dbg"); d.style.display="block";
    const app=document.getElementById("app");
    const upd=()=>{ d.textContent =
      "innerW  "+window.innerWidth+"\n"+
      "outerW  "+window.outerWidth+"\n"+
      "docW    "+document.documentElement.clientWidth+"\n"+
      "dpr     "+window.devicePixelRatio+"\n"+
      "screen  "+window.screen.width+"x"+window.screen.height+"\n"+
      "appW    "+(app?Math.round(app.getBoundingClientRect().width):"?")+
      "\nappX    "+(app?Math.round(app.getBoundingClientRect().left):"?")+
      "\nzoom    "+(window.visualViewport?window.visualViewport.scale:"?"); };
    upd(); setInterval(upd,500);
    const doc=document.documentElement, body=document.body;
    const wide=[...document.querySelectorAll("*")]
      .filter(e=>e.getBoundingClientRect().right > doc.clientWidth+2)
      .slice(0,6)
      .map(e=>e.tagName.toLowerCase()+"."+(e.className||"").toString().slice(0,22)+
                "@"+Math.round(e.getBoundingClientRect().right));
    const stat=()=>{
      const g=document.querySelector("#grid i");
      const gs=g?(getComputedStyle(g).backgroundColor+" cls="+(g.className||"(空)")):"no-cell";
      const gEl=document.getElementById("grid");
      const srcsEl=document.getElementById("srcs");
      document.title="W"+window.innerWidth+" D"+window.devicePixelRatio+
      " bd"+Math.round(body.getBoundingClientRect().width)+
      " sc"+Math.round(body.scrollWidth)+" | grid:"+gs+
      " gW="+(gEl?Math.round(gEl.getBoundingClientRect().width):"?")+
      " | "+wide.join(" ; ")+
      " | srcs="+document.querySelectorAll("#srcs li").length+
      " scanTag="+((document.getElementById("scanTag")||{}).textContent)+
      " hStage="+((document.getElementById("hStage")||{}).textContent)+
      " resTag="+((document.getElementById("resTag")||{}).textContent)+
      " scanIdleHidden="+((document.getElementById("scanIdle")||{hidden:"?"}).hidden)+
      " resLen="+((document.getElementById("resBody")||{}).innerHTML||"").length;
    };
    stat(); setInterval(stat,500);
  }
  try{ $("#ver").textContent = "v" + await window.guaguo.ver(); }catch(e){}
  try{ window.guaguo.onNew(onNewCrash); }catch(e){}
  try{ GUA = await (await fetch("gua.json")).json(); }catch(e){ GUA=[]; }
  await refresh();
  await probeEnv();          // 环境探测层：先让用户看到"找到 / 没找到 MC 装在哪"
  dvIdle();
  /* 切回窗口自动重扫 mods 目录。
     玩家的实际流程是：点「定位」→ 切到 Explorer 删文件 → 切回来。
     那一刻 mods 目录已经变了，界面还停在旧快照上，就会出现
     "删掉第一个之后再也点不开、也看不到剩下那些错的"。
     这里在切回来的瞬间补一次扫，不用玩家记得点「重新体检」。 */
  window.addEventListener('focus', () => {
    if(!LAST_RESULT || !(LAST_RESULT.audit && LAST_RESULT.audit.hasIssue)) return;
    reaudit().catch(()=>{});
  });
  if(/[?&]auto=1/.test(location.search)) analyzeFlow();
}

async function refresh(){
  let scanInfo = { scannedDirs:0, roots:[] };
  let solved = { allCount:0, solvedCount:0 };
  let quars = [];
  try{ const r = await window.guaguo.scan();
       REPORTS = r.reports || [];
       scanInfo = { scannedDirs: r.scannedDirs || 0, roots: r.roots || [] };
       solved = { allCount: r.allCount || REPORTS.length, solvedCount: r.solvedCount || 0 };
       quars = r.quarantines || []; }
  catch(e){ REPORTS = []; }
  SCAN_INFO = scanInfo;
  SOLVED = solved;
  QUARANTINES = quars;
  if(REPORTS.length){
    CURRENT = REPORTS[0];
    $("#btnGo").disabled = false;
  }else{
    CURRENT = null;
    /* 降级链：没有 crash-report 时按钮**不能**灰掉。
       否则玩家会卡在"没崩溃记录 → 点不动 → 以为软件坏了"——
       而 debug.log 里往往还留着这次的现场。真正无解要在点下去之后才说。 */
    $("#btnGo").disabled = false;
  }
  renderSources();
  const inst = CURRENT ? (CURRENT.instance || "") : (OVERRIDE ? OVERRIDE.instance : "");
  const tag = $("#hInst");
  if(tag){
    const when = CURRENT ? agoOf(CURRENT.mtime) : (OVERRIDE ? "拖入文件" : "");
    tag.textContent = inst ? ("实例 " + inst + (when ? " · " + when : ""))
                           : (when ? when : "实例 —");
  }

  /* 三态必须分开，否则用户分不清"扫不到目录"和"扫到了、但没崩溃"：
       ① 一个游戏目录都没找到 → 引导去添加（这是要修的问题）
       ② 找到了目录、扫完 0 份崩溃报告 → "没问题"（这是好消息，不是故障）
       ③ 有报告 → READY                                                  */
  const st = $("#srcTag");
  if(st){
    let txt = "NO DATA", cls = "";
    const nq = (QUARANTINES || []).reduce((s,q)=>s+q.count,0);
    if(CURRENT || OVERRIDE){ txt = "READY"; cls = "gold"; }
    else if(scanInfo.scannedDirs > 0){
      /* 扫到了目录、没有待处理报告 = 真的没问题。
         如果这里面有"被标记已处理"的份数，说清楚，别让人以为程序瞎了。
         隔离夹里还压着文件时**不能**说"没问题" —— 那是两种完全不同的状态。 */
      const bits = [];
      if(solved.solvedCount > 0) bits.push('已处理 ' + solved.solvedCount + ' 份');
      if(nq > 0) bits.push('隔离 ' + nq + ' 个模组');
      txt = bits.length ? ('已处理完 · ' + bits.join(' · ')) : "没问题";
      cls = "ok";
    }
    else { txt = "未找到目录"; cls = "bad"; }
    st.textContent = txt;
    st.classList.remove("gold","ok","bad");
    if(cls) st.classList.add(cls);
  }
  const hs = $("#hStage");
  if(hs){
    hs.textContent = (CURRENT || OVERRIDE) ? "已就绪"
                   : (scanInfo.scannedDirs > 0 ? "没问题" : "待配置");
  }
}

async function onNewCrash(){
  const prev = CURRENT ? CURRENT.path : "";
  await refresh();
  dvIdle();
  if(!CURRENT || CURRENT.path === prev) return;
  toast("检测到新的崩溃记录 · 重新扫描完成");
}

/* ═══════════════ 环境探测层 ═══════════════
   这一层只回答"Minecraft 装在哪"，不做任何诊断判断。
   官方 / PCL2 / HMCL / MultiMC·Prism / 自定义路径 / 手动指定，
   找到的目录会存下来，下次启动直接用。                        */
let ENV_INFO = { found: false, envs: [] };

async function probeEnv(){
  try{
    const r = await window.guaguo.probeEnv();
    ENV_INFO = r || { found:false, envs:[] };
  }catch(e){ ENV_INFO = { found:false, envs:[] }; }
  renderEnv();
}

function renderEnv(){
  const ul = $("#envList");
  if(!ul) return;
  const envs = ENV_INFO.envs || [];
  if(!envs.length){
    ul.innerHTML = `<li>
      <span class="mk no">×</span>
      <span class="nm">未检测到 Minecraft 环境</span>
      <span class="st">点下面「手动选择游戏目录」</span>
    </li>`;
    return;
  }
  const rows = envs.slice(0, 8).map(e => {
    const p = e.gameDir || e.dir || "";
    const st = e.crash > 0 ? (e.crash + " 份崩溃")
             : (e.versions ? (e.versions + " 个版本 · 无崩溃") : "无崩溃记录");
    return `<li title="${esc(p)}">
      <span class="mk ok">√</span>
      <span class="nm">${esc(e.launcherName || "环境")} · ${esc(e.name || "")}${e.saved ? '<i class="saved">已存</i>' : ""}</span>
      <span class="st ok">${esc(st)}</span>
    </li>`;
  });
  if(envs.length > 8){
    rows.push(`<li><span class="mk wait">…</span><span class="nm">另有 ${envs.length - 8} 个环境</span></li>`);
  }
  ul.innerHTML = rows.join("");
}

/* ═══════════════ 四路输入状态 ═══════════════ */
async function renderSources(){
  const ul = $("#srcs");
  const rows = [];

  // 0) 游戏目录 —— 扫不到目录是"什么都查不到"的头号原因，必须让用户看得见
  const nDir = SCAN_INFO.scannedDirs || 0;
  const nRep = REPORTS.length;
  const hit = SCAN_INFO.roots.filter(r => r.count > 0);
  const lastAge = nRep > 0 ? agoOf(REPORTS[0].mtime) : "";
  rows.push({
    ok: nDir > 0,
    name: "游戏目录",
    st: nDir === 0 ? "未找到 · 点下面添加"
      : (nRep > 0 ? (nDir + " 个目录 / " + nRep + " 份待处理 · 最近 " + lastAge)
                  : (SOLVED.solvedCount > 0
                      ? (nDir + " 个目录 · 无待处理（已处理 " + SOLVED.solvedCount + " 份）")
                      : (nDir + " 个目录 · 无崩溃记录"))),
  });

  // 1) crash-report
  const hasRep = !!(CURRENT || OVERRIDE);
  rows.push({ ok: hasRep, name:"crash-report.txt",
               st: hasRep ? (OVERRIDE ? "拖入文件" : (CURRENT.instance||"已就绪"))
                          : (nDir > 0 ? "未发现 · 即没问题" : "未找到") });

  // 2) latest.log —— 现去问主进程
  let logInfo = { ok:false };
  if(CURRENT){
    try{ logInfo = await window.guaguo.latestLog({ reportPath: CURRENT.path }); }catch(e){}
  }
  lastLog = logInfo.ok ? logInfo.content : "";
  rows.push({ ok: !!logInfo.ok, name:"latest.log",
               st: logInfo.ok ? fmtSize(logInfo.size) + (logInfo.tail ? " (仅尾部)" : "") : "该实例无此文件" });

  /* 3) debug.log —— 降级链第三级。
     没有 crash-report、也没有 latest.log 时，靠它仍然能给出有限诊断。
     玩家不一定有 crash-reports/：OOM 被 kill、卡死强杀、native 层闪退都常见。
     位置不依赖 CURRENT，因为此时 CURRENT 可能就是空的。 */
  let dbgInfo = { ok:false };
  if(!logInfo.ok){
    const rp = (CURRENT && CURRENT.path) || ((SCAN_INFO.roots||[])[0]
            ? pathJoinLogs(SCAN_INFO.roots[0].dir) : null);
    if(rp){
      try{ dbgInfo = await window.guaguo.debugLog({ reportPath: rp }); }catch(e){}
    }
  }
  DEBUG_TL = dbgInfo.ok ? (dbgInfo.timeline || null) : null;
  rows.push({ ok: !!(dbgInfo.ok && DEBUG_TL && DEBUG_TL.found),
              warn: !!(dbgInfo.ok && DEBUG_TL && !DEBUG_TL.found),
              name:"debug.log",
              st: dbgInfo.ok
                 ? (DEBUG_TL && DEBUG_TL.found ? "已提取崩溃时间线" : "日志里没找到异常")
                 : (hasRep || logInfo.ok ? "未启用" : "该实例无此文件") });

  // 4) Mod 列表 —— 扫描阶段才知道，先显示"待扫描"
  rows.push({ ok: false, wait:true, name:"Mod 列表", st:"分析时扫描" });

  // 5) 崩溃截图（辅助）
  rows.push({ ok: !!SHOT, name:"崩溃截图（辅助）", st: SHOT ? "已上传" : "未上传" });

  // 5) 已处理 —— 有就显示，点一下可全部撤销（标记错了要能拿回来）
  if(SOLVED.solvedCount > 0){
    rows.push({ ok:true, undo:true, name:"已处理", st: SOLVED.solvedCount + " 份 · 点此撤销" });
  }

  /* 5b) 隔离夹 —— 常驻显示，不依赖当次分析。
     隔离是把文件**移到盘上别处**，是会一直留着的东西；
     还原入口如果只挂在"刚才那次分析"的内存状态上，关掉 App 就没了，
     用户会以为文件丢了。所以只要扫到隔离夹就摆在这���，什么时候都能点开。 */
  if(QUARANTINES && QUARANTINES.length){
    const n = QUARANTINES.reduce((s,q)=>s+q.count,0);
    rows.push({ ok:true, quar:true, name:"已隔离的模组",
      st: n + " 个等着你处理 · " + QUARANTINES.length + " 个实例 · 点此打开" });
  }

  ul.innerHTML = rows.map(r => `<li${r.undo?' class="undo" title="把已处理的报告重新算作待处理"':''}>
    <span class="mk ${r.wait?'wait':(r.ok?'ok':'no')}">${r.wait?'…':(r.ok?'√':'×')}</span>
    <span class="nm">${esc(r.name)}</span>
    <span class="st ${r.ok?'ok':''}">${esc(r.st)}</span>
  </li>`).join("");

  const u = ul.querySelector("li.undo");
  if(u) u.onclick = async () => {
    try{ await window.guaguo.solvedClear(); }catch(e){}
    await refresh();
    toast("已撤销 · 报告重新计为待处理");
  };

  const q = ul.querySelector("li.quar");
  if(q) q.onclick = () => openQuarantinePanel();
}
const fmtSize = b => b<1024 ? b+" B" : b<1048576 ? (b/1024).toFixed(0)+" KB" : (b/1048576).toFixed(1)+" MB";

/* ═══════════════ 隔离夹还原面板 ═══════════════
   为什么单独做一个面板，而不是把按钮塞在当次分析的结果页里：
   隔离是把文件移到盘上别处，是**会一直留着**的东西。
   还原入口如果只在"刚才那次分析"的内存状态里，关掉 App 就没了 ——
   用户会以为文件丢了，只能自己去文件夹里把 jar 拖回来。
   所以这个面板只依赖磁盘状态：扫得到隔离夹就摆出来，什么时候都能用。

   核心是**挑着还原**：隔离错了通常错一两个，全还原等于把对的也弄没了。 */
let QUARANTINES = [];
let Q_PICK = new Set();          // 勾选要还原的文件

async function openQuarantinePanel(){
  if(!QUARANTINES.length){ toast("没有待处理的隔离夹"); return; }
  Q_PICK = new Set();            // 默认一个都不勾 —— 还原是有后果的操作，不预选
  renderQuarantinePanel();
}

function renderQuarantinePanel(){
  const el = $("#resBody");
  if(!el) return;
  const rows = [];
  rows.push(`<div class="mini-row"><span class="k">隔离夹<br><span style="font-size:9.5px;color:var(--txt-faint);font-weight:400">QUARANTINE</span></span>
    <span class="v cn">这些模组被从 mods 里移出来了。确认没问题就删掉整个文件夹；
    <b>如果隔离错了，勾上要还原的那几个</b>点「还原勾选的」就能放回去。</span></div>`);

  QUARANTINES.forEach((q, qi) => {
    rows.push(`<div class="mini-row"><span class="k">${esc(q.instance)}</span>
      <span class="v">
        <span style="color:var(--txt-faint);font-size:10px;display:block;margin-bottom:6px">
          ${q.movedAt ? '移出于 ' + esc(q.movedAt) : ''}${q.count} 个
        </span>
        ${(q.reasons || []).map(r => `<span style="color:var(--txt-faint);font-size:10px;display:block">· ${esc(r)}</span>`).join("")}
        <div style="margin-top:7px">
          ${q.files.map(f => `<label style="display:flex;gap:6px;align-items:flex-start;font-size:11px;margin-bottom:4px;cursor:pointer">
            <input type="checkbox" data-qi="${qi}" data-qf="${esc(f)}" style="margin-top:2px">
            <span style="color:var(--txt-faint)">${esc(f)}</span></label>`).join("")}
        </div>
        <span class="btnrow" style="margin-top:6px">
          <button class="mini" data-qsel="${qi}">全选 / 全不选</button>
          <button class="mini pri" data-qrestore="${qi}">还原勾选的</button>
          <button class="mini" data-qall="${qi}">全部还原</button>
          <button class="mini" data-qtrash="${qi}">删掉整个文件夹</button>
          <button class="mini" data-qopen="${qi}">打开看看</button>
        </span>
      </span></div>`);
  });

  rows.push(`<button class="again" id="btnQuarBack">返 回 · BACK</button>`);
  el.innerHTML = `<div class="mini-card">${rows.join("")}</div>`;

  el.querySelectorAll("[data-qf]").forEach(cb => {
    cb.onchange = () => {
      const f = cb.getAttribute("data-qf");
      if(cb.checked) Q_PICK.add(f); else Q_PICK.delete(f);
    };
  });
  el.querySelectorAll("[data-qsel]").forEach(b => {
    b.onclick = () => {
      const qi = +b.getAttribute("data-qsel");
      const boxes = el.querySelectorAll('[data-qi="' + qi + '"]');
      const allOn = boxes.length && [...boxes].every(x => x.checked);
      boxes.forEach(cb => {
        cb.checked = !allOn;
        const f = cb.getAttribute("data-qf");
        if(cb.checked) Q_PICK.add(f); else Q_PICK.delete(f);
      });
    };
  });
  el.querySelectorAll("[data-qrestore]").forEach(b => {
    b.onclick = async () => {
      const qi = +b.getAttribute("data-qrestore");
      const only = QUARANTINES[qi].files.filter(f => Q_PICK.has(f));
      if(!only.length){ toast("一个都没勾 —— 用「全选 / 全不选」或直接点文件前面的方框"); return; }
      if(!confirm("把这 " + only.length + " 个模组放回 mods 文件夹？\n\n" +
                  only.slice(0,6).map(f=>'  · '+f).join('\n') + (only.length>6?'\n  …还有 '+(only.length-6)+' 个':'') +
                  "\n\n放回去之后，如果它们本来就是混装的，崩溃会照旧。")) return;
      b.disabled = true;
      try{ await doRestore(QUARANTINES[qi], only); } finally { b.disabled = false; }
    };
  });
  el.querySelectorAll("[data-qall]").forEach(b => {
    b.onclick = async () => {
      const qi = +b.getAttribute("data-qall");
      if(!confirm("把这个实例隔离夹里的文件**全部**放回 mods？\n\n放回去之后隔离前的混装会原样回来。")) return;
      b.disabled = true;
      try{ await doRestore(QUARANTINES[qi], null); } finally { b.disabled = false; }
    };
  });
  el.querySelectorAll("[data-qtrash]").forEach(b => {
    b.onclick = async () => {
      const qi = +b.getAttribute("data-qtrash");
      const q = QUARANTINES[qi];
      if(!confirm("把「" + q.instance + "」的隔离夹整个丢进回收站？\n\n" + q.count +
                  " 个模组会被删掉。回收站里还能捞回来。")) return;
      const r = await window.guaguo.trashFolder(q.dir);
      if(!r.ok){ toast("删除失败：" + (r.error || "")); return; }
      toast("已删掉隔离夹", 3000);
      await refresh();
    };
  });
  el.querySelectorAll("[data-qopen]").forEach(b => {
    b.onclick = async () => {
      const q = QUARANTINES[+b.getAttribute("data-qopen")];
      const r = await window.guaguo.revealMods(q.dir);
      if(!r.ok) toast(r.error || "打不开");
    };
  });
  const bk = $("#btnQuarBack");
  if(bk) bk.onclick = () => { if(LAST_RESULT) renderResult(LAST_RESULT.hit, LAST_RESULT.cul, LAST_RESULT.f, LAST_RESULT.plan, LAST_RESULT.also, LAST_RESULT.audit); else resetScan(); };
}

async function doRestore(q, only){
  const r = await window.guaguo.restore({ dir: q.dir, modsDir: q.modsDir, only });
  if(!r.ok){ toast("还原失败：" + (r.error || "")); return; }
  const parts = ['已还原 ' + r.back.length + ' 个'];
  if(r.fail.length) parts.push(r.fail.length + ' 个没放回去');
  if(r.cleaned) parts.push('空夹也清了');
  else if(r.left) parts.push('还剩 ' + r.left + ' 个在隔离夹里');
  await refresh();
  if(QUARANTINES.length) renderQuarantinePanel();
  else { if(LAST_RESULT) renderResult(LAST_RESULT.hit, LAST_RESULT.cul, LAST_RESULT.f, LAST_RESULT.plan, LAST_RESULT.also, LAST_RESULT.audit); else resetScan(); }
  /* 还原完必须重扫一次并提醒：还原等于把问题搬回来了 */
  if(r.back.length){
    toast(parts.join('，') + '　—— 注意：放回去的如果本来就是混装的，崩溃会照旧', 6000);
  } else {
    toast(parts.join('，'), 4000);
  }
}

/* ═══════════════ 错误等级：Minecraft 稀有度阶梯 ═══════════════
   等级是直接展示给玩家看的，写错就会把"存档丢了"显示成"小事"，所以锁死。
   刻意只用 MC 物品品质色里不含紫的几档 —— 紫色留给附魔，不用于报错。 */
const TIER = {
  common:   { lv:1, name:'常见', en:'COMMON',   cls:'t-common',   color:'#d8dde3' },
  uncommon: { lv:2, name:'少见', en:'UNCOMMON', cls:'t-uncommon', color:'#8fa3b8' },
  rare:     { lv:3, name:'稀有', en:'RARE',     cls:'t-rare',     color:'#5ad07a' },
  severe:   { lv:4, name:'严重', en:'SEVERE',   cls:'t-severe',   color:'#ff9e3d' },
  fatal:    { lv:5, name:'致命', en:'FATAL',    cls:'t-fatal',    color:'#ff4d3a' },
};
/* 注意：tierOf 会被 test-extreme.js 单独抽出来注入执行，
   所以里面不能引用外部常量，全部写死在函数体内。 */
function tierOf(g){
  if(!g) return TIER.common;
  if(g.name === '埋 骨') return TIER.fatal;   // 存档骨架坏了 = 玩家丢档，顶格
  switch(g.cat){
    case '存档':   return TIER.severe;    // 其它存档类问题：进不去那个世界
    case '加载器': return TIER.severe;    // 根本起不来
    case 'Mod':    return TIER.rare;
    case '系统':   return TIER.uncommon;
    default:       return TIER.common;
  }
}

/* 拖进来的东西是哪一类：截图 / 崩溃报告 / 不认 */
function classifyDrop(name, mime){
  const n = String(name || '');
  const m = String(mime || '').toLowerCase();
  if(m.startsWith('image/')) return 'image';
  if(/\.(png|jpe?g|webp|gif|bmp)$/i.test(n)) return 'image';
  if(/\.(txt|log|json)$/i.test(n)) return 'report';
  if(m === 'text/plain' || m === 'application/json') return 'report';
  return 'other';
}

/* ═══════════════ 拖拽：截图 / 崩溃报告 ═══════════════ */
const shotBox = $("#shotBox"), shotFile = $("#shotFile");
shotBox.onclick = e => { if(e.target.id !== "shotClear") shotFile.click(); };
shotFile.onchange = e => { const f=e.target.files[0]; if(f) takeShot(f); };
$("#shotClear").onclick = e => { e.stopPropagation(); clearShot(); };

shotBox.ondragover = e => { e.preventDefault(); shotBox.classList.add("on"); };
shotBox.ondragleave = () => shotBox.classList.remove("on");
shotBox.ondrop = e => {
  e.preventDefault(); shotBox.classList.remove("on");
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if(!f) return;
  const kind = classifyDrop(f.name, f.type);
  if(kind === "image") takeShot(f);
  else if(kind === "report") useTextReport(f);
  else toast("不认识的文件类型：" + (f.name||""));
};

function takeShot(f){
  if(f.size > 8*1024*1024) return toast("图片超过 8MB");
  const r = new FileReader();
  r.onload = ev => {
    SHOT = { name:f.name, size:f.size, dataUrl:ev.target.result };
    $("#shotImg").src = SHOT.dataUrl;
    $("#shotName").textContent = f.name + " · " + fmtSize(f.size);
    shotBox.classList.add("filled");
    /* 观察框是新结构（有 .lk-frame / .lk-idle 两态），得单独挂 has */
    const lk = $("#dvLookat"); if(lk) lk.classList.add("has");
    renderSources();
    toast("截图已附加（辅助信息，不参与判定）");
  };
  r.readAsDataURL(f);
}
function clearShot(){
  SHOT = null; shotBox.classList.remove("filled"); $("#shotFile").value = "";
  const lk = $("#dvLookat"); if(lk) lk.classList.remove("has");
  renderSources();
}
async function useTextReport(f){
  if(f.size > 8*1024*1024) return toast("文件超过 8MB");
  const txt = await f.text();
  if(!txt || txt.trim().length < 8) return toast("文件是空的");
  OVERRIDE = { content:txt, instance:f.name, file:f.name, size:f.size, mtime:Date.now() };
  await renderSources();
  toast("已读入 " + f.name + "，点「开始分析」");
}
/* 拖到窗口任意处也认文本崩溃报告 */
document.addEventListener("dragover", e => e.preventDefault());
document.addEventListener("drop", async e => {
  e.preventDefault();
  if(e.target && shotBox.contains(e.target)) return;     // 已经在截图框处理过了
  const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if(!f) return;
  const kind = classifyDrop(f.name, f.type);
  if(kind === "report") useTextReport(f);
  else if(kind === "other") toast("只认崩溃报告（txt/log/json）和截图");
});




/* ═══════════════ 五阶段诊断 ═══════════════ */
const STAGES = [
  { cn:"扫描世界核心数据", en:"SCAN WORLD CORE" },
  { cn:"解析崩溃日志",     en:"PARSE CRASH LOG" },
  { cn:"检测 Mod 依赖关系", en:"CHECK DEPENDENCIES" },
  { cn:"定位冲突文件",     en:"LOCATE CONFLICT" },
  { cn:"生成修复方案",     en:"BUILD FIX PLAN" },
];

let pct = 0, logList = [];
function buildScanUI(){
  $("#stages").innerHTML = STAGES.map((s,i)=>
    `<li id="stg${i}"><span class="n">${i+1}</span>
     <span class="tx"><b>${s.cn}</b><i>${s.en}</i></span>
     <span class="st"></span></li>`).join("");
  $("#grid").innerHTML = Array.from({length:64},()=>"<i></i>").join("");
  $("#dlog").innerHTML = "";
  pct = 0; logList = [];
  $("#barFill").style.width = "0%"; $("#pct").textContent = "0%";
  $("#power").classList.add("live");        // 红石能量：只在诊断时流动
}
function setPct(v){
  pct = v; $("#barFill").style.width = v + "%"; $("#pct").textContent = v + "%";
  const cells = $("#grid").children, n = cells.length, lit = Math.round(n * v/100);
  for(let i=0;i<n;i++){
    cells[i].className = i < lit ? (v>=100 ? "hot" : "on") : "";
  }
}
function markStage(i, state){
  const li = $("#stg"+i); if(!li) return;
  li.className = state;
  li.querySelector(".st").textContent = state==="done" ? "✔" : state==="warn" ? "!" : state==="doing" ? "▸" : "";
  if(state === "doing") uiTick();          // 阶段切换：一声干脆的咔哒
}
function dlog(text, kind){
  const li = document.createElement("li");
  li.className = kind;
  li.innerHTML = "<b>" + (kind==="ok"?"[√]":kind==="warn"?"[!]":"[▸]") + "</b><span>" + esc(text) + "</span>";
  $("#dlog").appendChild(li);
}

async function analyze(hold){
  if(!CURRENT && !OVERRIDE){
    /* 没有 crash-report 也不等于无解——降级链还能靠 debug.log。
       但 debug.log 必须有一个**实例目录**才能定位。
       refresh() 已经把扫到的游戏目录放在 SCAN_INFO.roots 里了，这里直接用。 */
    const inst = (SCAN_INFO.roots || [])[0];
    if(!inst || !inst.dir) return toast("没有找到崩溃记录，也没有可用的游戏目录");
    CURRENT = { path: pathJoinLogs(inst.dir), instance: inst.name, file: '', mtime: 0, size: 0, noCrash: true };
  }
  clearResult(); enterScan(); buildScanUI();
  await sleep(120);

  /* ── 阶段 1：扫描世界核心数据 ── */
  markStage(0,"doing"); dlog("正在定位游戏实例目录…","doing");
  setPct(8); await sleep(420);

  let instDir = null;
  if(CURRENT){
    instDir = CURRENT.path.replace(/[\\/]crash-reports[\\/][^\\/]+$/i,"");
  }
  if(instDir){
    dlog("实例目录：" + instDir, "ok");
  }else{
    dlog("实例目录：随拖入文件，无固定路径", "warn");
  }
  setPct(20); markStage(0,"done");

  /* ── 阶段 2：解析崩溃日志 ── */
  markStage(1,"doing"); dlog("读取 crash-report…","doing");
  setPct(30); await sleep(380);

  let content = "", f = null;
  if(OVERRIDE){ content = OVERRIDE.content; f = OVERRIDE; }
  else if(CURRENT){
    const res = await window.guaguo.read(CURRENT.path);
    content = res.ok ? res.content : ""; f = CURRENT;
  }
  lastReport = content;
  if(content){
    dlog("已读取 " + (f.file||"crash-report") + "（" + fmtSize(content.length) + "）","ok");
    const ex = (content.match(/^Description:\s*(.+)$/m)||[])[1];
    if(ex) dlog("崩溃描述：" + ex.trim().slice(0,60), "ok");
    const mv = (content.match(/Minecraft Version:?\s*([0-9][0-9A-Za-z.\-_]*)/i)||[])[1];
    if(mv) dlog("游戏版本：" + mv, "ok");
    if(lastLog) dlog("已读取 latest.log（" + fmtSize(lastLog.length) + "，仅取尾部）","ok");
    else dlog("该实例没有 latest.log，跳过","warn");
  }else{
    /* 降级链：没有 crash-report 并不等于无解。
       用 debug.log 的时间线顶上——至少能告诉玩家"最后死在哪一行"。 */
    dlog("这个实例没有 crash-report","warn");
    if(DEBUG_TL && DEBUG_TL.found){
      dlog("改用 debug.log：已提取崩溃时间线", "ok");
      dlog("最后致命异常（第 " + DEBUG_TL.fatalLineNo + " 行）：" +
           (DEBUG_TL.fatalLine||"").trim().slice(0, 70), "ok");
      if(DEBUG_TL.causedBy && DEBUG_TL.causedBy.length)
        dlog("因果链 " + DEBUG_TL.causedBy.length + " 层，起始：" +
             (DEBUG_TL.causedBy[0].line||"").trim().slice(0, 60), "ok");
      content = (DEBUG_TL.context||[]).join("\n");   // 让下游诊断有东西可匹配
    }else if(DEBUG_TL){
      dlog("debug.log 里也没找到异常 —— 这次可能不是崩溃，而是卡死/闪退","warn");
    }
  }
  setPct(48); markStage(1, content ? "done" : "warn");

  /* ── 阶段 3：检测 Mod 依赖关系 ── */
  markStage(2,"doing"); dlog("解析 Mod 列表…","doing");
  setPct(56); await sleep(420);

  const modRows = parseModList(content);
  if(modRows.length){
    dlog("Mod 列表：共 " + modRows.length + " 个模组","ok");
    // 版本不匹配扫描
    const gv = (content.match(/Minecraft Version:?\s*([0-9][0-9A-Za-z.\-_]*)/i)||[])[1] || null;
    const bad = modRows.filter(r => gv && r.ver && r.ver !== gv);
    if(bad.length){
      dlog("发现 " + bad.length + " 个模组版本与游戏不符","warn");
      bad.slice(0,3).forEach(b => dlog("  " + b.jar + " → 标称 " + b.ver, "warn"));
    }else{
      dlog("所有模组版本与游戏版本一致","ok");
    }
  }else{
    dlog("这份报告里没有 Mod 列表（原版实例？）","warn");
  }
  setPct(68); markStage(2,"done");

  /* ── 阶段 4：定位冲突文件 ── */
  markStage(3,"doing"); dlog("检索故障模块…","doing");
  setPct(76); await sleep(460);

  const hits = diagnose(content);
  const hit  = hits && hits.length ? hits[0] : null;   // 主因
  const also = hits ? hits.slice(1) : [];              // 同时命中的其它成因
  const cul = findCulprit(content);
  if(hit) dlog("匹配到错误类型：" + (hit.g.en||hit.g.name) + "","ok");
  else     dlog("未匹配到已知错误类型","warn");
  if(also.length) dlog("同时命中 " + also.length + " 类相关特征：" + also.map(h=>h.g.name.trim()).join("、"),"ok");
  if(cul){
    dlog("点名模块：" + (cul.name || cul.id), "ok");
    let located = null;
    if(f && f.path){
      try{
        const lm = await window.guaguo.locateMod({ reportPath:f.path, modid:cul.id, jar:cul.jar });
        if(lm.ok) located = lm.path;
        else if(lm.modsDir) located = null;
      }catch(e){}
    }
    if(located){
      cul.file = located;
      /* 元凶已经被隔离了 —— 得说出来，不然"在文件夹中显示"把玩家带到
         一个他没预期的目录里，还以为 App 定位错了。 */
      if(located.indexOf('方块智算-待处理') >= 0){
        cul.inQuarantine = true;
        dlog("该文件已被隔离（在「方块智算-待处理」里）", "ok");
      } else {
        dlog("已在磁盘定位：" + located.split(/[\\/]/).pop(), "ok");
      }
    }
    else dlog("未能在本机 mods 目录定位该文件","warn");
  }else{
    dlog("报告未点名具体模块","warn");
  }

  /* ── 并行检查：直接扫实例的 mods 目录 ──
     崩溃报告只会说第一个撞上的问题。同一个实例里混装了几个别的加载器的
     模组、或者同一个模组装了两份，报告里根本不会出现 —— 修好了才会撞上下一个。
     这里直接看文件夹，把"还没炸但迟早要炸"的先说出来。 */
  let audit = null;
  if(f && f.path){
    try{
      audit = await window.guaguo.auditInstance({ reportPath: f.path });
    }catch(e){ window.__errs.push("auditInstance: " + (e && e.message)); }
  }
  if(audit && audit.ok){
    if(audit.mixed && audit.mixed.length)
      dlog("mods 目录里有 " + audit.mixed.length + " 个别的加载器的模组（混装）","warn");
    if(audit.suspect && audit.suspect.length)
      dlog("另有 " + audit.suspect.length + " 个疑似混装（jar 内读不到声明文件）","warn");
    if(audit.dupes && audit.dupes.length)
      dlog("mods 目录里 " + audit.dupes.length + " 个模组装了多份","warn");
    if(!audit.hasIssue) dlog("mods 目录检查通过：" + audit.jarCount + " 个 jar，没发现混装或重复","ok");
  }

  setPct(90); markStage(3, cul ? "done" : "warn");

  /* ── 阶段 5：生成修复方案 ── */
  markStage(4,"doing"); dlog("汇总修复步骤…","doing");
  setPct(96); await sleep(400);
  const plan = buildPlan(hit, cul, also, audit);
  plan.forEach((s,i) => dlog("方案 " + (i+1) + "：" + s.slice(0,42), "ok"));
  dlog("诊断完成","ok");
  setPct(100); await sleep(340);
  $("#power").classList.remove("live");
  markStage(4,"done");
  await sleep(260);
  LAST_RESULT = { hit, also, cul, f, plan, audit };
  /* 推演模式下先按住结果，等方块人演完再放出来 */
  if(hold) return;
  renderResult(hit, cul, f, plan, also, audit);
}

let LAST_RESULT = null;

/* ── 实例体检的三个小工具 ──
   mods 目录的绝对路径从报告路径倒推：<实例>/crash-reports/xxx.txt → <实例>/mods
   为什么在渲染进程里拼而不是让主进程给：主进程那边审计结果里已经带了，
   但渲染时这两处要在按钮回调里同步拿到，拼一份最省事，也不怕主进程没给。 */
function curInstDir(){
  const f = (LAST_RESULT && LAST_RESULT.f) || {};
  if(!f.path) return null;
  const p = String(f.path).replace(/[\\/]+/g, '/');
  const i = p.lastIndexOf('/crash-reports/');
  if(i < 0) return null;
  return p.slice(0, i);
}
function curModsDir(){
  const d = curInstDir();
  if(!d) return null;
  const sep = d.indexOf('/') === 0 ? '/' : '\\';
  return d + sep + 'mods';
}
function joinMods(name){
  const d = curModsDir();
  if(!d || !name) return null;
  const sep = d.indexOf('/') === 0 ? '/' : '\\';
  return d + sep + name;
}

/* 体检发现的待处理文件名，给结果页那一栏用 */
let LAST_AUDIT_BAD = [];
/* 已经隔离出去的文件。null = 还没隔离过或已经清空 */
let LAST_QUARANTINE = null;

/* 隔离夹里那份 txt 要写"为什么"，所以把原因整理成一句话一条 */
function buildReasons(audit){
  if(!audit) return [];
  const out = [];
  if(audit.mixed && audit.mixed.length)
    out.push('混装：' + audit.mixed.length + ' 个模组只能在别的加载器上跑，在 ' + (audit.instanceLoader || '本实例加载器') + ' 上不起作用');
  if(audit.suspect && audit.suspect.length)
    out.push('疑似混装：' + audit.suspect.length + ' 个（读不到 jar 内的声明文件，把握不大，你自己确认）');
  if(audit.dupes && audit.dupes.length)
    out.push('重复：' + audit.dupes.length + ' 组同一个模组装了两份，加载器会因为 mod id 重复直接拒绝启动');
  return out;
}

/* 重复模组里留哪个？优先留版本号大的那个（升级时通常是新覆盖旧、旧忘删）。 */
function pickNewer(files){
  let best = files[0], bestScore = -1;
  for(const f of files){
    const m = String(f).match(/[-_](\d+)\.(\d+)(?:\.(\d+))?/);
    const score = m ? (+m[1]) * 1e6 + (+m[2]) * 1e3 + (+(m[3] || 0)) : 0;
    if(score > bestScore){ bestScore = score; best = f; }
  }
  return best;
}
function mtimeOf(fname){
  const p = joinMods(fname);
  if(!p) return '';
  const t = window.guaguo && window.guaguo.fileMtime ? window.guaguo.fileMtime(p) : 0;
  if(!t) return '';
  const d = new Date(t);
  return (d.getMonth() + 1) + '/' + d.getDate();
}

/* 重新体检：只重扫 mods 目录，不重跑整套崩溃分析。
   崩溃报告本身不会因为删了 mod 而变，但 mods 目录变了 ——
   这正是"删掉第一个错的之后看不到剩下那些"的解法。
   quiet=true 时不弹提示（隔离/还原流程里由调用方自己说）。 */
async function reaudit(quiet){
  const f = (LAST_RESULT && LAST_RESULT.f) || {};
  if(!f.path){ toast("没有可体检的实例"); return; }
  let a = null;
  try{ a = await window.guaguo.auditInstance({ reportPath: f.path }); }
  catch(e){ toast("体检失败：" + ((e && e.message) || e)); return; }
  if(!a || !a.ok){ toast("体检失败：" + ((a && a.reason) || "未知原因")); return; }

  const before = LAST_RESULT.audit || {};
  const n0 = (before.mixed || []).length + (before.suspect || []).length + (before.dupes || []).length;
  const n1 = (a.mixed || []).length + (a.suspect || []).length + (a.dupes || []).length;

  LAST_RESULT.audit = a;
  const { hit, also, cul, f: ff, plan } = LAST_RESULT;
  /* 修复步骤里跟体检相关的部分要跟着重算，不然步骤会一直念叨已经删掉的旧文件名 */
  LAST_RESULT.plan = buildPlan(hit, cul, also, a);
  renderResult(hit, cul, ff, LAST_RESULT.plan, also, a);

  if(quiet) return;
  if(n1 === 0) toast("重扫完成：mods 目录已经没有混装或重复模组了", 3600);
  else toast("重扫完成：还剩 " + n1 + " 处问题（之前 " + n0 + " 处）", 3600);
}

/**
 * 「开始分析」的真实入口。
 * 顺序：后台跑完真实分析 → 用结果生成台词演一遍推演 → 浮层收起 → 出正式结果。
 * 卦象是随机的，但台词永远来自 LAST_RESULT，所以不会和结论打架。
 */
async function analyzeFlow(){
  if(DIVINE_ON) return;
  DIVINE_ON = true;
  try{
    await analyze(true);                 // 后台真实分析（中栏五阶段照常跑）
    if(LAST_RESULT) await runDivine(LAST_RESULT);
  }catch(e){
    const msg = (e && e.message) ? e.message : String(e);
    window.__errs.push("analyzeFlow: " + msg);
    toast("推演出错：" + msg);
  }
  DIVINE_ON = false;
  if(LAST_RESULT){
    const { hit, also, cul, f, plan, audit } = LAST_RESULT;
    renderResult(hit, cul, f, plan, also, audit);
  }
}
let DIVINE_ON = false;

/* 从 Forge 报告尾部的 Mod List 表解析： [显示名] jar列|...|modid|版本| */
function parseModList(text){
  const out = [];
  const re = /\[([^\]]{1,60})\]\s*([^|\n]{1,90})\|([^|\n]{1,60})\|([^|\n]{1,40})\|/g;
  let m;
  while((m = re.exec(text)) !== null){
    out.push({ name:m[1].trim(), jar:m[2].trim(), id:m[3].trim(), ver:m[4].trim() });
  }
  return out;
}

function buildPlan(hit, cul, also, audit){
  const steps = [];
  if(cul) steps.push("先把 " + (cul.name || cul.id) + " 移出 mods 文件夹，一次只动这一个");
  if(hit) steps.push(...hit.g.steps);
  /* 同时命中其它成因时，先解决主因再回头看——顺序错了会来回折腾 */
  if(also && also.length){
    const names = also.map(h => h.g.name.trim()).join("、");
    steps.push("这份报告同时命中了「" + names + "」的特征。先按上面的步骤处理，" +
               "如果还在崩，再回来对着这几类逐个排查");
  }
  /* 实例体检的发现放在最后 —— 它们是"还没炸但迟早要炸"的，
     排在崩溃主因后面，不会让人以为先处理这个就能进游戏。 */
  if(audit && audit.ok && audit.hasIssue){
    if(audit.mixed && audit.mixed.length){
      steps.push("mods 文件夹里有 " + audit.mixed.length + " 个不属于 " + (audit.instanceLoader||"本实例加载器") +
                 " 的模组（" + audit.mixed.slice(0,3).map(m=>m.file).join("、") +
                 (audit.mixed.length>3 ? " 等" : "") + "），先把这些换成对应加载器的版本");
    }
    if(audit.dupes && audit.dupes.length){
      steps.push("mods 文件夹里有 " + audit.dupes.length + " 个模组装了多份（" +
                 audit.dupes.slice(0,2).map(d=>d.files[0]).join("、") +
                 (audit.dupes.length>2 ? " 等" : "") + "），重复的 mod id 会让加载器直接拒绝启动");
    }
    if(audit.suspect && audit.suspect.length){
      steps.push("另有 " + audit.suspect.length + " 个 jar 疑似别的加载器专用（读不到内部声明，标为疑似），需要你确认");
    }
  }
  if(!hit && !cul) steps.push("这份报告里没有可识别的错误特征，换一份崩溃记录再试");
  return steps;
}

/* ═══════════════════════════════════════════════════════════════
   推演浮层 · 方块人算卦演示
   ---------------------------------------------------------------
   ⚠️ 卦象数字是**随机**的（纯前端演出，用户明确要的占卜感）。
      但对话框里的每一句话都从真实诊断结果里取，**不会说错**——
      卦象只提供画面和节奏，结论永远来自崩溃分析内核。
   ═══════════════════════════════════════════════════════════════ */
let dvSkipFlag = false, dvRunning = false;

/* ── 意象词：每个八卦一句"象"的说法 ──
   这只是**体验文案**，不是卦辞，也不是诊断结论。
   写成数据而不是散在代码里，是为了能一眼看出哪些是编的。 */
const TRI_IMAGERY = {
  qian: '刚健自强，推动万物',
  dui:  '言语相悦，交涉往来',
  li:   '光明附丽，照见其形',
  zhen: '雷动而起，惊破沉寂',
  xun:  '风行无形，渗透渐入',
  kan:  '险陷相叠，深不可测',
  gen:  '止于其所，静而后动',
  kun:  '厚德载物，顺承包容'
};
/* 把卦象翻成一句象征（体验文案，界面会标注它不是结论） */
function guaSlogan(c){
  return c.upper.tri.name + '在上、' + c.lower.tri.name + '在下——' +
         TRI_IMAGERY[c.upper.tri.key] + '，' + TRI_IMAGERY[c.lower.tri.key] + '。';
}

/* 按错误大类挑措辞。同一类诊断说同一套话，不同类才换说法，
   这样玩家能从台词本身猜出"这是哪一类问题"。 */
const CAT_LINE = {
  'Mod':    '这个异常不是世界本身的问题，是外来的力量之间撞了。',
  '加载器': '连世界的门都没推开——问题出在装载这一层，还没进游戏。',
  '存档':   '出问题的不是世界里的东西，是这个世界的骨架本身。',
  '系统':   '检测到世界规则和当前运行环境没法完全对上。'
};
const CAT_TAIL = {
  'Mod':    '正在比对模组之间的版本和依赖……',
  '加载器': '正在检查启动器与核心的匹配……',
  '存档':   '正在核对世界文件的完整性……',
  '系统':   '正在核对 Java、内存与运行环境……'
};

/* 台词生成：全部依据真实诊断，不掺随机、不掺编造 */
function divineLines(ctx){
  const { hit, cul } = ctx;
  const cat = hit ? (hit.g.cat || "") : "";
  const L = [];
  L.push("检测到异常数据……");
  L.push(hit ? ("推演指向：" + (hit.g.title || hit.g.name)) : "正在推演异常来源……");

  if(cat && CAT_LINE[cat]) L.push(CAT_LINE[cat]);

  if(cul){
    const who = cul.name || cul.id;
    L.push("表面看到的异常未必是核心问题。");
    if(cul.mismatch === true){
      /* 必须点名是哪���——不然玩家看完不知道该动哪个文件 */
      L.push("它跟自己的版本号对不上：" + who + "，先把它挪出去。");
    }else if(cul.ev){
      L.push("但证据指向了它：" + who);
    }else{
      L.push("顺着日志往下看，锁定了它：" + who);
    }
  }else{
    L.push("日志没有点名任何模块。");
  }

  L.push(cat && CAT_TAIL[cat] ? CAT_TAIL[cat] : "正在检查 Mod、配置以及版本关系……");
  L.push(cul ? "已经找到问题来源。" : "暂时没能锁定具体来源。");
  return L;
}

/* 单行打字机 */
async function dvSay(text){
  const box = $("#dvLines");
  const row = document.createElement("div");
  row.className = "dv-line";
  row.innerHTML = '<span class="cu">»</span><span class="tx"></span><span class="cur"></span>';
  box.appendChild(row);
  const tx = row.querySelector(".tx");
  const cur = row.querySelector(".cur");
  for(let i = 1; i <= text.length; i++){
    if(dvSkipFlag){ tx.textContent = text; break; }
    tx.textContent = text.slice(0, i);
    await sleep(22);
  }
  cur.remove();
  await sleep(dvSkipFlag ? 0 : 340);
  while(box.children.length > 4) box.removeChild(box.firstChild);
}

/* 算式逐条亮出；sub 是另起一行的附图（六爻图） */
function dvStep(lbl, html, sub){
  const box = $("#dvMath");
  const el = document.createElement("div");
  el.className = "dv-step";
  el.innerHTML = '<span class="lbl">' + esc(lbl) + '</span>' + html;
  box.appendChild(el);
  if(sub){
    const s = document.createElement("div");
    s.className = "dv-sub";
    s.innerHTML = sub;
    box.appendChild(s);
    requestAnimationFrame(() => s.classList.add("show"));
  }
  requestAnimationFrame(() => el.classList.add("show"));
  return el;
}
/* 余数为 0 时，术数记作满数（0→8）；不写清楚玩家会以为算错了 */
function dvRemTxt(roll){
  return roll.remainder === 0
    ? (roll.dividend + ' ÷ ' + roll.divisor + ' 余 0 <span class="nm">（记满数 ' + roll.divisor + '）</span>')
    : (roll.dividend + ' ÷ ' + roll.divisor + ' 余 ' + roll.remainder);
}
function dvPause(ms){ return dvSkipFlag ? sleep(0) : sleep(ms); }

/* ── 数字滚动：从被除数一路滚到余数，制造"算出来"的感觉 ──
   注意这是**演出**。真实余数始终是 roll.remainder，滚动的只是中间帧。 */
async function dvRoll(roll, slot){
  const el = slot.querySelector(".rv");
  const start = roll.dividend;
  const end = roll.remainder;
  if(dvSkipFlag){ el.textContent = start; await sleep(0); return; }
  const steps = Math.min(26, Math.max(3, Math.abs(start - end)));
  for(let i = 0; i <= steps; i++){
    const v = Math.round(start + (end - start) * (i / steps));
    el.textContent = v;
    await sleep(Math.max(14, 260 / steps));
  }
  el.textContent = start;                 // 定格在被除数上
  await sleep(120);
}

/* 算式：先出现骨架，再让数字滚到位，最后补余数和卦符 */
function dvStepRoll(lbl, roll, trigram, extraCls){
  const box = $("#dvMath");
  const el = document.createElement("div");
  el.className = "dv-step";
  el.innerHTML =
    '<span class="lbl">' + esc(lbl) + '</span>' +
    '<span class="calc"><span class="rv">' + roll.dividend + '</span>' +
      ' ÷ ' + roll.divisor + ' 余 <span class="rr"></span></span>' +
    '<span class="arrow dv-hid">→</span>' +
    '<span class="sym dv-hid">' + trigram.sym + '</span>' +
    '<span class="gua dv-hid">' + trigram.name + '卦</span>' +
    '<span class="nm dv-hid">（' + trigram.nat + '）</span>';
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  return el;
}
/* 滚完数字后，逐个点亮箭头 / 卦符 / 卦名 */
async function dvReveal(el, roll){
  const rr = el.querySelector(".rr");
  rr.textContent = roll.remainder;
  rr.classList.add("dv-hid");
  requestAnimationFrame(() => rr.classList.remove("dv-hid"));
  await dvPause(240);
  if(roll.remainder === 0){
    el.insertAdjacentHTML("beforeend",
      ' <span class="nm dv-hid">（余 0 记满数 ' + roll.divisor + '）</span>');
  }
  await dvPause(320);
  el.querySelectorAll(".dv-hid").forEach(n => n.classList.remove("dv-hid"));
  await dvPause(160);
}


/* 六爻图：标记动爻 */
function dvYaoHtml(lines, moveIdx){
  const names = ["初","二","三","四","五","上"];
  const out = ['<div class="dv-lines">'];
  for(let i = 5; i >= 0; i--){                 // 视觉上爻在上
    const yang = !!lines[i];
    const bar = yang ? '<span></span>'
                     : '<span class="half"></span><span class="half"></span>';
    out.push('<div class="yao' + (i === moveIdx ? ' move' : '') + '">' +
             '<span class="yl">' + names[i] + '</span>' +
             '<span class="bar">' + bar + '</span></div>');
  }
  out.push('</div>');
  return out.join("");
}
/* 六爻逐条画出：上爻在最上，从上往下依次点亮 */
async function dvDrawYao(lines, moveIdx, holder){
  holder.innerHTML = dvYaoHtml(lines, moveIdx);
  const yaos = holder.querySelectorAll(".yao");
  for(const y of yaos){
    if(dvSkipFlag){ y.classList.add("drawn"); continue; }
    y.classList.add("drawn");
    uiTick();
    await sleep(165);
  }
  await dvPause(200);
}

/**
 * 完整推演演出。
 * @param ctx {hit, cul}  真实诊断结果 —— 台词全部由它生成
 * @returns Promise 演出结束（或被跳过）
 */
async function runDivine(ctx){
  if(dvRunning) return;
  dvRunning = true; dvSkipFlag = false;
  /* 不再有全屏浮层——演出就在右栏「算卦先生窗口」里播，
     左栏技术诊断同时在跑，两个世界互不遮挡。 */
  $("#dvLines").innerHTML = "";
  $("#dvMath").innerHTML = "";
  const g = $("#dvGua"); if(g) g.classList.remove("show");
  dvResetRail();
  setDvFigure("watch");

  const c = window.divine.cast();
  LAST_CAST = c;                      // 卦辞卡要用这卦，存起来

  /* ① 观察：有截图就说"正在看这张图"，没有就说"正在看报告"——别撒谎 */
  setDvTag("观察", true);
  dvSetStep("obs");
  await dvSay(SHOT ? "正在观察你放进来的这张崩溃截图。" : "正在观察这份崩溃报告。");
  await dvPause(500);
  await dvSay("让我看看异常是从哪儿冒出来的。");

  /* ② 上卦：数字滚到位再亮卦符 */
  setDvTag("上卦", true);
  dvSetStep("up");
  const up = c.upper;
  const elUp = dvStepRoll("上卦", up, up.tri);
  await dvRoll(up, elUp);
  await dvReveal(elUp, up);
  await dvPause(220);

  /* ③ 下卦 */
  setDvTag("下卦", true);
  dvSetStep("lo");
  const lo = c.lower;
  const elLo = dvStepRoll("下卦", lo, lo.tri);
  await dvRoll(lo, elLo);
  await dvReveal(elLo, lo);
  await dvPause(220);

  /* ④ 本卦：六爻逐条画出，然后卦名才出现（这是全场高潮） */
  setDvTag("本卦", true);
  dvSetStep("ben");
  const box = $("#dvMath");
  const stepBen = document.createElement("div");
  stepBen.className = "dv-step";
  stepBen.innerHTML = '<span class="lbl">本卦</span>' +
    '<span class="gua dv-hid">' + c.ben.name + '</span>' +
    '<span class="ord dv-hid">第 ' + c.ben.order + ' 卦</span>';
  box.appendChild(stepBen);
  requestAnimationFrame(() => stepBen.classList.add("show"));
  const subBen = document.createElement("div");
  subBen.className = "dv-sub";
  box.appendChild(subBen);
  requestAnimationFrame(() => subBen.classList.add("show"));
  $("#dvChar").classList.add("focus");
  await dvDrawYao(c.ben.lines, c.move.idx, subBen);
  stepBen.querySelectorAll(".dv-hid").forEach(n => n.classList.remove("dv-hid"));
  uiTick();
  await dvPause(300);
  $("#dvChar").classList.remove("focus");

  /* ⑤ 分析：台词全部来自真实诊断 */
  setDvTag("分析", true);
  const lines = divineLines(ctx);
  await dvSay(lines[1]);
  if(lines[2]){ await dvSay(lines[2]); }

  /* ⑥ 动爻 */
  setDvTag("动爻", true);
  dvSetStep("mv");
  const elMv = dvStepRoll("动爻", c.move, { sym:'', name:c.move.posName + '爻动', nat:'' });
  await dvRoll(c.move, elMv);
  await dvReveal(elMv, c.move);
  await dvPause(200);

  /* ⑦ 变卦 */
  setDvTag("变卦", true);
  dvSetStep("bian");
  const stepBian = document.createElement("div");
  stepBian.className = "dv-step";
  stepBian.innerHTML = '<span class="lbl">变卦</span>' +
    '<span class="gua dv-hid">' + c.bian.name + '</span>' +
    '<span class="ord dv-hid">第 ' + c.bian.order + ' 卦</span>';
  box.appendChild(stepBian);
  requestAnimationFrame(() => stepBian.classList.add("show"));
  const subBian = document.createElement("div");
  subBian.className = "dv-sub";
  box.appendChild(subBian);
  requestAnimationFrame(() => subBian.classList.add("show"));
  await dvDrawYao(c.bian.lines, c.move.idx, subBian);
  stepBian.querySelectorAll(".dv-hid").forEach(n => n.classList.remove("dv-hid"));
  await dvPause(240);

  /* ⑧ 收尾台词：全部来自真实诊断 */
  setDvTag("解释", true);
  dvSetStep("ex");
  for(let i = (lines[2] ? 3 : 2); i < lines.length; i++) await dvSay(lines[i]);

  /* ⑨ 卦辞定格 */
  showGuaCard(c);
  setDvFigure("done");
  setDvTag("卦辞已出", true);
  await dvPause(500);

  dvRunning = false;
}

/** 卦辞卡：推演结束后定格在右栏。
 *  必须写明"不是诊断结论"——玩家很容易把卦当成答案。 */
function showGuaCard(c){
  $("#gName").textContent = c.ben.name;
  $("#gOrd").textContent  = "第 " + c.ben.order + " 卦";
  $("#gSub").innerHTML =
    "上 " + esc(c.upper.tri.sym) + " " + esc(c.upper.tri.name) + "（" + esc(c.upper.tri.nat) + "）" +
    " · 下 " + esc(c.lower.tri.sym) + " " + esc(c.lower.tri.name) + "（" + esc(c.lower.tri.nat) + "）<br>" +
    esc(c.move.posName) + "爻动 → 变 " + esc(c.bian.name) + "（第 " + c.bian.order + " 卦）";
  $("#gSlogan").textContent = guaSlogan(c);
  const g = $("#dvGua");
  if(g) g.classList.add("show");
}



function renderResult(hit, cul, f, plan, also, audit){
  const el = $("#resBody");
  const tier = hit ? tierOf(hit.g) : TIER.common;
  const en   = hit ? (hit.g.en || tier.en) : "NO MATCH";
  const cn   = hit ? hit.g.title : "这份报告里没有我认识的问题特征";
  const desc = hit ? hit.g.txt : "";
  const steps = plan.length ? plan : ["没有可生成的修复步骤"];

  // 错误来源：优先元凶，其次报告本身
  const evLine = findEvidenceLine(lastReport, cul);

  /* 右栏被压到 35%，只显示用户点名要的五项：
       错误类型 / Mod 名称 / 文件路径 / 错误位置 / 打开位置按钮
     修复方案降级成默认收起——不是砍掉，是不让它挤掉上面五项。
     「说明 / 判定依据 / 数据来源」这类过程信息直接去掉，要看原始日志用底部日志坞。 */
  const rows = [];
  rows.push(`<div class="mini-row"><span class="k">错误类型</span>
    <span class="v"><span class="badge ${tier.cls}"><b>${tier.name}</b><span>${tier.en}</span></span>
    <span class="cn" style="display:block;margin-top:5px">${esc(cn)}</span></span></div>`);
  /* 同时命中其它成因。藏起来会让玩家以为只有一个原因，改完主因还在崩就不知道该看哪。 */
  if(also && also.length){
    rows.push(`<div class="mini-row"><span class="k">同时命中</span>
      <span class="v"><span style="color:var(--txt-faint);font-size:11px;line-height:1.5">${
        also.map(h => esc(h.g.name.trim()) + `<span style="font-family:var(--mono);font-size:10px;color:var(--txt-faint)"> ${esc(h.g.en||'')}</span> · 命中 ${h.m.length} 条特征`).join("<br>")
      }</span>
      <span style="display:block;margin-top:4px;color:var(--txt-faint);font-size:10.5px">先按上面主因处理，没解决再逐个排查</span></span></div>`);
  }

  /* 隔离之后的状态面板。
     隔离完 App 自己的任务就完成了 —— 剩下的交给玩家：
     打开文件夹看一眼，确认不要了就删掉整个文件夹（或者直接点这儿的按钮丢回收站）。 */
  const q = LAST_QUARANTINE;
  if(q && q.dir){
    rows.push(`<div class="mini-row"><span class="k">已隔离<br><span style="font-size:9.5px;color:var(--txt-faint);font-weight:400">QUARANTINE</span></span>
      <span class="v"><span class="cn">${q.moved.length} 个文件已经移出 mods，放在
        <span class="mono-sm">${esc(q.dir.split(/[\\/]/).pop())}</span> 文件夹里（mods 的上一层）。<br>
        mods 目录现在少了这些文件，重新开游戏就不会再加载它们。</span>
        <span class="btnrow" style="margin-top:7px">
          <button class="mini pri" id="btnTrashQ" title="把整个文件夹丢进回收站（可从回收站恢复）">删掉整个文件夹</button>
          <button class="mini" id="btnOpenQ">打开看看</button>
          <button class="mini" id="btnRestore">全部还原</button>
        </span>
        <span style="display:block;margin-top:4px;color:var(--txt-faint);font-size:10.5px">
          删掉的是回收站不是硬删除，弄错了还能捞回来。</span></span></div>`);
  }

  /* 实例体检：直接扫 mods 目录的结果。
     单独一栏而不是塞进「错误类型」，因为它不是从报告推出来的，
     是直接看文件夹 —— 玩家会当成"另一回事"，混在一起会误解优先级。

     ⚠️ 2026-10-01 改：原来这栏是纯文本，玩家看到"3 个模组混装"却点不到任何一个，
     只能自己去文件夹里一个个找。现在每一条都带「定位」按钮。
     另外加了「重新体检」——玩家要去 Explorer 删文件，删完回来必须能重扫，
     否则 App 永远停在旧快照，看不到剩下那些错的。 */
  if(audit && audit.ok){
    const L = [];
    const item = (f) => `<span style="color:var(--txt-faint)">${esc(f)}</span>` +
      ` <button class="mini" title="在资源管理器里定位并选中这个文件" ` +
      `style="padding:1px 6px;font-size:10px;margin-left:4px" data-reveal="${esc(f)}">定位</button>`;
    const badFiles = [];

    /* 哪些模组移走后会从整合包里消失（没装能用的那版）。
       单列一块会刷屏 —— 玩家实例里 7 个混装有 5 个都属于这种，
       所以改成**行内标注**：混装那一行后面直接补一句。 */
    const orphSet = new Set();
    (audit.orphans || []).forEach(o => o.files.forEach(f => orphSet.add(f)));
    const orphNote = f => orphSet.has(f)
      ? `<br><span style="color:var(--txt-faint);font-size:10px">　　移走后这个模组会从整合包里消失，` +
        `得装一个能用的 ${esc(audit.instanceLoader || "")} 版本回来</span>`
      : '';

    if(audit.mixed && audit.mixed.length){
      L.push(`<div style="color:var(--warn,#e0a34a);margin-bottom:4px">⚠ 混装 · ${audit.mixed.length} 个模组不能在 ${esc(audit.instanceLoader||"本实例加载器")} 上运行</div>`);
      L.push(audit.mixed.map(m => {
        badFiles.push(m.file);
        return item(m.file) + `<span style="color:var(--warn,#e0a34a);font-size:10px"> ${esc(m.reason)}</span>` + orphNote(m.file);
      }).join("<br>"));
    }
    if(audit.suspect && audit.suspect.length){
      L.push(`<div style="color:var(--warn,#e0a34a);margin:6px 0 4px">? 疑似混装 · ${audit.suspect.length} 个（读不到内部声明文件，把握不大）</div>`);
      L.push(audit.suspect.map(m => { badFiles.push(m.file); return item(m.file) + orphNote(m.file); }).join("<br>"));
    }
    /* 跨加载器的"重复"（同一模组的 fabric 版 + neoforge 版）不是真的重复 ——
       在 Forge 实例里这两版**都**是错的，都会被移走，不存在"留一版"这回事。
       行内的 orphNote 已经把"移走后模组会消失"说清楚了。 */
    const orphFiles = new Set();
    (audit.orphans || []).forEach(o => o.files.forEach(f => orphFiles.add(f)));
    if(audit.dupes && audit.dupes.length){
      const real = audit.dupes.filter(d => !d.files.every(f => orphFiles.has(f)));
      if(real.length){
        L.push(`<div style="color:var(--warn,#e0a34a);margin:6px 0 4px">⚠ 重复模组 · ${real.length} 组（同一个模组装了两份，加载器会因为 mod id 重复直接拒绝启动，保留新的删旧的）</div>`);
        L.push(real.map(d => {
          const keep = pickNewer(d.files);
          d.files.forEach(f => { if (f !== keep) badFiles.push(f); });
          return d.files.map(f => item(f) + (f === keep
            ? `<span style="color:#6fbf6f;font-size:10px"> ← 留这版（${mtimeOf(f)}）</span>`
            : `<span style="color:var(--warn,#e0a34a);font-size:10px"> ← 删这版（${mtimeOf(f)}）</span>`)).join("　+　");
        }).join("<br>"));
      }
    }

    /* 「整组会被移走」预警。
       一份 mod 在整合包里常有多加载器版本（CurseForge 把 -fabric-/-forge-/
       -neoforge- 都下下来）。在 Forge 实例里这些"别的加载器版本"全都会被判成
       混装要移走；如果**一个都不剩**，隔离完这个模组就从整合包里彻底没了 ——
       而玩家要的是"换成能用的那版"，不是"把这个模组删了"。
       玩家实例里就撞上了：BiomesOPlenty 装了 fabric + neoforge 两版，没有 forge 版。 */
    if(audit.orphans && audit.orphans.length){
      L.push(`<div style="color:var(--warn,#e0a34a);margin:8px 0 4px">⚠⚠ 这 ${audit.orphans.length} 个模组移走后会从整合包里消失</div>`);
      L.push(audit.orphans.map(o =>
        o.files.map(esc).join("　+　") +
        `<br><span style="color:var(--txt-faint);font-size:10px">` +
        `　　你现在没装能用的 ${esc(audit.instanceLoader || "本加载器")} 版本。` +
        `移走只是腾地方，得去装一个能用的版本回来才是真的修好。</span>`
      ).join("<br>"));
    }

    if(L.length){
      rows.push(`<div class="mini-row"><span class="k">实例体检<br><span style="font-size:9.5px;color:var(--txt-faint);font-weight:400">MODS 目录</span></span>
        <span class="v"><span style="font-size:11px;line-height:1.9;word-break:break-all">${L.join("")}</span>
        <span style="display:block;margin-top:6px;color:var(--txt-faint);font-size:10.5px;line-height:1.6">
          崩溃报告只说第一个撞上的问题。这些是直接扫 mods 目录发现的。</span>
        <span class="btnrow" style="margin-top:7px">
          <button class="mini pri" id="btnQuarantine" title="把这 ${badFiles.length} 个文件移出 mods，放进一个文件夹">隔离这 ${badFiles.length} 个文件</button>
          <button class="mini" id="btnReaudit">重新体检</button>
        </span></span></div>`);
      LAST_AUDIT_BAD = badFiles;
    }else{
      rows.push(`<div class="mini-row"><span class="k">实例体检<br><span style="font-size:9.5px;color:var(--txt-faint);font-weight:400">MODS 目录</span></span>
        <span class="v cn">已扫 ${audit.jarCount} 个 jar，没有混装或重复模组
          <span class="btnrow" style="margin-top:6px">
            <button class="mini" id="btnReaudit">重新体检</button>
          </span></span></div>`);
      LAST_AUDIT_BAD = [];
    }
  }
  rows.push(`<div class="mini-row"><span class="k">Mod 名称</span><span class="v cn">${
    cul ? esc(cul.name || cul.id) + (cul.id && cul.name ? `<span style="color:var(--txt-faint);font-family:var(--mono);font-size:10.5px;display:block;margin-top:2px">${esc(cul.id)}</span>` : '')
       : '未点名具体模块'}</span></div>`);
  rows.push(`<div class="mini-row"><span class="k">文件路径</span><span class="v mono-sm">${
    cul && cul.file ? esc(cul.file) + (cul.inQuarantine ? '<span style="display:block;margin-top:3px;color:var(--txt-faint)">这个文件已经被隔离到「方块智算-待处理」里了，不在 mods 里</span>' : '')
    : (cul && (cul.jarPath || cul.jar)
        ? esc(cul.jarPath || cul.jar) + (cul.jar && cul.jarPath ? '（未在本机 mods 目录定位到）' : '')
        : esc(f.instance || f.file || '拖入文件'))}</span></div>`);
  rows.push(`<div class="mini-row"><span class="k">错误位置</span><span class="v mono-sm">${
    evLine.n ? `报告第 ${evLine.n} 行` : '报告里没有可定位的特征行'}</span></div>`);
  /* 版本对比。
     ⚠️ 2026-10-01 修：原来显示的是 jarVer（模组**自己的**版本）跟 gameVer 比 ——
     那根本不是一类东西。玩家看到的是"这个 jar 标称 ?，你的游戏是 1.21.11"：
       ① "?" 是因为 jarVer 靠 `-X.Y.Z-Forge` 这种连字符命名去猜，
          而真实文件名是 `Xaeros_Minimap_1.19.4_Forge_1.13.jar`（下划线），猜不到
       ② 就算猜到了，拿模组版本 1.19.4 去比游戏版本 1.21.11 也是错的
     报告里 FML 格式其实**已经写明了**该比什么：
          Failure message: Mod xaerominimap requires minecraft 1.13.2
          Currently, minecraft is 1.21.11
     所以优先显示"要求 MC X" vs "你的 MC Y"，这个才是玩家要的对比。 */
  if(cul && cul.mismatch === true){
    const need = cul.needMC, now = cul.gameVer;
    let txt;
    if(need && now) txt = `这个模组要求 MC ${esc(need)}，你的游戏是 ${esc(now)}`;
    else if(need)     txt = `这个模组要求 MC ${esc(need)}`;
    else if(cul.modVer && now) txt = `这个模组版本 ${esc(cul.modVer)}，你的游戏是 ${esc(now)}（模组版本和游戏版本不是一回事，请以模组主页为准）`;
    else               txt = '这个模组的版本和你的游戏对不上';
    rows.push(`<div class="mini-row"><span class="k">版本</span><span class="v warn">${txt}</span></div>`);
  }
  /* 「已解决」出口：crash-reports 是历史档案，修好了文件也不会自己消失。
     没有这个出口，用户修好了再打开还是同一份旧报告，界面永远停在 READY。 */
  if(f && f.path){
    rows.push(`<div class="mini-row" style="border-bottom:0"><span class="k">处理状态</span>
      <span class="v"><button class="mini ok" id="btnSolved">✓ 这个问题已解决</button>
      <span style="display:block;margin-top:5px;color:var(--txt-faint);font-size:10.5px;line-height:1.55">
        这份报告是 ${esc(agoOf(f.mtime))}留下的。标记后它不再算作「当前崩溃」；<br>
        同一处再崩一次会重新出现。</span></span></div>`);
  }
  /* 元凶文件的按钮。
     ⚠️ 2026-10-01 修：原来条件是 `cul && cul.file`，而 cul.file 取决于
     locateModFile 有没有搜到那个 jar。玩家把问题模组删掉/隔离之后，
     搜不到了 → **按钮整个消失**。文件没了按钮也没了，
     玩家看到的现象是"文件位置打不开" —— 其实是静默消失，读起来跟坏了一样。
     现在：只要点名出了模组，按钮就在。搜到了就定位到具体文件；
     搜不到就退一步打开 mods 文件夹（玩家需要往里放回正确的版本）。 */
  rows.push(`<div class="mini-row" style="border-bottom:0"><span class="k"></span><span class="btnrow" style="margin:2px 0 0">
      ${evLine.n?`<button class="mini pri" id="btnJump">打开错误位置 · LINE ${evLine.n}</button>`:''}
      ${cul ? (cul.file
          ? `<button class="mini" id="btnOpenJar">${cul.inQuarantine?'在隔离夹中显示':'在文件夹中显示'}</button>`
          : `<button class="mini" id="btnOpenMods">那个文件已经不在了 · 打开 mods 文件夹</button>`)
        : ''}
      <button class="mini" id="btnOpenRep">打开报告</button>
    </span>
    ${cul && !cul.file
      ? '<span style="display:block;margin-top:5px;color:var(--txt-faint);font-size:10.5px;line-height:1.55">' +
        '报告里点名的这个 jar 在本机找不到 —— 你多半已经把它删了或者隔离了。<br>' +
        '要修好这个崩溃，得把<b>对应加载器的正确版本</b>放回 mods 文件夹。</span>'
      : ''}
  </div>`);

  el.innerHTML = `
    <div class="mini-card">${rows.join("")}</div>
    <div class="mini-fix" id="fxBox">
      <div class="fx-hd" id="fxHd">修复建议 · FIX PLAN<span class="more"></span></div>
      <div class="fx-body"><ol class="fix">${steps.map(s=>"<li>"+esc(s)+"</li>").join("")}</ol></div>
    </div>
    <button class="again" id="btnAgain">返 回 · BACK</button>`;

  const fx = $("#fxHd");
  if(fx) fx.onclick = () => $("#fxBox").classList.toggle("open");

  /* 打开错误位置 → 拉代码片段并高亮那一行 */
  const bj = $("#btnJump");
  if(bj) bj.onclick = async () => {
    const box = $("#codeBox");
    box.textContent = "正在载入报告片段…";
    $("#dockTag").textContent = "LOADING";
    /* ⚠️ 2026-10-01 修：日志坞默认是**折叠**的（点标题栏才展开），
       而这里原来加载完片段就把 dockTag 改成 "LINE 60" 收工，从没展开过它。
       结果是片段确实读到了、渲染了，但塞在一个看不见的面板里 ——
       玩家点一下"打开错误位置"，屏幕上什么变化都没有，只觉得"打不开"。
       加载完必须把坞展开，否则等于没做。 */
    const dock = $("#dock");
    if(dock) dock.classList.add("open");
    const sn = await window.guaguo.snippet({ path:f.path, line:evLine.n, before:7, after:7 });
    if(!sn.ok){
      box.innerHTML = '<div class="empty">读取失败：' + esc(sn.error||"未知错误") + "</div>";
      $("#dockTag").textContent = "ERROR"; return;
    }
    box.innerHTML = sn.rows.map((t,i)=>{
      const no = sn.from + i, hit = no === sn.line;
      return `<div class="ln ${hit?'hit':''}"><span class="no">${no}</span><span class="tx">${esc(t)}</span></div>`;
    }).join("");
    box.scrollTop = Math.max(0, (evLine.n - sn.from - 2) * 18);
    $("#dockTag").textContent = "LINE " + evLine.n;
  };
  /* 文件已经不在了时的退路：把玩家送到 mods 文件夹，
     他需要往里放回对应加载器的正确版本。 */
  const bom = $("#btnOpenMods");
  if(bom) bom.onclick = async () => {
    const r = await window.guaguo.revealMods(curModsDir());
    if(!r.ok) toast(r.error || "打不开");
  };

  const bo = $("#btnOpenJar");
  if(bo) bo.onclick = async () => {
    /* ⚠️ 2026-10-01 修：cul.file 是**分析那一刻**解析出来的路径快照。
       玩家把那个 jar 删掉之后，这个路径就失效了 —— 原来点击完全没反应
       （shell.showItemInFolder 对不存在的路径静默无反应，不抛异常）。
       现在带 fallbackDir：文件不在了自动退回打开 mods 文件夹。 */
    const r = await window.guaguo.reveal({ path: cul.file, fallbackDir: curModsDir() });
    if(!r.ok) toast(r.error || "打不开");
    else if(r.shown === 'dir') toast(r.error, 4200);
  };
  const br = $("#btnOpenRep"); if(br) br.onclick = () => window.guaguo.openPath(f.path);

  /* 实例体检：每一条的「定位」按钮。
     用事件委托而不是逐个绑 onclick —— 重新体检会整块重渲染，
     逐个绑的回调会随旧 DOM 一起丢掉，这正是原来"点一次之后就没反应"的成因。 */
  el.querySelectorAll('[data-reveal]').forEach(b => {
    b.onclick = async () => {
      const r = await window.guaguo.reveal({ path: joinMods(b.getAttribute('data-reveal')), fallbackDir: curModsDir() });
      if(!r.ok) toast(r.error || "打不开");
      else if(r.shown === 'dir') toast(r.error, 4200);
    };
  });
  const bm = $("#btnOpenModsDir");
  if(bm) bm.onclick = async () => {
    const r = await window.guaguo.revealMods(curModsDir());
    if(!r.ok) toast(r.error || "打不开");
  };

  /* ── 隔离：把有问题的文件移出 mods，放进一个文件夹 ──
     这是玩家提的需求：「把有问题的文件放进新建的文件夹，一键删掉这个文件夹」。
     比"复制筛选词再粘到搜索框"直观得多，不用动脑子也不用比对文件名。
     隔离夹放在**实例根目录**而不是 mods 里 —— Forge 不递归扫 mods 子目录，
     放里面可能让加载器当成非法模组（详见 main.js quarantine-mods 的注释）。 */
  const bq = $("#btnQuarantine");
  if(bq) bq.onclick = async () => {
    const files = LAST_AUDIT_BAD || [];
    if(!files.length){ toast("没有要隔离的文件"); return; }
    const first = files[0];
    /* 隔离前的二次确认里必须点明"整个模组会消失"的那几个。
       这是多模组场景下最容易被忽略的事：mods 里只装了一版而且那版还是
       别的加载器的，移走之后整合包里就彻底没这个模组了。
       移之前说清楚，别等移完才发现。 */
    const orph = ((LAST_RESULT && LAST_RESULT.audit) || {}).orphans || [];
    const warnBlock = orph.length
      ? '\n\n★ 其中 ' + orph.length + ' 个模组移走后，会从整合包里彻底消失' +
        '（你现在没装能用的 ' + ((LAST_RESULT.audit || {}).instanceLoader || '') + ' 版本）：\n' +
        orph.slice(0, 4).map(o => '    ' + o.files[0] + (o.files.length > 1 ? ' 等 ' + o.files.length + ' 个' : '')).join('\n') +
        (orph.length > 4 ? '\n    …还有 ' + (orph.length - 4) + ' 个' : '') +
        '\n  移走只是腾地方，之后得去装能用的版本回来。'
      : '';
    if(!confirm(
      '把 ' + files.length + ' 个有问题的模组移出 mods 文件夹：\n\n' +
      files.slice(0, 8).map(f => '  · ' + f).join('\n') +
      (files.length > 8 ? '\n  …还有 ' + (files.length - 8) + ' 个' : '') +
      '\n\n它们会被移到实例根目录的「方块智算-待处理」文件夹里，\n' +
      '随时可以点「全部还原」搬回来。' + warnBlock + '\n\n继续？'
    )) return;
    bq.disabled = true; bq.textContent = "正在隔离…";
    try{
      const r = await window.guaguo.quarantine({
        modsDir: curModsDir(),
        instance: (LAST_RESULT && LAST_RESULT.audit || {}).instance,
        files,
        reasons: buildReasons(LAST_RESULT && LAST_RESULT.audit),
      });
      if(!r.ok && !r.moved){ toast("隔离失败：" + (r.error || "")); return; }
      LAST_QUARANTINE = { dir: r.dir, moved: r.moved || [], skipped: r.skipped || [], failed: r.failed || [] };
      await reaudit(true);
      await window.guaguo.revealMods(LAST_QUARANTINE.dir);
      const n = LAST_QUARANTINE.moved.length;
      const extra = [];
      if(LAST_QUARANTINE.skipped.length) extra.push(LAST_QUARANTINE.skipped.length + ' 个没动');
      if(LAST_QUARANTINE.failed.length) extra.push(LAST_QUARANTINE.failed.length + ' 个失败');
      toast("已移出 " + n + " 个文件" + (extra.length ? '（' + extra.join('，') + '）' : '') +
            '，文件夹已经打开。看一眼没问题就点「删掉整个文件夹」', 6000);
    } finally { bq.disabled = false; bq.textContent = "隔离这 " + files.length + " 个文件"; }
  };

  /* 删掉整个隔离夹 —— 丢回收站，不是硬删 */
  const btq = $("#btnTrashQ");
  if(btq) btq.onclick = async () => {
    if(!LAST_QUARANTINE || !LAST_QUARANTINE.dir) return;
    if(!confirm('把「' + LAST_QUARANTINE.dir.split(/[\\/]/).pop() + '」整个丢进回收站？\n\n' +
                '回收站里还能捞回来。')) return;
    const r = await window.guaguo.trashFolder(LAST_QUARANTINE.dir);
    if(!r.ok){ toast("删除失败：" + (r.error || "")); return; }
    LAST_QUARANTINE = null;
    await reaudit(true);
    toast("已删掉。mods 目录现在是干净的，可以再开游戏试试", 4500);
  };

  const boq = $("#btnOpenQ");
  if(boq) boq.onclick = async () => {
    const r = await window.guaguo.revealMods(LAST_QUARANTINE && LAST_QUARANTINE.dir);
    if(!r.ok) toast(r.error || "打不开");
  };

  const brs = $("#btnRestore");
  if(brs) brs.onclick = async () => {
    if(!LAST_QUARANTINE || !LAST_QUARANTINE.dir) return;
    if(!confirm('把隔离夹里的文件都搬回 mods 文件夹？')) return;
    brs.disabled = true;
    try{
      const r = await window.guaguo.restore({ dir: LAST_QUARANTINE.dir, modsDir: curModsDir() });
      if(!r.ok){ toast("还原失败：" + (r.error || "")); return; }
      const msg = '已还原 ' + r.back.length + ' 个文件' +
        (r.fail.length ? '，' + r.fail.length + ' 个没搬（mods 里有同名）' : '') +
        (r.cleaned ? '，空的隔离夹也清掉了' : '');
      LAST_QUARANTINE = null;
      await reaudit(true);
      toast(msg, 4500);
    } finally { brs.disabled = false; }
  };

  /* 「重新体检」：玩家要去 Explorer 删文件，删完必须能重扫。
     不重扫的话 App 永远停在旧快照，看不到剩下那几个错的 —— 那等于体检白做。 */
  const ba = $("#btnReaudit");
  if(ba) ba.onclick = async () => {
    ba.disabled = true; const old = ba.textContent; ba.textContent = "正在重扫…";
    try{
      await reaudit();
    }finally{
      ba.disabled = false; ba.textContent = old;
    }
  };
  /* 「返回」只把诊断过程栏收回待机，保留已生成的报告供查阅 */
  $("#btnAgain").onclick = () => { resetScan(); toast("已回到待机，报告保留在右侧"); };

  /* 「已解决」→ 记进清单 → 重新扫描：
     还有下一份就留着等用户点，一份不剩就自然回到「没问题」。 */
  const bs = $("#btnSolved");
  if(bs) bs.onclick = async () => {
    bs.disabled = true; bs.textContent = "正在处理…";
    try{
      await window.guaguo.solvedAdd({
        path: f.path, mtime: f.mtime, size: f.size,
        file: f.file || "", instance: f.instance || ""
      });
    }catch(e){ /* 写不进去也不能崩界面 */ }
    await refresh();
    clearResult(); resetScan(); dvIdle();
    if(CURRENT){
      toast("已标记解决 · 还剩 " + REPORTS.length + " 份待处理：" + (CURRENT.instance || CURRENT.file));
    }else{
      toast("已标记解决 · 当前没有待处理的崩溃了");
    }
  };

  el.hidden = false;
  $("#resIdle").hidden = true;
  $("#hStage").textContent = "已完成";
  /* 诊断过程收成一条，把左栏空间让给结果；点标题可再展开 */
  $("#scan").classList.remove("running");
  $("#scan").classList.add("done");
  const more = $("#foldMore");
  if(more) more.textContent = "5 阶段 · " + document.querySelectorAll("#dlog li").length +
                              " 条记录 · 点此展开";
  /* 诊断过程收成一条后，把左栏滚到「技术诊断」标题处——
     滚到底会让人以为没出错（先看到的是证据和数据来源）。 */
  const body = document.querySelector(".col-tech .colbody");
  const res  = document.getElementById("result");
  if(body && res){
    const top = res.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    body.scrollTop = Math.max(0, top - 6);
  }
  $("#dockTag").textContent = evLine.n ? ("LINE " + evLine.n + " 待载入") : "NO LINE";
  el.scrollTop = 0;

  // 验证用：?jump=1 时自动点一次"打开错误位置"，把原文加载进底部日志坞
  if(/[?&]jump=1/.test(location.search) && bj) setTimeout(() => bj.click(), 500);
}

/* 在报告原文里找证据所在行号 */
function findEvidenceLine(text, cul){
  if(!text || !cul) return { n:0 };
  const keys = [];
  if(cul.ev) keys.push(cul.ev.slice(0,60));
  if(cul.id) keys.push(cul.id);
  const lines = text.split(/\r?\n/);
  for(const k of keys){
    if(!k || k.length < 6) continue;
    for(let i=0;i<lines.length;i++){
      if(lines[i].toLowerCase().includes(k.toLowerCase().slice(0,40))) return { n:i+1 };
    }
  }
  // 退一步：找 Description 行
  for(let i=0;i<Math.min(lines.length,80);i++){
    if(/^Description:/.test(lines[i])) return { n:i+1 };
  }
  return { n:0 };
}

/* ═══════════════ 诊断内核（28 卦关键词匹配，实现在 match-gua.js） ═══════════════
   ⚠️ 这里**只做转发**，不自己写匹配逻辑。
      renderer 开了 contextIsolation 不能 require，只能把 match-gua.js 当普通
      <script> 引进来；测试那边是 require 同一份文件。
      这样测试跑的就是产品真正在用的那段代码 —— 以前"测试里复刻一份"的写法
      必然漂移，测试全绿也不代表真机全绿。

   返回值：命中数组（按强度降序），不是单个。
      一份日志同时点多个卦是常态（缺前置必然连带加载器异常），
      只给 top1 会让玩家以为只有一种原因。 */
function diagnose(text){
  /* 裸标识符而不是 window.MatchGua：match-gua.js 是普通 <script>，
     挂的是全局；而 test-extreme.js 用 new Function 把它当参数注进沙箱，
     那里没有 window。typeof 对未声明标识符不抛错，两边都安全。 */
  return (typeof MatchGua !== 'undefined') ? MatchGua.diagnose(text, GUA) : null;
}

/* 点名模块：只认硬证据，宁可点不出也不乱点名。
   ⚠️ 2026-10-01 补了第 0 种格式 —— Forge 模组加载失败标准报告。
      之前只有 Mixin / Suspected Mods / from mod|Mod ID 三种，
      结果玩家实测那份报告里三样都没有，模组名和 jar 路径全丢：
        -- MOD xaerominimap --
            Mod File: ...\mods\[Xaero的小地图] Xaeros_Minimap_1.19.4_Forge_1.13.jar
            Failure message: Mod xaerominimap requires minecraft 1.13.2
      这套格式是 Forge 加载阶段失败的**标准**输出，比 Suspected Mods 常见得多。 */
const NOT_A_MOD = /^(minecraft|forge|neoforge|fabricloader|fabric|fabric[-_]?api|java|mixin|modlauncher|securejarhandler|fmlloader|bootstrap)$/i;
function findCulprit(text){
  if(!text) return null;
  const t = String(text);
  let m, hit = null;

/* ── 第 0 种：Forge 栈帧里的 TRANSFORMER/<modid>@<ver>/ ──
     这是 Forge 崩溃报告里**最硬**的元凶信号：栈帧自己标了类属于哪个模组。
         at TRANSFORMER/puppet_bosses@1.0.0/net.lichaohong.puppetbosses...PuppetGuardRenderer
            at TRANSFORMER/geckolib@5.4.5/software.bernie.geckolib.cache.BakedAnimationCache
            at TRANSFORMER/minecraft@1.21.11/net.minecraft.client.renderer.LevelRenderer
     取"第一个不是框架/库的"。geckolib 是渲染库、minecraft 是本体，都排掉。

     ⚠️ 2026-10-07 踩了两次坑，都记在这：
       ① 先试的"从 ~[xxx.jar] 里找第一个不像库的"。结果 geckolib /
          forge-...-client / client-...-srg 全被当成了元凶 —— 因为剥完版本号
          剩下的名字跟黑名单对不上（geckolib-forge-1.21.11 不等于 geckolib）。
       ② 中间还给正则加了 (?!!) 想排除感叹号，结果 Forge 报告的标准格式
          **就是** ~[xxx.jar!/:版本]，等于把唯一正确的线索自己排掉了。
     栈帧里的 modid 是 Forge 自己给的，不用猜。 */
  const FRAME_MOD = /\bat\s+(?:TRANSFORMER|SECURE-BOOTSTRAP|FML)\/([A-Za-z0-9_.+\-]+)@[\d.]+\//g;
  const LIB_ID = /^(minecraft|forge|neoforge|fabric|fabricloader|fmlloader|fmlcore|fml_|modlauncher|coremods|bootstrap|bootstraplauncher|securemodules|securejar|securejarhandler|javafmllanguage|lowcodelanguage|eventbus|mixin|gson|log4j|slf4j|netty|fastutil|datafixerupper|brigadier|authlib|guava|oshi|joml|trove4j|jopt|xml|commons-lang3|jna|jinput|soundsystem|paulscode|lwjgl|glfw|stb|openal|zstd|llvm|nativeimage|svm|cpu|graal|truffle|polyglot|geckolib|geckolib-forge|client|server|srg|mcp|minecraft-merged)$/i;
  let fm;
  while((fm = FRAME_MOD.exec(t)) !== null){
    /* 栈帧里给的是**全限定名**：com.google.gson / net.minecraftforge.forge /
       cpw.mods.modlauncher。黑名单里存的是短名（gson / forge / modlauncher），
       直接比对一个都拦不住 —— 得先剥掉包名前缀。 */
    const raw = fm[1];
    const lastSeg = raw.split('.').pop();
    if(LIB_ID.test(raw) || LIB_ID.test(lastSeg)) continue;
    const ls = t.lastIndexOf('\n', fm.index) + 1;
    const le = t.indexOf('\n', fm.index);
    hit = { id: lastSeg, fullId: raw,
            ev: t.slice(ls, le < 0 ? undefined : le).trim().slice(0, 150), from: 'frame' };
    break;
  }

  /* ── 第 1 种：FML 模组加载失败报告自带的 -- MOD x -- 块 ──
     自带 Mod File 绝对路径，模组名和文件一步到位。 */
  if(!hit){
    m = t.match(/^-- MOD ([A-Za-z0-9_.\-]{2,}) --$/m);
    if(m && !NOT_A_MOD.test(m[1])) hit = { id: m[1], ev: m[0].trim() };
  }

  /* ── 第 2 种：~[xxx.jar!/:版本]（栈帧没标 modid 时的兜底）── */
  if(!hit){
    m = t.match(/~\[([A-Za-z0-9_.+\-]+)\.jar/g);
    if(m){
      const seen2 = new Set();
      for(const full of m){
        const name = full.replace(/~\[/, '').replace(/\.jar$/i, '');
        if(seen2.has(name)) continue;
        seen2.add(name);
        /* 同样要剥前缀：client-1.20.1-...-srg 的基名不是 client-xxx-数字，
           只剥末尾数字会剩下 "client-1.20.1-20230612.114412-srg" 跟黑名单对不上。 */
        const base = name.replace(/[-_]?\d[\d.+]*$/, '').replace(/^client$/i, 'client') || name;
        const head = base.split('-')[0].toLowerCase();
        if(LIB_ID.test(name) || LIB_ID.test(base) || LIB_ID.test(head)) continue;
        const at = t.indexOf(full);
        const ls = t.lastIndexOf('\n', at) + 1, le = t.indexOf('\n', at);
        hit = { id: base, jar: name + '.jar',
                ev: t.slice(ls, le < 0 ? undefined : le).trim().slice(0, 150), from: 'stack' };
        break;
      }
    }
  }

  if(!hit){
    m = t.match(/Mixin\s*\[\s*([A-Za-z0-9_.\-]{2,})\.mixins\.json[\s\S]{0,200}?FAILED/i);
    if(m && !NOT_A_MOD.test(m[1])) hit = { id:m[1], ev:m[0].trim().slice(0,150) };
  }

  /* ── 第 0 种：Forge 模组加载失败标准报告 ──
     优先度最高：它自带 Mod File 绝对路径，模组名和文件一步到位。
     格式（-- MOD x -- / Details / Mod File / Failure message / Mod Version）：
         -- MOD xaerominimap --
         Details:
             Mod File: /E:/.../mods/[Xaero的小地图] Xaeros_Minimap_1.19.4_Forge_1.13.jar
             Failure message: Mod xaerominimap requires minecraft 1.13.2
             Mod Version: 1.19.4
     注意标题行是全大写 MOD，正文里是 "Mod File:"，两者只差一点，
     所以匹配时区分大小写，免得把 "-- MOD" 误当成 "Mod File"。 */
  m = t.match(/^-- MOD ([A-Za-z0-9_.\-]{2,}) --$/m);
  if(m && !NOT_A_MOD.test(m[1])){
    const blk = t.slice(m.index, m.index + 4000);
    hit = { id: m[1], ev: m[0].trim(), fmt: 'fml' };
    const mf = blk.match(/^\s*Mod File:\s*(.+)$/m);
    if(mf){
      /* Forge 把路径写成 /E:/... 这种 Unix 斜杠开头的样子，要还原成 Windows 路径。
         另外 locateMod() 是拿 jar 名当"搜索键"在 mods 目录里匹配的，
         传整条路径进去永远匹配不上 —— 所以拆成：
           jar     = 文件名（给定位器）
           jarPath = 完整路径（给界面显示） */
      let p = mf[1].trim();
      if(/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1).replace(/\//g, '\\');
      hit.jarPath = p;
      hit.jar = p.split(/[\\/]/).pop() || null;
    }
    const fm = blk.match(/^\s*Failure message:\s*(.+)$/m);
    if(fm) hit.reason = fm[1].trim();
    const mv = blk.match(/^\s*Mod Version:\s*(.+)$/m);
    if(mv) hit.modVer = mv[1].trim();
    /* jar 文件名里 [方括号] 前面是玩家看得懂的显示名 */
    if(hit.jar){
      const bn = hit.jar.split(/[\\/]/).pop();
      const dn = bn.match(/^\[([^\]]{1,60})\]/);
      hit.name = dn ? dn[1].trim() : null;
    }
  }

  if(!hit){
    m = t.match(/Mixin\s*\[\s*([A-Za-z0-9_.\-]{2,})\.mixins\.json[\s\S]{0,200}?FAILED/i);
    if(m && !NOT_A_MOD.test(m[1])) hit = { id:m[1], ev:m[0].trim().slice(0,150) };
  }

  if(!hit){
    m = t.match(/Suspected Mods[^\n]*\n([\s\S]{0,400}?)(?:\n\s*\n|$)/i);
    if(m){
      const ids = [...m[1].matchAll(/^\s*([A-Za-z0-9_.\-]{2,})\s*\(/gm)]
                    .map(x=>x[1]).filter(x=>!NOT_A_MOD.test(x));
      if(ids.length) hit = { id:ids[0], ev:m[0].trim().replace(/\s*\n\s*/g,' | ').slice(0,150) };
    }
  }
  if(!hit){
    m = t.match(/\bfrom mod\s+([A-Za-z0-9_.\-]{2,})/i) || t.match(/Mod\s*ID:\s*'?([A-Za-z0-9_.\-]{2,})'?/i);
    if(m && !NOT_A_MOD.test(m[1])) hit = { id:m[1], ev:m[0].trim().slice(0,150) };
  }
  if(!hit) return null;

  const idRe = hit.id.replace(/\./g, '\\.');
  const row = t.match(new RegExp('\\[([^\\]]{1,60})\\]\\s*([^\\n|]{1,90})\\|[^\\n]{0,140}?\\|\\s*' + idRe + '\\s*\\|', 'i'));
  if(row){ hit.name = row[1].trim(); hit.jar = row[2].trim(); }
  const gv = (t.match(/Minecraft Version:?\s*([0-9][0-9A-Za-z.\-_]*)/i) || [])[1] || null;
  if(gv) hit.gameVer = gv;
  if(hit.jar){
    const jv = ((hit.jar.match(/-([0-9]+\.[0-9]+(?:\.[0-9]+)?)-(?:forge|fabric|neoforge|quilt)(?:\.jar)?/i)
             || hit.jar.match(/\+?mc([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i)) || [])[1];
    if(jv){ hit.jarVer = jv; hit.mismatch = gv ? (jv !== gv) : null; }
  }

  /* FML 格式自带"要求哪个版本 / 现在是哪个版本"的明文，
     比从 jar 文件名里正则猜可靠得多 —— 优先用它。
     玩家实测那份：requires minecraft 1.13.2 vs currently 1.21.11。 */
  if(hit.fmt === 'fml' && hit.reason){
    const needMC = (hit.reason.match(/requires\s+minecraft\s+([0-9][0-9A-Za-z.\-_]*)/i) || [])[1];
    const nowMC  = ((t.match(/Currently,\s*minecraft is\s+([0-9][0-9A-Za-z.\-_]*)/i)
                 || t.match(/Minecraft Version:?\s*([0-9][0-9A-Za-z.\-_]*)/i)) || [])[1];
    if(needMC){
      hit.needMC = needMC;
      if(nowMC){ hit.gameVer = hit.gameVer || nowMC; hit.mismatch = (needMC !== nowMC); }
      /* 拿不到当前版本时仍判不匹配：Forge 专门为这个需求写 Failure message，
         本身就说明这个要求没被满足。猜不出具体差异，但"不匹配"这个事实成立。 */
      else hit.mismatch = true;
    }
  }
  return hit;
}

/* ═══════════════ 音效（沿用竹签碰撞，保留手感） ═══════════════ */
let _ac = null; const _noiseCache = new WeakMap();
function ac(){ if(!_ac){ const A = window.AudioContext || window.webkitAudioContext; if(!A) return null; _ac = new A(); }
  if(_ac.state === 'suspended') _ac.resume(); return _ac; }
function noiseBuf(c){
  let b = _noiseCache.get(c);
  if(!b){ const n = Math.floor(c.sampleRate);
    b = c.createBuffer(1, n, c.sampleRate); const d = b.getChannelData(0);
    for(let i=0;i<n;i++) d[i] = Math.random()*2 - 1; _noiseCache.set(c, b); }
  return b;
}
function clack(c,t,{freq,dur,gain,q}){
  const src=c.createBufferSource(); src.buffer=noiseBuf(c); src.loop=true;
  const bp=c.createBiquadFilter(); bp.type='bandpass';
  bp.frequency.setValueAtTime(freq,t); bp.Q.value=q;
  const g=c.createGain();
  g.gain.setValueAtTime(.0001,t);
  g.gain.exponentialRampToValueAtTime(gain,t+.0012);
  g.gain.exponentialRampToValueAtTime(.0001,t+dur);
  src.connect(bp); bp.connect(g); g.connect(c.destination);
  src.start(t); src.stop(t+dur+.02);
}
function uiTick(){ try{          // 诊断过程的"方块扫描"提示音：干脆的短促咔哒
  const c = ac(); if(!c) return;
  const t = c.currentTime;
  clack(c, t,      {freq:2200, dur:.012, gain:.30, q:7});
  clack(c, t+.005, {freq:1750, dur:.016, gain:.20, q:6});
}catch(e){} }

/* ═══════════════ 交互绑定 ═══════════════ */
$("#btnGo").onclick = analyzeFlow;
/* 跳过推演：立刻演完，浮层马上收 */
$("#dvSkip").onclick = () => { dvSkipFlag = true; toast("已跳过推演"); };
$("#btnRescan").onclick = async () => { await refresh(); toast(REPORTS.length ? "已重新扫描" : "仍未找到崩溃记录"); };
$("#btnAdd").onclick = async () => { const r = await window.guaguo.pickRoot();
  if(r.ok){ toast("已添加游戏目录"); await refresh(); } };

/* 「关于 · 来源」：GFDL 1.3 要求协议全文必须真实可见，
   所以协议正文打进包里（assets/GFDL-1.3.txt），首次打开时才读。 */
const abBtn = $("#btnAbout"), abMask = $("#abMask");
if(abBtn && abMask){
  abBtn.onclick = async () => {
    abMask.classList.add("on");
    const box = $("#abLicense");
    const av = $("#abVer");
    if(av){
      try{ av.textContent = "v" + await window.guaguo.ver(); }catch(e){ av.textContent = ""; }
    }
    if(!box.dataset.loaded){
      let txt = "";
      try { txt = await window.guaguo.licenseText(); } catch(e){ txt = ""; }
      box.textContent = txt || "（协议全文读取失败。可访问 https://www.gnu.org/licenses/fdl-1.3.html 查看）";
      box.dataset.loaded = "1";
    }
  };
  $("#abClose").onclick = () => abMask.classList.remove("on");
  abMask.onclick = e => { if(e.target === abMask) abMask.classList.remove("on"); };
  document.addEventListener("keydown", e => {
    if(e.key === "Escape") abMask.classList.remove("on");
  });
}

/* 环境探测：找不到时手动指定目录（会保存，下次自动用） */
const ep = $("#btnEnvPick");
if(ep) ep.onclick = async () => {
  const r = await window.guaguo.envPick().catch(() => ({ ok:false }));
  if(r.ok){
    toast(r.isGame ? "已记住这个游戏目录" : "已添加目录（未识别到游戏特征，仍会扫描）");
    await refresh();
    await probeEnv();
  }else if(!r.canceled){
    toast("这个目录不存在或无法读取");
  }
};

init();
