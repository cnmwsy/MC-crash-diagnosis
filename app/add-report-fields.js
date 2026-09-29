/* ============================================================
   给 28 卦补两个展示字段：严重度 sev + 英文类型标签 en
   诊断匹配逻辑一字不改，只是把"卦象"翻译成工业风报告
   运行： node add-report-fields.js
   ============================================================ */
const fs = require('fs');
const path = require('path');
const F = path.join(__dirname, 'gua.json');
const GUA = JSON.parse(fs.readFileSync(F, 'utf8'));

/* 严重度：决定结果页顶部的徽章颜色和文案
   critical = 进不去游戏  conflict = 模组打架  warning = 能玩但有隐患  info = 环境/配置 */
const SEV = {
  '虚 耗': ['critical','MEMORY'],
  '障 目': ['critical','GRAPHICS'],
  '埋 骨': ['critical','WORLD DATA'],
  '尘 垢': ['critical','WORLD DATA'],
  '残 简': ['critical','CORRUPT JAR'],
  '解 囊': ['critical','BAD INSTALL'],
  '渊 薮': ['critical','MISSING FILES'],
  '寇':    ['critical','BLOCKED'],
  '逆 时': ['critical','JAVA VERSION'],

  '相 冲': ['conflict','MOD CONFLICT'],
  '断 链': ['conflict','DEPENDENCY'],
  '失 和': ['conflict','VERSION CONFLICT'],
  '混 器': ['conflict','LOADER MISMATCH'],
  '旧 典': ['conflict','INCOMPATIBLE'],
  '越 界': ['conflict','INDEX ERROR'],
  '迷 阵': ['conflict','MIXIN FAILURE'],

  '悬 机': ['warning','TIMEOUT'],
  '遥 断': ['warning','CONNECTION'],
  '焦 土': ['warning','ASSET'],
  '空 囊': ['warning','RESOURCE PACK'],
  '伪 币': ['warning','FILE VERIFY'],
  '浸 染': ['warning','MODDED CORE'],

  '名 讳': ['info','PATH ENCODING'],
  '异 名': ['info','FILENAME'],
  '过 载': ['info','MOD LIMIT'],
  '重 键': ['info','CONFIG DUPLICATE'],
  '错 杂': ['info','CONFIG CORRUPT'],
  '孤 楼': ['info','MOD BUG'],
};

const SEV_LABEL = {
  critical: { cn:'致命', en:'CRITICAL' },
  conflict: { cn:'模组冲突', en:'MOD CONFLICT' },
  warning:  { cn:'警告', en:'WARNING' },
  info:     { cn:'提示', en:'INFO' },
};

let n = 0, miss = [];
for (const g of GUA) {
  const s = SEV[g.name.trim()];
  if (!s) { miss.push(g.name.trim()); continue; }
  g.sev = s[0];
  g.en = s[1];
  // 卦名不再进界面，但留着不删——CLI 工具 diagnose-file.js 还在用
  n++;
}
if (miss.length) { console.error('未映射的卦: ' + miss.join('、')); process.exit(1); }

fs.writeFileSync(F, JSON.stringify(GUA, null, 2), 'utf8');

const by = {};
GUA.forEach(g => by[g.sev] = (by[g.sev] || 0) + 1);
console.log('已补字段: ' + n + '/' + GUA.length);
console.log('严重度分布: ' + JSON.stringify(by));
console.log('总数仍为: ' + GUA.length + ' 卦 / ' + GUA.reduce((s,g)=>s+g.kw.length,0) + ' 关键词');
module.exports = { SEV_LABEL };
