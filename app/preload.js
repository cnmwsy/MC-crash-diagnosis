/* ============================================================
   preload —— 只把需要的三个能力暴露给界面，其余一律不给
   ============================================================ */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('guaguo', {
  /* 扫描本机所有崩溃日志 */
  scan:      ()      => ipcRenderer.invoke('scan'),
  /* 读取指定报告全文 */
  read:      (p)     => ipcRenderer.invoke('read', p),
  /* 在文件管理器中定位 */
  reveal:    (p)     => ipcRenderer.invoke('reveal', p),
  /* 让用户挑一个游戏目录 */
  pickRoot:  ()      => ipcRenderer.invoke('pick-root'),
  /* 读当前自定义目录配置 */
  config:    ()      => ipcRenderer.invoke('config'),
  /* 版本号 */
  ver:       ()      => ipcRenderer.invoke('ver'),
  /* 定位元凶模组文件（返回 mods 里的真实路径） */
  locateMod: (a)     => ipcRenderer.invoke('locate-mod', a),
  /* 四路输入之二：读 latest.log（只回尾部 512KB） */
  latestLog: (a)     => ipcRenderer.invoke('latest-log', a),
  /* 取错误行附近片段，界面里高亮那一行 */
  snippet:   (a)     => ipcRenderer.invoke('snippet', a),
  /* 用系统默认程序打开文件 */
  openPath:  (p)     => ipcRenderer.invoke('open-path', p),
  /* 实时盯梢：发现新崩溃时回调（返回取消监听的函数） */
  onNew:     (cb)    => { const h = (_e, r) => cb(r); ipcRenderer.on('crash-new', h);
                          return () => ipcRenderer.removeListener('crash-new', h); },
});
