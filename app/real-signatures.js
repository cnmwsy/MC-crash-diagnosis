/* ============================================================
   real-signatures.js · 8 大类错误的关键词补丁集
   ------------------------------------------------------------
   ⚠️ 这**不是**一套平行规则。28 卦（gua.json）本来就已经覆盖这 8 类，
      这里只做一件事：把本轮 web_search 查证到的、现有卦**没覆盖到**的
      真实报错串，补进对应卦里。重复的卦不新建，冗余词不添加。

   来源分级（决定这些词能不能直接信）：
     [R] Real   = 玩家机器真实日志里出现过的 —— 实测验证过
     [D] Doc    = 官方文档 / HMCL 故障排查页 / Arqade 等原文报错串
                  本机无样本 —— **未实测，误判率未知**
     [C] Common = 社区常见但未逐条核对
     [X] Bad    = 真实语料已证明会误判，**故意留空不启用**
                  （留着是为了让下一个人别再踩同一个坑）

   为什么要分级：D 级占绝大多数，界面上必须让用户知道哪些有实证。
   X 级不是"还没查"，是"查过了，答案是不能用"。
   ============================================================ */

const SIG = [
  /* ── 1. Java 版本不匹配 ── */
  {
    id: 'java-version',
    gua: 'JAVA VERSION',
    cat: '系统',
    name: 'Java 版本不匹配',
    src: 'D',
    srcUrl: 'https://minexhost.com/guides/missing-or-unsupported-mandatory-dependencies-forge',
    /* 现有卦已有 UnsupportedClassVersionError / has been compiled by a more
       recent version / class file version（泛串，已含所有 52.0~69.0 变体）。
       下面两条是它覆盖不到的另外两种 Java 报错措辞。 */
    kw: [
      'Unsupported major.minor version',
      /* "Class file major version 65 is not supported by this version" —— 老
         JVM 加载高版本 class 时的措辞，和上面的 class file version 不是同一句 */
      'is not supported by this version',
      'ClassMetadataNotFoundException',
    ],
  },

  /* ── 2. 缺少前置（依赖缺失）── */
  {
    id: 'missing-dep',
    gua: 'DEPENDENCY',
    cat: 'Mod',
    name: '缺少前置模组',
    src: 'D',
    srcUrl: 'https://minexhost.com/guides/missing-or-unsupported-mandatory-dependencies-forge',
    /* 刻意**不加** "Currently, " / "is not installed"：
       真实措辞是 "Currently, <modid> is not installed"，但 modid 是变长的，
       子串匹配只能截成 "is not installed" —— 那句话在资源包、启动器日志里
       也会有，泛到没法用。宁可少认也不错认，等有真实样本再说。 */
    kw: [
      /* Shockbyte 收录的真实 Forge 崩溃报告原文：
         "Missing Mods: Aroma1997Core : [1.0.2.13,)  cpw.mods.fml.common.MissingModsException" */
      'MissingModsException',
      'Missing Mods:',
      /* ⚠️ 这是**老 Forge（1.7.10–1.12.2）**的措辞，不是 Fabric 的。
         我一开始误以为它是 Fabric 的，还照着编了个 Fabric 样本去测，
         结果测出"关键词不命中"——最后查出来是**样本**写错了，不是词错了。 */
      'mods are missing, or you have the wrong versions installed',
      /* Fabric 侧依赖解析失败的两个原文片段（astroworldmc 指南） */
      'net.fabricmc.loader.impl.FormattedException',
      'but none was found!',
    ],
  },

  /* ── 3. 重复 Mod ── 本轮查证结果：0 条新增 ── */
  {
    id: 'dup-mod',
    gua: 'MOD CONFLICT',
    cat: 'Mod',
    name: '同一个 Mod 装了多份',
    src: 'D',
    /* 现有卦 4 个关键词已全覆盖（DuplicateModsFoundException /
       Found duplicate mods / Multiple entries with same mod ID / Duplicate mod）。
       这里显式记成空，是为了下次不用重复查。 */
    kw: [],
  },

  /* ── 4. Mixin 注入失败 ── 唯一有 [R] 实测样本的一类 ── */
  {
    id: 'mixin-fail',
    gua: 'MIXIN FAILURE',
    cat: '加载器',
    name: 'Mixin 注入失败（Mod 冲突）',
    src: 'R',
    kw: [
      'MixinApplyError',
      'InvalidMixinException',
      'could not find any targets matching',
    ],
  },

  /* ── 5. 加载器本身崩了 ──
     注意拆成两条：补丁里的每条关键词只能进**一个**卦。
     一条词同时进两个卦，两个卦会同时点亮，诊断结论就含糊了。 */
  {
    id: 'loader-fail',
    part: 1,
    gua: 'LOADER MISMATCH',
    cat: '加载器',
    name: 'Forge/Fabric 加载器异常',
    src: 'D',
    /* ⚠️ 刻意**不加** "net.minecraftforge.fml.loading"：
       那是 Forge 的包名，任何一份 Forge 堆栈里都有，正常日志的
       INFO 行也会出现，加进去等于把所有 Forge 日志都判成加载器崩溃。 */
    kw: [
      'ModLoadingException',
      'LoadingErrorsFound',
      'FMLModLoadingException',
      'LoaderExceptionModCrash',
      'Mod loading error has occurred',
      'Coremods are present but unloadable',
    ],
  },
  {
    id: 'loader-fail',
    part: 2,
    gua: 'BAD INSTALL',
    cat: '加载器',
    name: '加载器异常（安装损坏）',
    src: 'D',
    /* Fabric 侧：配置目录缺失 */
    kw: ['InvalidPathsException'],
  },

  /* ── 6. 内存不足 ── */
  {
    id: 'oom',
    gua: 'MEMORY',
    cat: '系统',
    name: '内存不足',
    src: 'D',
    /* 现有卦已有 java.lang.OutOfMemoryError / Java heap space /
       Could not reserve enough space，下面三条是它覆盖不到的分身 */
    kw: [
      'GC overhead limit exceeded',
      'unable to create native thread',
      'Requested array size exceeds VM limit',
    ],
  },

  /* ── 8b. 类找不到（JVM 标准异常）──
     写反样本时发现 28 卦一个都没覆盖 ClassNotFoundException，本想补上。
     ❌ 但真实语料检查立刻证伪了这条：
        [main/WARN] [mixin/]: Error loading class: vazkii/botania/... 
          (java.lang.ClassNotFoundException: vazkii.botania...)
        —— 这是 Mixin 扫描类时的**常规 WARN**，每个模组加载日志都有几十条，
        根本不是错误。加上它之后 25 份日志里 14 份正常日志被判成"文件损坏"。

     教训比这条词本身值钱：**光靠"异常类名"当关键词是不安全的**，
     因为加载器/扫描器会把它当正常的调试输出打出来。
     留在这里（而不是直接删掉）是提醒下次：要用它必须先解决"扫描噪音"，
     前提是先有真实崩溃样本证明它足够特指。 */
  {
    id: 'class-not-found',
    gua: 'CORRUPT JAR',
    cat: 'Mod',
    name: '类找不到（jar 缺文件 / 没下全）',
    src: 'X',                                   // X = 已知会误判，待真实样本
    srcUrl: '真实语料 25 份日志实测（见 real-corpus-check.js）',
    kw: [
      // 'ClassNotFoundException' —— 暂不启用，见上方说明
    ],
  },

  /* ── 7. 显卡 / 图形 API ── */
  {
    id: 'gpu',
    gua: 'GRAPHICS',
    cat: '系统',
    name: '显卡驱动 / OpenGL 不兼容',
    src: 'D',
    kw: [
      'No OpenGL context found in the current thread',
      'LWJGLException',
      'GLFW error 65542',
      'OpenGL context creation failed',
      'org.lwjgl.opengl.Display.create',
      'glfwError',
      'GL_INVALID_ENUM',
    ],
    /* ⚠️ 显卡这一类**必须**带 exclude，而且必须是**行级**排除。
       Mojang 自己每次启动都会打几十行：
         [GlDebug/]: OpenGL debug message: id=1286, type=GL_INVALID_ENUM,
                    severity=GL_DEBUG_SEVERITY_NOTIFICATION
       这是 INFO 级噪音，不是崩溃。上一轮我把它当成"6 个实例都在崩"的
       证据，结论完全错了。
       行级（不是整篇）：真崩溃日志里可能同时有噪音行和真 LWJGLException
       行，整篇作废会造成漏诊 —— 那是更严重的错。 */
    exclude: [
      'GL_DEBUG_SEVERITY_NOTIFICATION',
      'GL_DEBUG_SEVERITY_LOW',
      'GlDebug/]: OpenGL debug message',
    ],
  },

  /* ── 8. 文件 / 配置 / 存档损坏 ── */
  {
    id: 'corrupt-file',
    gua: 'WORLD DATA',
    cat: '存档',
    name: '文件或存档损坏',
    src: 'D',
    /* 现有卦已有 Corrupt region file / level.dat / Corrupted world */
    kw: [
      'Failed to read NBT',
      'Invalid NBT',
      'NBTTagEnd',
      'Compressed tag is malformed',
      'Could not read NBT tag',
    ],
  },
];

/* ============================================================
   已存在的误判修复（不是加词，是从现有卦里**删词**）
   ------------------------------------------------------------
   这是本轮写反样本时**实测撞出来的产品 bug**，不是推测：

   名讳 卦有一条关键词 "net.fabricmc.loader.impl.launch.knot.KnotClient"
   —— 那是 Fabric 的**包名**。任何一条正常的 Fabric 启动日志都有：
     [main/INFO] [net.fabricmc.loader.impl.launch.knot.KnotClient/]: Loading 84 mods
   也就是说「路径犯了忌讳」这个卦在**每一个**正常 Fabric 实例上都会亮；
   真出了 Fabric 依赖崩溃时，它还会和「断链」平手，靠卦名排序把主因抢走。

   为什么是**删词**而不是加 exclude：
   这个词唯一起作用的地方就是"它自己出现在正常 INFO 行里"这一种情况 ——
   也就是说它**只制造误判、不提供任何判别力**。名讳真正的三个信号
   （非法命名空间字符 / Invalid paths argument / .DS_Store）都还在，
   删掉包名不损失任何覆盖。

   我自己上一轮也犯过同一个错（差点加 "net.minecraftforge.fml.loading"
   当关键词），所以把"包名不能当关键词"写进 RISKY 黑名单。
   ============================================================ */
const FIXES = [
  {
    gua: 'PATH ENCODING',
    removeKw: ['net.fabricmc.loader.impl.launch.knot.KnotClient'],
    why: 'Fabric 包名，正常 INFO 行必现，只造成误判不提供判别力',
  },
  {
    gua: 'CORRUPT JAR',
    removeKw: ['ClassNotFoundException'],
    why: '实测 25 份正常日志里误触发 992 次（Mixin 扫描类的常规 WARN），本轮自己加的，自己撤',
  },
];

/* 高危词黑名单：这些串单独看没判别力，加进去只会制造误判。
   「Currently, 」「Mod File: 」这类就是前车之鉴。 */
const RISKY = [
  'Currently, ', 'Mod File:', 'found mod file ', 'malformed',
  'Error', 'error', 'Exception', 'net.minecraftforge.fml.loading',
  /* 包名/类名片段：只在堆栈或专属异常里出现，普通 INFO 行也会带，
     除非配了行级排除，否则必误判 */
  'net.fabricmc.loader.impl.launch.knot.KnotClient',
  /* ⚠️ 实测证伪的词：Mixin 扫描类时会把 ClassNotFoundException 当常规 WARN
     打出来，每个模组日志几十条。用它当关键词 = 逢模组包必误判。 */
  'ClassNotFoundException', 'NoClassDefFoundError',
  /* ⚠️ 另一条实测证伪：任何 forge 模组加载日志都有这串（ModFileParser 路径）。
     它出现在 [ModFileParser/LOADING] 这种**加载进度**行里，不是报错。 */
  'libraries\\net\\minecraft',
];

/* 覆盖范围自检：把补丁和现有卦合起来看，8 类是否都还够得着。
   require('./gua.json') 在 add-sig.js 和测试里用，纯前端用不到。 */
function coverage(gua) {
  return SIG.map(s => {
    const target = gua.find(g => g.en === s.gua);
    const have = new Set((target ? target.kw : []).map(k => k.toLowerCase()));
    return {
      id: s.id,
      name: s.name,
      src: s.src,
      gua: s.gua,
      miss: target ? [] : [s.gua],
      usable: s.kw.filter(k => !have.has(k.toLowerCase())),
    };
  });
}

module.exports = { SIG, FIXES, RISKY, coverage };
