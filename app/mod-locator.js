/* 定位"元凶模组"的 jar 文件 —— 独立成模块，方便单测
   报告在 <实例>/crash-reports/xxx.txt，从那里往上找 <实例>/mods */
const fs = require('fs');
const path = require('path');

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
    const md = path.join(dir, 'mods');
    if(!tried.has(md)){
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

module.exports = { locateModFile, findModsDir, score };
