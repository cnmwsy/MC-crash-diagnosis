const fs = require('fs');
const path = require('path');
const asarPath = path.join(__dirname, 'dist', 'win-unpacked', 'resources', 'app.asar');
const lines = [];
lines.push('asar exists: ' + fs.existsSync(asarPath));
if (fs.existsSync(asarPath)) {
  const buf = fs.readFileSync(asarPath);
  lines.push('asar bytes: ' + buf.length);
  const s = buf.toString('utf8');
  const keys = [
    // 扫描能力
    'scanForMinecraft', 'discoverRoots', 'listDrives', 'findCrashDirs', 'dedupeRoots',
    // 环境探测层（0.9.9 新增）
    'env-probe.js', 'probe-env', 'env-pick', 'env-forget', 'probeEnv', 'envPick',
    'mc-env.json', 'launcherBases', 'resolveGameDir', 'addManual',
    'PrismLauncher', '.multimc', 'com.modrinth.instances',
    'PCL2', 'HMCL', '游 戏 环 境', '手动选择游戏目录',
    // 三态语义
    '没问题', '未找到目录', '待配置',
    // GFDL 合规（0.9.8）
    'GFDL-1.3.txt', 'GNU FREE DOCUMENTATION LICENSE', '关于 · 来源',
    // 主视觉重构（0.9.10）：截图入口进顶栏 + 7 步推演链路
    'shotentry', 'se-box', 'dvRail', 'dv-chain', 'dv-flow',
    '拖入崩溃截图', '点击选择文件', '已附',
    '观察截图', '分析上卦', '分析下卦', '本卦生成', '动爻变化', '变卦结果', '问题解释',
    // 报告生命周期（0.9.11）：已解决清单
    'solved.json', 'solved-add', 'solved-clear', 'solved-list', 'filterSolved', 'fpOf',
    'solvedAdd', 'solvedClear',
    '这个问题已解决', '处理状态', '已处理', '点此撤销', '份待处理', '已标记解决',
    // 版本
    '0.9.10',
    '0.9.11',
  ];
  for (const k of keys) lines.push((s.includes(k) ? 'OK   ' : 'MISS ') + k);
}
fs.writeFileSync(path.join(__dirname, '_asar.txt'), lines.join('\n') + '\n', 'utf8');
