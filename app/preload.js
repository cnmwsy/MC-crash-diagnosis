/* ============================================================
   preload —— 只把需要的三个能力暴露给界面，其余一律不给
   ============================================================ */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guaguo', {
  /* 扫描本机所有崩溃日志 */
  scan:      ()      => ipcRenderer.invoke('scan'),
  /* 读取指定报告全文 */
  read:      (p)     => ipcRenderer.invoke('read', p),
  /* 在文件管理器中定位。传 {path, fallbackDir}：文件不在了就退回打开目录，
     原来不查存在性，文件被删后点击完全没反应还不报错。 */
  reveal:    (a)     => ipcRenderer.invoke('reveal', a),
  /* 单独打开 mods 文件夹 */
  revealMods: (p)   => ipcRenderer.invoke('reveal-mods', p),
  fileMtime: (p)     => ipcRenderer.invoke('file-mtime', p),
  /* 在 mods 目录留一份待删清单 txt，打开文件夹第一眼就看得见 */
  /* 隔离：把有问题的 jar 移出 mods 放进一个文件夹，玩家一次删掉一个夹 */
  quarantine: (a)    => ipcRenderer.invoke('quarantine-mods', a),
  /* 还原：把隔离夹里的 jar 搬回 mods */
  restore: (a)       => ipcRenderer.invoke('restore-mods', a),
  /* 整个文件夹丢回收站（不是硬删） */
  trashFolder: (p)   => ipcRenderer.invoke('trash-folder', p),
  /* 让用户挑一个游戏目录 */
  pickRoot:  ()      => ipcRenderer.invoke('pick-root'),
  /* 读当前自定义目录配置 */
  config:    ()      => ipcRenderer.invoke('config'),
  /* 环境探测层：官方 / PCL2 / HMCL / MultiMC·Prism / 自定义路径 */
  probeEnv:  ()      => ipcRenderer.invoke('probe-env'),
  /* 找不到环境时手动指定目录（会保存，下次自动用） */
  envPick:   ()      => ipcRenderer.invoke('env-pick'),
  /* 移除已保存的目录 */
  envForget: (d)     => ipcRenderer.invoke('env-forget', d),
  /* 版本号 */
  ver:       ()      => ipcRenderer.invoke('ver'),
  /* GFDL 1.3 协议全文（语料合规：必须能在使用者面前完整呈现） */
  licenseText: ()    => ipcRenderer.invoke('license-text'),
  /* 定位元凶模组文件（返回 mods 里的真实路径） */
  locateMod: (a)     => ipcRenderer.invoke('locate-mod', a),
  /* 实例体检：直接扫 mods 目录找混装/重复模组，跟崩溃报告并行 */
  auditInstance: (a) => ipcRenderer.invoke('audit-instance', a),
  /* 四路输入之二：读 latest.log（只回尾部 512KB） */
  latestLog: (a)     => ipcRenderer.invoke('latest-log', a),
  debugLog:  (a)     => ipcRenderer.invoke('debug-log', a),
  /* 取错误行附近片段，界面里高亮那一行 */
  snippet:   (a)     => ipcRenderer.invoke('snippet', a),
  /* 用系统默认程序打开文件 */
  openPath:  (p)     => ipcRenderer.invoke('open-path', p),
  /* 已解决清单：修好了就标记掉，别让旧报告永远占着"当前崩溃"的位置 */
  solvedAdd:   (f)  => ipcRenderer.invoke('solved-add', f),
  solvedList:  ()   => ipcRenderer.invoke('solved-list'),
  solvedClear: ()   => ipcRenderer.invoke('solved-clear'),
  /* 实时盯梢：发现新崩溃时回调（返回取消监听的函数） */
  onNew:     (cb)    => { const h = (_e, r) => cb(r); ipcRenderer.on('crash-new', h);
                          return () => ipcRenderer.removeListener('crash-new', h); },
});
