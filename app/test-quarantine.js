/* ============================================================
   test-quarantine.js · 「隔离到文件夹 → 一次删掉」这条路径
   ------------------------------------------------------------
   这个功能会**真的移动用户的模组文件**，必须测扎实：
     · 移走的文件确实不在 mods 里了
     · mods 目录**没有**多出子文件夹（Forge 不递归扫，放里面可能炸游戏）
     · 同名文件不覆盖、不丢
     · 隔离夹里能还原回原样
     · 全还原之后连空夹都清掉

   ⚠️ 直接 require 产品真正用的 quarantine-mods.js，**不复刻**。
      上一轮就是复刻了才出的问题：测试里那份逻辑少了一行 mods 存在性检查，
      于是"测试通过"但产品其实会把不存在的目录建出来。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const Q = require('./quarantine-mods.js');

let pass = 0, fail = 0; const F = [];
const ok = (n, c, e) => { if (c) pass++; else { fail++; F.push(n + (e ? ' -> ' + e : '')); } };

const JARS = [
  'ImmediatelyFast-Fabric-1.14.3+1.21.11.jar',
  '[超多生物群系] BiomesOPlenty-fabric-1.21.11-21.11.0.32.jar',
  '[舒适用品] comforts-neoforge-16.0.0+26.2.jar',
  'sodium-forge-0.6.13+mc1.21.6.jar',           // 正常的，不该被碰
  'lithium-forge-0.17.0+mc1.21.6.jar',         // 正常的，不该被碰
];
const BAD = JARS.slice(0, 3);
const CLEAN = JARS.slice(3);

function fresh() {
  const root = path.join(os.tmpdir(), 'quar-' + process.pid + '-' + Math.random().toString(36).slice(2, 8));
  const mods = path.join(root, '实例A', 'mods');
  fs.mkdirSync(mods, { recursive: true });
  JARS.forEach(j => fs.writeFileSync(path.join(mods, j), 'JAR-' + j));
  return { root, inst: path.dirname(mods), mods };
}
let root;
function clean() { try { if (root) fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} }

console.log('[1] 基本隔离');
let t = fresh(); root = t.root;
let r = Q.quarantine(t.mods, BAD, { instance: '实例A', reasons: ['混装：3 个'] });
ok('隔离成功', r.ok === true, r.error);
ok('★ 移到实例根目录（不是 mods 里）', path.dirname(r.dir) === t.inst, r.dir);
ok('★ mods 里没有多出子文件夹',
   fs.readdirSync(t.mods).every(x => fs.statSync(path.join(t.mods, x)).isFile()),
   JSON.stringify(fs.readdirSync(t.mods)));
ok('3 个都移走了', r.moved.length === 3, JSON.stringify(r.moved));
ok('mods 里真的少了', !fs.existsSync(path.join(t.mods, BAD[0])));
ok('隔离夹里有说明文件', fs.existsSync(path.join(r.dir, Q.README_NAME)));
ok('说明文件写了原因', /混装/.test(fs.readFileSync(path.join(r.dir, Q.README_NAME), 'utf8')));
ok('说明文件列出了移出来的文件', BAD.every(f => fs.readFileSync(path.join(r.dir, Q.README_NAME), 'utf8').includes(f)));
ok('正常的两个文件没被碰', CLEAN.every(f => fs.existsSync(path.join(t.mods, f))));
ok('mods 里只剩 2 个正常 jar', fs.readdirSync(t.mods).filter(x => /\.jar$/i.test(x)).length === 2,
   JSON.stringify(fs.readdirSync(t.mods)));

console.log('[2] 还原');
r = Q.restore(r.dir, t.mods);
ok('还原成功', r.ok === true, r.error);
ok('3 个都搬回来了', r.back.length === 3, JSON.stringify(r.back));
ok('mods 恢复原样', fs.readdirSync(t.mods).filter(x => /\.jar$/i.test(x)).length === 5,
   JSON.stringify(fs.readdirSync(t.mods)));
ok('★ 空的隔离夹被清掉了', r.cleaned === true && !fs.existsSync(r.dir), 'cleaned=' + r.cleaned);

console.log('[3] 同名冲突：绝不覆盖、绝不丢');
t = fresh(); clean(); root = t.root;
r = Q.quarantine(t.mods, [BAD[0]], { instance: 'x' });
ok('先隔离一个', r.moved.length === 1);
fs.writeFileSync(path.join(t.mods, BAD[0]), 'NEW-COPY');   // 模拟玩家又放了一个同名的回来
const r2 = Q.quarantine(t.mods, [BAD[0]], { instance: 'x' });
ok('★ 同名不覆盖', r2.skipped.length === 1 && r2.moved.length === 0, JSON.stringify(r2));
ok('★ 报告说清为什么没动', /已经有同名文件/.test(r2.skipped[0] || ''), r2.skipped[0]);
ok('★ mods 里那个还是你的新文件', fs.readFileSync(path.join(t.mods, BAD[0]), 'utf8') === 'NEW-COPY');
ok('★ 隔离夹里那个也没被改', fs.readFileSync(path.join(r.dir, BAD[0]), 'utf8').startsWith('JAR-'));

console.log('[4] 还原时遇到同名：也不覆盖');
const r3 = Q.restore(r.dir, t.mods);
ok('还原时同名不覆盖', r3.back.length === 0 && r3.fail.length === 1, JSON.stringify(r3));
ok('mods 里那个新文件保住了', fs.readFileSync(path.join(t.mods, BAD[0]), 'utf8') === 'NEW-COPY');
ok('★ 还有没搬回去的就不能清空夹', r3.cleaned === false && r3.left === 1, 'cleaned=' + r3.cleaned);
ok('说明文件还在（没被误删）', fs.existsSync(path.join(r.dir, Q.README_NAME)));

console.log('[5] 边界：宁可报错也不能"没干活还说成功"');
t = fresh(); clean(); root = t.root;
const badPath = path.join(root, '没有mods这个目录');
r = Q.quarantine(badPath, ['a.jar'], { instance: 'x' });
ok('★ mods 目录不存在 → 报错', r.ok === false, JSON.stringify(r));
ok('★ 不会因为报错反而把假目录建出来', !fs.existsSync(badPath), badPath + ' 被建出来了');
r = Q.quarantine(t.mods, ['根本没这个文件.jar'], { instance: 'x' });
ok('文件不存在 → 跳过并说明', r.ok && r.skipped.length === 1 && /不在 mods 里/.test(r.skipped[0]), JSON.stringify(r));
r = Q.quarantine(t.mods, [], { instance: 'x' });
ok('空列表不炸', r.ok === true && r.moved.length === 0);
r = Q.quarantine(null, ['a.jar'], { instance: 'x' });
ok('没给路径 → 报错', r.ok === false);
r = Q.quarantine(t.mods, null, { instance: 'x' });
ok('文件列表不是数组 → 报错', r.ok === false);
r = Q.restore(path.join(root, '没有隔离夹'), t.mods);
ok('隔离夹不存在 → 报错', r.ok === false, JSON.stringify(r));
r = Q.restore(r.dir, path.join(root, '没有mods'));
ok('还原时 mods 不存在 → 报错而不是把文件丢在半路', r.ok === false && r.back.length === 0, JSON.stringify(r));

/* 上一段把 r 一路覆盖成了没有 dir 的错误返回，所以这里用独立变量拿夹子 */
const qdir = Q.quarantineDirOf(t.mods);
ok('inspect 不存在的夹返回 null', Q.inspect(path.join(root, '没有隔离夹')) === null);
ok('★ 错误返回里绝不能带 dir（不然调用方会以为夹子建好了）',
   Q.quarantine(null, ['a.jar'], {}).dir === undefined, JSON.stringify(Q.quarantine(null, ['a.jar'], {})));
const ins = Q.inspect(qdir);
ok('inspect 建出来的夹给出数量', ins && ins.count === 0, JSON.stringify(ins));
r = Q.quarantine(t.mods, [JARS[0]], { instance: 'x' });
ok('再隔离一个', r.moved.length === 1);
const ins2 = Q.inspect(qdir);
ok('inspect 给出真实数量', ins2 && ins2.count === 1, JSON.stringify(ins2));
ok('inspect 列出文件名', ins2 && ins2.files[0] === JARS[0], JSON.stringify(ins2));

console.log('[6] 连续两轮隔离 → 一次全还原');
t = fresh(); clean(); root = t.root;
const a1 = Q.quarantine(t.mods, [JARS[0]], { instance: 'x' });
ok('第一轮', a1.moved.length === 1);
const a2 = Q.quarantine(t.mods, [JARS[1]], { instance: 'x' });
ok('第二轮', a2.moved.length === 1);
ok('两轮进的是同一个夹', a1.dir === a2.dir);
ok('夹里累计 2 个', fs.readdirSync(a1.dir).filter(x => /\.jar$/i.test(x)).length === 2);
const rr = Q.restore(a1.dir, t.mods);
ok('一次全还原', rr.back.length === 2, JSON.stringify(rr.back));
ok('还原后 mods 恢复 5 个', fs.readdirSync(t.mods).filter(x => /\.jar$/i.test(x)).length === 5);

console.log('[7] 重复模组：挑得出"该留哪个"');
const rjs0 = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
function grab(name) {
  const a = rjs0.indexOf('function ' + name);
  if (a < 0) throw new Error('renderer.js 里找不到 ' + name);
  let d = 0; const i = rjs0.indexOf('{', a);
  for (let j = i; j < rjs0.length; j++) {
    const c = rjs0[j];
    if (c === '{') d++; else if (c === '}') { d--; if (!d) return rjs0.slice(a, j + 1); }
  }
}
const pickNewer = new Function(grab('pickNewer') + '\nreturn pickNewer;')();
ok('留版本号大的', pickNewer(['curios-forge-5.11.0+1.20.1.jar', 'curios-forge-5.14.1+1.20.1.jar']) === 'curios-forge-5.14.1+1.20.1.jar',
   pickNewer(['curios-forge-5.11.0+1.20.1.jar', 'curios-forge-5.14.1+1.20.1.jar']));
ok('比的是版本号不是文件名长度',
   pickNewer(['questsadditions-1.4.3.jar', 'questsadditions-1.4.7.jar']) === 'questsadditions-1.4.7.jar',
   pickNewer(['questsadditions-1.4.3.jar', 'questsadditions-1.4.7.jar']));
ok('双位数版本号排得对（字符串比较会选错）',
   pickNewer(['x-1.9.0.jar', 'x-1.10.0.jar']) === 'x-1.10.0.jar',
   pickNewer(['x-1.9.0.jar', 'x-1.10.0.jar']));
ok('只有一个文件时原样返回', pickNewer(['a.jar']) === 'a.jar');
ok('没版本号的不崩', pickNewer(['aaa.jar', 'bbb.jar']).length > 0);

console.log('[8] 静态断言：界面确实接上了');
const rjs = rjs0;
const mjs = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const pjs = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
ok('有「隔离这 N 个文件」按钮', /id="btnQuarantine"/.test(rjs));
ok('有「删掉整个文件夹」按钮', /id="btnTrashQ"/.test(rjs));
ok('有「全部还原」按钮', /id="btnRestore"/.test(rjs));
ok('旧的「复制筛选词」已彻底移除', !/id="btnFilter"/.test(rjs) && !/function buildFilter/.test(rjs) && !/function distinctWord/.test(rjs),
   '还有残留');
ok('旧的「生成待删清单」已彻底移除', !/id="btnTodo"/.test(rjs) && !/writeTodo/.test(pjs) && !/copyText/.test(pjs),
   '还有残留');
ok('隔离前有二次确认（列出要动的文件）', /confirm\(/.test(rjs) && /继续/.test(rjs) && /个有问题的模组移出/.test(rjs));
ok('删除前有二次确认', /丢进回收站/.test(rjs));
ok('★ 删除走回收站不是硬删', /shell\.trashItem/.test(mjs));
ok('★ main 里没有自己那份隔离实现', !/const QUARANTINE_DIR = /.test(mjs), 'main.js 里还有内联副本');
ok('main 转发到模块', /quar\.quarantine/.test(mjs) && /quar\.restore/.test(mjs));
ok('★ 隔离逻辑独立成模块可单测', fs.existsSync(path.join(__dirname, 'quarantine-mods.js')));
ok('preload 暴露 quarantine / restore / trashFolder',
   /quarantine:/.test(pjs) && /restore:/.test(pjs) && /trashFolder:/.test(pjs));

clean();
console.log('\n' + '-'.repeat(52));
if (fail) { console.log('失败明细:'); F.forEach(f => console.log('  x ' + f)); }
console.log(pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
