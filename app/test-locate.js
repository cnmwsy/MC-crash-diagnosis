/* 单测：定位元凶模组的 jar 文件
   跑法：node test-locate.js */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { locateModFile, findModsDir, score } = require('./mod-locator');

let pass = 0, fail = 0;
function ok(cond, name, extra){
  if(cond){ pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gualoc-'));

function mkdirp(p){ fs.mkdirSync(p, { recursive: true }); }
function mkMods(dir, files){
  mkdirp(dir);
  for(const f of files) fs.writeFileSync(path.join(dir, f), '');
}
function mkReport(instanceDir, sub){
  const d = path.join(ROOT, instanceDir, sub || 'crash-reports');
  mkdirp(d);
  const p = path.join(d, 'crash-2026-09-28_02.10.00-client.txt');
  fs.writeFileSync(p, 'x');
  return p;
}

console.log('\n【一】能找到（真实文件名长这样）');
{
  const inst = 'A';
  mkMods(path.join(ROOT, inst, 'mods'), [
    '[实体声音特性] entity_sound_features-0.8.2-1.21.9-forge.jar',
    'jei-1.21.9-forge.jar',
    'sodium.jar'
  ]);
  const rp = mkReport(inst);
  const hit = locateModFile(rp, 'entity_sound_features', 'entity_sound_features-0.8.2-1.21.9-forge.');
  ok(hit && path.basename(hit).indexOf('entity_sound_features') >= 0,
     '带中文前缀的 jar → 找到', hit);

  const hit2 = locateModFile(rp, 'entity_sound_features', null);
  ok(hit2 && path.basename(hit2).indexOf('entity_sound_features') >= 0,
     '只给 modid 也能找到');

  const hit3 = locateModFile(rp, null, 'ENTITY_SOUND_FEATURES-0.8.2');
  ok(hit3 && path.basename(hit3).indexOf('entity_sound_features') >= 0,
     'jar 名大小写不敏感');

  const hit4 = locateModFile(rp, 'sodium', null);
  ok(hit4 && path.basename(hit4) === 'sodium.jar', 'sodium → sodium.jar', hit4);
}

console.log('\n【二】往上找多级（有些启动器报告在 versions 子目录里）');
{
  const inst = 'B';
  mkMods(path.join(ROOT, inst, 'mods'), ['oculus-1.21.9.jar']);
  const rp = mkReport(inst, path.join('versions', '1.21.9', 'crash-reports'));
  const hit = locateModFile(rp, 'oculus', null);
  ok(hit && path.basename(hit) === 'oculus-1.21.9.jar', 'versions/1.21.9 下也能回溯到 mods', hit);
}

console.log('\n【三】.jar.disabled（被手动禁用）也要认');
{
  const inst = 'C';
  mkMods(path.join(ROOT, inst, 'mods'), ['badmod-1.0.jar.disabled']);
  const rp = mkReport(inst);
  const hit = locateModFile(rp, 'badmod', null);
  ok(hit && path.basename(hit) === 'badmod-1.0.jar.disabled', '禁用后缀也算', hit);
}

console.log('\n【四】不许乱点名');
{
  const inst = 'D';
  mkMods(path.join(ROOT, inst, 'mods'), ['rubidium.jar', 'jei.jar']);
  const rp = mkReport(inst);
  ok(locateModFile(rp, 'sodium', null) === null, '目录里没有 sodium → 不硬点');
  ok(locateModFile(rp, '', '') === null, 'modid/jar 都空 → null');
  ok(locateModFile(null, 'sodium', null) === null, '报告路径为空 → null');
  ok(locateModFile(rp, 'a', null) === null, '过短的 modid（<3）→ null');
}

console.log('\n【五】多个候选时要挑最像的那个');
{
  const inst = 'E';
  mkMods(path.join(ROOT, inst, 'mods'), [
    'sodium-extra-addon-1.2.jar',
    'sodium.jar',
    'rubidium-sodium-compat.jar'
  ]);
  const rp = mkReport(inst);
  const hit = locateModFile(rp, 'sodium', null);
  ok(hit && path.basename(hit) === 'sodium.jar', 'sodium.jar 胜过 sodium-extra-addon', hit);

  // 打分函数本身：位置越靠前、名字越短越像
  ok(score('sodium.jar', 'sodium') < score('sodium-extra-addon-1.2.jar', 'sodium'),
     '打分：短名优先');
  ok(score('[钠] sodium.jar', 'sodium') === score('sodium.jar', 'sodium'),
     '打分：中文前缀 [钠] 不拖累分数');
}

console.log('\n【六】找不到就是找不到（不编造）');
{
  const inst = 'F';   // 根本没有 mods 目录
  const rp = mkReport(inst);
  ok(locateModFile(rp, 'sodium', null) === null, '没有 mods 目录 → null，不报错');
}

console.log('\n【八】宽松匹配：modid 下划线 vs 文件名连字符');
{
  const inst = 'I';
  mkMods(path.join(ROOT, inst, 'mods'), [
    'entity-sound-features-0.8.2-1.21.9-forge.jar',
    'jei.jar'
  ]);
  const rp = mkReport(inst);
  const hit = locateModFile(rp, 'entity_sound_features', null);
  ok(hit && path.basename(hit).indexOf('entity-sound-features') === 0,
     'entity_sound_features → entity-sound-features-....jar', hit);

  const inst2 = 'J';
  mkMods(path.join(ROOT, inst2, 'mods'), ['[钠] Sodium 1.0.jar']);
  const rp2 = mkReport(inst2);
  ok(locateModFile(rp2, 'sodium', null) !== null, '空格分隔的中文名也能宽松命中');
}

console.log('\n【七】兜底：找 mods 目录本身');
{
  const inst = 'G';
  mkMods(path.join(ROOT, inst, 'mods'), ['jei.jar']);
  const rp = mkReport(inst);
  ok(findModsDir(rp) === path.join(ROOT, inst, 'mods'), '有 mods → 返回它', findModsDir(rp));
  const rp2 = mkReport('H');   // H 没有 mods
  ok(findModsDir(rp2) === null, '没有 mods → null');
  ok(findModsDir(null) === null, '路径为空 → null');
}

try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}

console.log('\n────────── ' + pass + ' 通过 / ' + fail + ' 失败 ──────────\n');
process.exit(fail ? 1 : 0);
