/* ============================================================
   一键补卦：把 mine-corpus.js 查出的 9 个真实缺口加进 gua.json
   关键词全部取自河豚语料原文，已逐条避开通用串（Failure message: 这类一律不用）
   运行： node add-gua.js
   ============================================================ */
const fs = require('fs');
const path = require('path');
const F = path.join(__dirname, 'gua.json');
const GUA = JSON.parse(fs.readFileSync(F, 'utf8'));

const NEW = [
  { name:"解 囊", bz:"kun", cat:"Mod", po:"破囊而出，反致其亡",
    kw:["Extracted mod jars found, loading will NOT continue",
        "The directories below appear to be extracted jar files",
        "Extracted mod jars found"],
    title:"有人把模组从 jar 解压成了文件夹",
    txt:"mods 目录里出现了和 jar 同名的文件夹。游戏只认 jar，解压出来的文件夹它会当成" +
        "一个非法模组，于是直接拒绝启动。这是新手自己整理模组时最常犯的。",
    steps:["看报错里点名的是哪个文件夹，把那个文件夹整个删掉",
           "重新下载该模组的 .jar 版放进去",
           "检查 mods 里有没有「xxx.jar」和「xxx」文件夹同名的，有就是它"] },

  { name:"残 简", bz:"kan", cat:"Mod", po:"书页残缺，难成全卷",
    kw:["zip END header not found","invalid LOC header","ZipException: zip END header not found"],
    title:"模组文件损坏或没下全",
    txt:"jar 压缩包结构不完整。要么下载中断了，要么杀毒软件正在占用这个文件。",
    steps:["按报错点名的那个模组，重新下载一份替换掉",
           "顺手扫一眼 mods 目录，有没有 0 字节的 jar",
           "关掉杀毒软件的实时防护再下载一次，若好了就是它拦的"] },

  { name:"旧 典", bz:"zhen", cat:"Mod", po:"旧章难合新制",
    kw:["NoSuchMethodError","NoSuchFieldError"],
    title:"模组版本和游戏版本对不上",
    txt:"模组要调用的一个方法，在当前游戏版本里已经不存在了——典型的" +
        "拿旧版模组装新游戏，或反过来。报错里那个类名就是线索。",
    steps:["拿报错里的类名去搜，看这个模组标称支持哪些游戏版本",
           "换成对得上你游戏版本的模组版本，或者回退游戏版本",
           "应急就先把它移出 mods，能不能进游戏再说"] },

  { name:"错 杂", bz:"xun", cat:"Mod", po:"册页错杂，注不能解",
    kw:["nightconfig","Not enough data available","ParsingException: Not enough data available"],
    title:"模组的配置文件坏了",
    txt:"整合包和模组常用 .toml 存配置。写坏了（被别的工具截断、手改错了）就读不出来。" +
        "nightconfig 是这类模组普遍用的配置库。",
    steps:["进 config 文件夹，把报错点名的那份 .toml 改名成 .toml.bak",
           "重启游戏，它会自己生成一份新的",
           "先整个备份 config 文件夹——里面可能有你调好的参数"] },

  { name:"混 器", bz:"kun", cat:"加载器", po:"两器并用，两败俱伤",
    kw:["ModLauncher is not available"],
    title:"Forge 和 Fabric 的模组混装了",
    txt:"两个加载器的模组放在同一个 mods 文件夹里。装的时候按哪个加载器起的很关键，混了必炸。",
    steps:["确认你这个实例用的是哪个加载器（看版本文件夹名）",
           "把另一边的模组全部从 mods 拿走",
           "别把两个版本的模组 jar 混在同一个文件夹里"] },

  { name:"过 载", bz:"li", cat:"加载器", po:"舟已满载，桨无所施",
    kw:["maximum id range exceeded","id range exceeded"],
    title:"模组装太多，加载器分配不下序号",
    txt:"老版本加载器给模组分配 ID 序号的范围是有限的，装太多就会溢出。多见于整合包堆料。",
    steps:["先移除用不上的模组，再启动",
           "升级加载器版本能抬高这个上限",
           "这个报错多出现在老 Forge 整合包上"] },

  { name:"异 名", bz:"xun", cat:"Mod", po:"名中有异，器不肯受",
    kw:["Invalid module name","is not a Java identifier"],
    title:"模组文件名带了不支持的字符",
    txt:"jar 的文件名里有中文、空格或特殊符号，Java 的模块名不允许。",
    steps:["按报错点名的那个 jar 改名，只留字母数字和下划线横线",
           "改完刷新资源包（有些启动器需要）再启动"] },

  { name:"重 键", bz:"kun", cat:"Mod", po:"一键两书，后书覆前",
    kw:["Found multiple arguments for option","asked for only one"],
    title:"配置里同一个键写了两遍",
    txt:"json / toml 配置里同一个选项出现了两次，后面的覆盖前面的，加载器直接报错。",
    steps:["找到报错点名的那个配置文件，把重复的那一行删掉",
           "这多半是整合包作者改配置时留下的"] },

  { name:"孤 楼", bz:"gen", cat:"Mod", po:"楼自孤建，无所依傍",
    kw:["IllegalStateException: Not Building!","Not Building!"],
    title:"某个模组自己内部状态错了",
    txt:"这是模组自己的逻辑报错了，不是别的模组连累的。看堆栈里第一个属于模组的包名。",
    steps:["看堆栈里第一个认得出的模组包名，那就是它",
           "先把它移出 mods，能进游戏就确定是它",
           "重装一份干净的，问题多半消失"] }
];

/* 顺带补一个现有卦漏掉的变体：语料里 "Open J9"（带空格）和我写的 "OpenJ9" 是两种写法 */
const OPENJ9 = GUA.find(g => g.name.trim() === '逆 时');
let added = 0, dup = 0, patched = 0;
for (const g of NEW) {
  if (GUA.some(x => x.name.trim() === g.name.trim())) { dup++; continue; }
  // 关键词不得与现有任何卦的关键词重叠，避免两个卦同时命中打架
  const clash = g.kw.filter(k => GUA.some(x => x.kw.some(y => y.toLowerCase() === k.toLowerCase())));
  if (clash.length) { console.log('  跳过（有关键词重复）: ' + g.name + ' → ' + clash.join(', ')); dup++; continue; }
  GUA.push(g); added++;
}
if (OPENJ9 && !OPENJ9.kw.some(k => /open j9/i.test(k))) {
  OPENJ9.kw.push('Open J9 is not supported'); patched++;
}

fs.writeFileSync(F, JSON.stringify(GUA, null, 2), 'utf8');
console.log('新增卦 : ' + added + '   跳过 : ' + dup + '   补关键词 : ' + patched);
console.log('卦库现为 : ' + GUA.length + ' 卦 / ' + GUA.reduce((s, g) => s + g.kw.length, 0) + ' 关键词');
const by = {}; GUA.forEach(g => by[g.bz] = (by[g.bz] || 0) + 1);
console.log('卦位分布 : ' + JSON.stringify(by));
