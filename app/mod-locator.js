/* 定位"元凶模组"的 jar 文件 —— 独立成模块，方便单测
   报告在 <实例>/crash-reports/xxx.txt，从那里往上找 <实例>/mods
   ⚠️ 也要找 <实例>/方块智算-待处理（隔离夹）—— 玩家按体检建议隔离之后，
      元凶就不在 mods 里了，这时候还只查 mods 的话界面上的
      「在文件夹中显示」按钮会整个消失。 */
const fs = require('fs');
const path = require('path');

/* 和 quarantine-mods.js 保持一致。写成重复字面量容易改一处忘一处，
   所以两边各有一份的话至少这里注明了出处。 */
const QUARANTINE_DIR = '方块智算-待处理';

/* 候选打分：谁更像"就是它"
   - 匹配位置越靠前越像（去掉文件名里的 [中文名] 之类的前缀后再比）
   - 同名时短的那个更像（sodium.jar 胜过 sodium-extra-addon.jar）*/
function score(fname, key){
  const f = fname.toLowerCase();
  const k = key.toLowerCase();
  let i = f.indexOf(k);
  if(i < 0) return -1;
  // 剥掉 [...] （...） 前缀再算一次：中文前缀不该拖累分数，长度也按剥掉后的算
  const bare = f.replace(/^[\[\(（【][^\]\)）】]*[\]\)）】]\s*/, '');
  const ib = bare.indexOf(k);
  let len = f.length;
  if(ib >= 0 && ib <= i){ i = ib; len = bare.length; }
  return i * 1000 + len;      // 越小越像
}

/* 在一堆 jar 里挑出最像"就是它"的那个
   先按原样找；找不到再上"宽松匹配"——modid 常用下划线，文件名常用连字符
   （attributeslib / entity_sound_features vs entity-sound-features-0.8.2.jar）*/
function pickBest(jars, key){
  let best = null, bestScore = Infinity;
  for(const f of jars){
    const s = score(f, key);
    if(s >= 0 && s < bestScore){ bestScore = s; best = f; }
  }
  if(best) return best;

  const lk = key.replace(/[-_\s.]/g, '');
  if(lk.length < 4) return null;
  let lbest = null, lbestLen = Infinity;
  for(const f of jars){
    const norm = f.toLowerCase().replace(/[-_\s.]/g, '');
    if(norm.indexOf(lk) < 0) continue;
    if(f.length < lbestLen){ lbestLen = f.length; lbest = f; }
  }
  return lbest;
}

function locateModFile(reportPath, modid, jarName){
  if(!reportPath) return null;

  const keys = [];
  if(jarName){
    const j = String(jarName).replace(/\.+$/, '').toLowerCase();
    if(j.length > 3) keys.push(j);
  }
  if(modid){
    const m = String(modid).toLowerCase();
    if(m.length > 2) keys.push(m);
  }
  if(!keys.length) return null;

  let dir = path.dirname(path.dirname(reportPath));   // crash-reports 的上一层 = 实例目录
  const tried = new Set();
  for(let i = 0; i < 4 && dir; i++){
    /* 每个实例要查两个地方：mods 和隔离夹。
       ⚠️ 2026-10-01 修：原来只查 mods，结果玩家按体检建议把元凶隔离之后，
       locateModFile 就找不到那个 jar 了 → 界面上的「在文件夹中显示」按钮
       **整个消失**（按钮条件是 cul.file 存在）。玩家说"文件位置打不开"，
       其实不是打不开，是按钮没了。文件明明在隔离夹里好好躺着。 */
    for(const sub of ['mods', QUARANTINE_DIR]){
      const md = path.join(dir, sub);
      if(tried.has(md)) continue;
      tried.add(md);
      let files = [];
      try { files = fs.readdirSync(md); } catch {}
      const jars = files.filter(f => /\.jar(\.disabled)?$/i.test(f));
      for(const k of keys){
        const hit = pickBest(jars, k);
        if(hit) return path.join(md, hit);
      }
    }
    const up = path.dirname(dir);
    if(up === dir) break;
    dir = up;
  }
  return null;
}

/** 找出来的这个 jar 是不是躺在隔离夹里（界面要如实告诉用户） */
function isQuarantined(fullPath){
  if(!fullPath) return false;
  return String(fullPath).indexOf(path.sep + QUARANTINE_DIR + path.sep) >= 0;
}

/* 从报告往上找第一个真实存在的 mods 目录（找不到 jar 时的兜底：至少把人带对地方）*/
function findModsDir(reportPath){
  if(!reportPath) return null;
  let dir = path.dirname(path.dirname(reportPath));
  const tried = new Set();
  for(let i = 0; i < 4 && dir; i++){
    const md = path.join(dir, 'mods');
    if(!tried.has(md)){
      tried.add(md);
      try { if(fs.statSync(md).isDirectory()) return md; } catch {}
    }
    const up = path.dirname(dir);
    if(up === dir) break;
    dir = up;
  }
  return null;
}

module.exports = { locateModFile, findModsDir, isQuarantined, score, QUARANTINE_DIR };
