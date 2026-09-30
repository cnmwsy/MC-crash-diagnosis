/* 从打包好的 app.asar 里读出 gua.json，核对诊断规则是不是最新那版。
   为什么非要核对：源码测绿不等于包里也是绿的。
   上一次 divine.js 就是漏加进 build.files，源码全绿、打包版直接崩。 */
const fs = require('fs'), path = require('path');
const P = path.join(__dirname, 'dist', 'win-unpacked', 'resources', 'app.asar');
if (!fs.existsSync(P)) { console.log('找不到 app.asar —— 先跑 npm run dist'); process.exit(2); }

/* asar 是两层 pickle：
     [0..3]  4                      ← 下一个 uint32 本身的长度
     [4..7]  headerPicklePayloadSize
     [8..]   payload = [4B strLen][JSON 字符串][padding]
   数据区从 8 + headerPicklePayloadSize 开始。 */
const fd = fs.openSync(P, 'r');
const l1 = Buffer.alloc(8);
fs.readSync(fd, l1, 0, 8, 0);
const pickleSize = l1.readUInt32LE(4);
const p2 = Buffer.alloc(pickleSize);
fs.readSync(fd, p2, 0, pickleSize, 8);
const strLen = p2.readUInt32LE(4);
let header;
try { header = JSON.parse(p2.slice(8, 8 + strLen).toString('utf8')); }
catch (e) { console.log('头部解析失败: ' + e.message); process.exit(2); }
const dataBase = 8 + pickleSize;

const node = header.files['gua.json'];
if (!node) { console.log('asar 里没有 gua.json'); process.exit(2); }

const off = dataBase + Number(node.offset || 0);
const buf = Buffer.alloc(Number(node.size));
fs.readSync(fd, buf, 0, buf.length, off);
fs.closeSync(fd);
const gua = JSON.parse(buf.toString('utf8'));

const kw = gua.reduce((s, g) => s + g.kw.length, 0);
const withEx = gua.filter(g => g.exclude && g.exclude.length);
const out = [];
out.push('包内 gua.json: ' + gua.length + ' 卦 / ' + kw + ' 关键词');
out.push('带行级排除的卦 (' + withEx.length + '): ' + withEx.map(g => g.name.trim() + '=' + g.exclude.length).join(', '));
/* 与源码版本对账 */
const src = JSON.parse(fs.readFileSync(path.join(__dirname, 'gua.json'), 'utf8'));
const skw = src.reduce((s, g) => s + g.kw.length, 0);
out.push('源码 gua.json: ' + src.length + ' 卦 / ' + skw + ' 关键词');
out.push((gua.length === src.length && kw === skw) ? '一致 —— 包内是最新那版' : '不一致！包内是旧版，测试结果不能代表打包版');
out.push('');
out.push('包内必须存在的排除串:');
['blockstate definition', 'ResourcePackLoader/CORE', 'ModFileParser', 'integrated_server_watchdog',
 'Failed to load model', 'STDERR', 'FileWatcher', 'Creating GLProxy', 'GL_DEBUG_SEVERITY_NOTIFICATION']
  .forEach(s => { const hit = gua.some(g => (g.exclude || []).includes(s)); out.push((hit ? '  OK   ' : '  MISS ') + s); });
fs.writeFileSync(path.join(__dirname, '_asar-verify.md'), out.join('\n'), 'utf8');
console.log(out.join('\n'));
