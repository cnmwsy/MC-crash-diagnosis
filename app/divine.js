/* ============================================================
   divine.js · 六爻推演内核（纯逻辑，不碰 DOM，可单测）
   ------------------------------------------------------------
   这里只负责"把随机数算成卦"，**完全不参与崩溃分析**。
   推演出来的台词由 renderer.js 用真实诊断结果生成，
   保证界面永远不会说出和诊断结论矛盾的话。

   算法（通行本·先天八卦数）：
     乾1 兑2 离3 震4 巽5 坎6 艮7 坤8
     三爻二进制（阳=1，自下而上）与先天数互补：bits = 8 - num
       乾 7=111  兑 6=110  离 5=101  震 4=100
       巽 3=011  坎 2=010  艮 1=001  坤 0=000
     → 所以 "7÷8余7 → 艮" 成立，"19÷8余3 → 离" 也成立。

     本卦 = 下卦三爻(初/二/三) + 上卦三爻(四/五/上)
     动爻位 = n mod 6（余 0 记作 6，即上爻）
     变卦 = 把动爻那一爻阴阳翻转后重新读卦

   六十四卦的上下卦组合表逐条对照《易经·序卦传》核验过，
   不是凭记忆写的。
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.divine = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  /* ── 八卦：key / 先天数 / 卦名 / 自然象 / 卦符 ── */
  var TRI = [
    { key: 'qian', num: 1, name: '乾', nat: '天', sym: '☰' },
    { key: 'dui',  num: 2, name: '兑', nat: '泽', sym: '☱' },
    { key: 'li',   num: 3, name: '离', nat: '火', sym: '☲' },
    { key: 'zhen', num: 4, name: '震', nat: '雷', sym: '☳' },
    { key: 'xun',  num: 5, name: '巽', nat: '风', sym: '☴' },
    { key: 'kan',  num: 6, name: '坎', nat: '水', sym: '☵' },
    { key: 'gen',  num: 7, name: '艮', nat: '山', sym: '☶' },
    { key: 'kun',  num: 8, name: '坤', nat: '地', sym: '☷' }
  ];

  /* 先天数 → 三爻（自下而上，true = 阳爻） */
  function bitsOf(num) {
    var v = 8 - num;                 // 乾7→111，艮1→001
    return [v & 4 ? 1 : 0, v & 2 ? 1 : 0, v & 1 ? 1 : 0];
  }
  function numOfKey(k) {
    for (var i = 0; i < TRI.length; i++) if (TRI[i].key === k) return TRI[i].num;
    throw new Error('未知八卦: ' + k);
  }
  function triOf(k) {
    for (var i = 0; i < TRI.length; i++) if (TRI[i].key === k) return TRI[i];
    throw new Error('未知八卦: ' + k);
  }

  /* ── 六十四卦：[上卦, 下卦, 卦序]  对照《序卦传》核验 ── */
  var HEX = [
    ['qian','qian',1],  ['kun','kun',2],    ['kan','zhen',3],   ['gen','kan',4],
    ['kan','qian',5],   ['qian','kan',6],   ['kun','kan',7],    ['kan','kun',8],
    ['xun','qian',9],   ['qian','dui',10],  ['kun','qian',11],  ['qian','kun',12],
    ['qian','li',13],   ['li','qian',14],   ['kun','gen',15],   ['zhen','kun',16],
    ['dui','zhen',17],  ['gen','xun',18],   ['kun','dui',19],   ['xun','kun',20],
    ['li','zhen',21],   ['gen','li',22],    ['gen','kun',23],   ['kun','zhen',24],
    ['qian','zhen',25], ['gen','qian',26],  ['gen','zhen',27],  ['dui','xun',28],
    ['kan','kan',29],   ['li','li',30],     ['dui','gen',31],   ['zhen','xun',32],
    ['qian','gen',33],  ['zhen','qian',34], ['li','kun',35],    ['kun','li',36],
    ['xun','li',37],    ['li','dui',38],    ['kan','gen',39],   ['zhen','kan',40],
    ['gen','dui',41],   ['xun','zhen',42],  ['dui','qian',43],  ['qian','xun',44],
    ['dui','kun',45],   ['kun','xun',46],   ['dui','kan',47],   ['kan','xun',48],
    ['dui','li',49],    ['li','xun',50],    ['zhen','zhen',51], ['gen','gen',52],
    ['xun','gen',53],   ['zhen','dui',54],  ['zhen','li',55],   ['li','gen',56],
    ['xun','xun',57],   ['dui','dui',58],   ['xun','kan',59],   ['kan','dui',60],
    ['xun','dui',61],   ['zhen','gen',62],  ['kan','li',63],    ['li','kan',64]
  ];
  /* 卦名：[序, 名] —— 与上面 HEX 同下标 */
  var NAME = {
    1:'乾为天',2:'坤为地',3:'水雷屯',4:'山水蒙',5:'水天需',6:'天水讼',7:'地水师',8:'水地比',
    9:'风天小畜',10:'天泽履',11:'地天泰',12:'天地否',13:'天火同人',14:'火天大有',15:'地山谦',16:'雷地豫',
    17:'泽雷随',18:'山风蛊',19:'地泽临',20:'风地观',21:'火雷噬嗑',22:'山火贲',23:'山地剥',24:'地雷复',
    25:'天雷无妄',26:'山天大畜',27:'山雷颐',28:'泽风大过',29:'坎为水',30:'离为火',31:'泽山咸',32:'雷风恒',
    33:'天山遁',34:'雷天大壮',35:'火地晋',36:'地火明夷',37:'风火家人',38:'火泽睽',39:'水山蹇',40:'雷水解',
    41:'山泽损',42:'风雷益',43:'泽天夬',44:'天风姤',45:'泽地萃',46:'地风升',47:'泽水困',48:'水风井',
    49:'泽火革',50:'火风鼎',51:'震为雷',52:'艮为山',53:'风山渐',54:'雷泽归妹',55:'雷火丰',56:'火山旅',
    57:'巽为风',58:'兑为泽',59:'风水涣',60:'水泽节',61:'风泽中孚',62:'雷山小过',63:'水火既济',64:'火水未济'
  };

  var HEXMAP = {};
  HEX.forEach(function (h) {
    HEXMAP[h[0] + '|' + h[1]] = { order: h[2], name: NAME[h[2]], upper: h[0], lower: h[1] };
  });

  /** 由上卦 key、下卦 key 取六十四卦 */
  function hexOf(upperKey, lowerKey) {
    var h = HEXMAP[upperKey + '|' + lowerKey];
    if (!h) throw new Error('查不到卦: ' + upperKey + '/' + lowerKey);
    return h;
  }

  /** 本卦六爻，自下而上（true = 阳爻），索引 0=初爻 … 5=上爻 */
  function linesOf(upperKey, lowerKey) {
    return bitsOf(numOfKey(lowerKey)).concat(bitsOf(numOfKey(upperKey)));
  }

  /** 翻转第 pos 爻（0 起），返回新的六爻 */
  function flipLine(lines, pos) {
    var out = lines.slice();
    out[pos] = out[pos] ? 0 : 1;
    return out;
  }

  /** 六爻 → { upperKey, lowerKey } */
  function keysOf(lines) {
    function keyOf3(bits) {
      var v = (bits[0] << 2) | (bits[1] << 1) | bits[2];
      for (var i = 0; i < TRI.length; i++) if (bitsOf(TRI[i].num).join('') === bits.join('')) return TRI[i].key;
      throw new Error('不是合法三爻: ' + bits.join('') + ' (v=' + v + ')');
    }
    return { lowerKey: keyOf3(lines.slice(0, 3)), upperKey: keyOf3(lines.slice(3, 6)) };
  }

  /* ── 起卦 ── */
  function rollNum(max) { return Math.floor(Math.random() * max) + 1; }   // 1..max
  /** 造一个"看起来像占卜"的除法：被除数 ÷ 8 → 余数映射到先天数 */
  function castOne(divisor) {
    var dividend = 3 + Math.floor(Math.random() * 97);   // 3..99
    var r = dividend % divisor;
    var num = r === 0 ? divisor : r;                     // 余 0 记满数（8）
    return { dividend: dividend, divisor: divisor, remainder: r, num: num, tri: triOfKeyOfNum(num) };
  }
  function triOfKeyOfNum(num) {
    for (var i = 0; i < TRI.length; i++) if (TRI[i].num === num) return TRI[i];
    throw new Error('先天数越界: ' + num);
  }

  var YAO = ['初', '二', '三', '四', '五', '上'];

  /**
   * 完整一次推演。
   * 注意：数字是随机的（纯前端演出），但返回结构完全合法——
   * 同一份报告推两次卦会不同，这是设计选择，不是 bug。
   */
  function cast() {
    var up = castOne(8);
    var lo = castOne(8);
    // 动爻：单独一次除法，同样只用真实余数
    var moveDividend = 3 + Math.floor(Math.random() * 97);
    var mr = moveDividend % 6;
    var moveIdx = (mr === 0 ? 6 : mr) - 1;               // 0 起，余0→上爻(idx5)

    var ben = hexOf(up.tri.key, lo.tri.key);
    var lines = linesOf(up.tri.key, lo.tri.key);
    var bianLines = flipLine(lines, moveIdx);
    var bk = keysOf(bianLines);
    var bian = hexOf(bk.upperKey, bk.lowerKey);

    return {
      upper: up, lower: lo,
      move: { dividend: moveDividend, divisor: 6, remainder: mr, idx: moveIdx, posName: YAO[moveIdx] },
      ben: { order: ben.order, name: ben.name, lines: lines },
      bian: { order: bian.order, name: bian.name, lines: bianLines }
    };
  }

  return {
    TRI: TRI, HEX: HEX, NAME: NAME,
    bitsOf: bitsOf, numOfKey: numOfKey, triOf: triOf,
    hexOf: hexOf, linesOf: linesOf, flipLine: flipLine, keysOf: keysOf,
    cast: cast, YAO: YAO
  };
});
