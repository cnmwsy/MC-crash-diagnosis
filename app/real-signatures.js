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
     一条词同时进两个卦，两个卦会同时点亮，诊断结论就含糊了。

     ⚠️ 2026-10-01 修正：这里**曾经**加过 "Mod loading error has occurred"，
     结果把它挂到了「混 器」= "Forge 和 Fabric 的模组混装了"下面。
     实际上它是 Forge **每一个**模组加载崩溃的 Description 通用措辞，
     跟"混装"毫无关系 —— 玩家实测截图里就是这么被误导的：
       Description: Mod loading error has occurred      ← 通用壳
       Failure message: Mod xaerominimap requires minecraft 1.13.2   ← 真正的因
     判别力在第二行。通用壳不能当关键词，已移到 FIXES 删掉。 */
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
    kw: [
      'InvalidPathsException',
      /* 玩家真机 4 份 FML 报告都是这句 "java.lang.Exception: Mod Loading has failed"，
           但它只是壳，真正的原因在后面的 Caused by 里。
           ⚠️ Coremods 那条归 part 1（LOADER MISMATCH）了，别重复加 ——
           add-sig.js 会因为跨卦重复词直接拒绝执行。 */
      'Mod Loading has failed',
    ],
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

  /* ── 5b. 模组版本 vs 游戏版本不匹配 ──
     这是继 Mixin 之后**第二个有 [R] 实测样本**的类别，样本就是玩家
     2026-10-01 那次：把 1.19.4 版 Xaero 小地图塞进 1.21.11 实例。

     命中的两行成对出现，是 Forge 报版本冲突的标准措辞：
       Failure message: Mod xaerominimap requires minecraft 1.13.2
               Currently, minecraft is 1.21.11

     为什么以前没查出来：上一轮我嫌 "Currently, " 太泛，把这个关键词删了。
     教训 —— 泛不泛要**连着后面的内容**一起看，
     "Currently, minecraft is" 里的 "minecraft is" 已经把它限定死了。 */
  {
    id: 'mod-version-mismatch',
    gua: 'VERSION CONFLICT',
    cat: 'Mod',
    name: '模组版本和游戏版本对不上',
    src: 'R',                                  // 玩家真机实测样本
    srcUrl: '玩家实例 1.21.11-Forge_61.2.1 的 crash-2026-10-01_07.38.54-fml.txt',
    kw: [
      'requires minecraft',
      'Currently, minecraft is',
    ],
  },

  /* ── 6b. GeckoLib 自定义实体崩溃 ──
     这是玩家真机上**出现频次最高的一类**（21 份报告里 13 份是它），
     之前一条卦都没覆盖，所以 App 一律报"这份报告里没有我认识的问题特征"。

     典型形态：模组用 GeckoLib 做自定义实体渲染，运行时去取动画/模型文件，
     但那个文件在 jar 里按约定路径找不到（GeoModel / BakedAnimationCache），
     或者 RenderState 类型配错（ClassCastException），或者返回 null。
     **这类错误几乎都是模组作者自己的资源打包/声明问题**，不是玩家能改的，
     所以修复文案必须说清楚"这是模组的问题，只能等作者修或换版本"。 */
  {
    id: 'geckolib-entity',
    gua: 'MOD BUG',
    cat: 'Mod',
    name: 'GeckoLib 自定义实体崩溃（模组自身问题）',
    src: 'R',                                  // 玩家真机 13 份实测
    srcUrl: '玩家实例 1.21.11-Forge_61.2.1 模组测试，2026-10-06 ~ 10-07 共 13 份报告',
    kw: [
      'Unable to find animation file',
      'Extracting render state for an entity',
      'BakedAnimationCache',
      'GeoModel.getBakedAnimation',
      'LivingEntityRenderState cannot be cast',
      'AnimationController.checkControllerState',
    ],
    fix: '这是模组**自己**的问题，不是你装错了什么：模组要用的动画/模型文件没按 GeckoLib 的路径打进 jar，或者渲染状态类型配错了。你只能换这个模组的版本，或者等作者修复。',
  },

  /* ── 8b. 配置文件 JSON 坏了 ── */
  {
    id: 'bad-json-config',
    gua: 'CORRUPT JAR',
    cat: 'Mod',
    name: '配置文件 JSON 损坏',
    src: 'D',
    srcUrl: '玩家真机 2026-10-07_05.42.53 报告（JsonParseException）',
    kw: [
      'JsonSyntaxException',
      'MalformedJsonException',
      'JsonParseException',
      'Expected a string but was',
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
  {
    gua: 'LOADER MISMATCH',
    removeKw: ['Mod loading error has occurred'],
    why: '这是 Forge 每个模组加载崩溃的 Description 通用措辞，跟"混装"无关；挂错卦会让玩家看到"Forge和Fabric混装了"这种误导结论',
  },
];

/* ============================================================
   精度修补（第二轮）· 全部来自真实语料实测
   ------------------------------------------------------------
   触发：把 25 份真实日志喂进去，发现 24 条关键词在正常日志上误触发、
   累计 1606 次。逐条看证据后分类：

     真误判源 13 条 —— 加 exclude 或直接删词
     疑似真阳性 10 条 —— **不动**（见下方 PRESERVE）

   ⚠️ 重要前提：exclude 是挂在**卦**上的，不是挂在词上的。
      所以只有在"该卦所有关键词都是噪音"或"噪音有共同上下文标记"时，
      才能加卦级排除。否则必须删词 —— 否则为了压掉一条坏词，
      会把同卦的好词一起打死。

   每条都写了证据。改词前请先看 why，别凭印象。
   ============================================================ */
const PRECISION = [
  /* ⚠️ 下面所有规则都按 `en` 匹配，并且**会应用到所有同名 en 的卦**。
     原因：gua.json 里 en 并不唯一 —— `WORLD DATA` 有埋骨、尘垢两卦，
     `MIXIN FAILURE` 之类将来也可能拆多条。早先按 en 只改第一个卦，
     导致 `Chunk loading` 的删除规则**静悄悄没生效**（写了等于没写）。
     需要精确到单卦时用 `guaName` 字段。 */
  /* ── 1. 焦土 ASSET：939 次，占总量 58%，最严重 ──
     4 个关键词（Failed/Unable to load model、Missing model、ModelLoader）
     全部只出现在**资源重载阶段**的 WARN/DEBUG/ERROR 行里：
       Exception loading blockstate definition: ... missing model for variant
       [ModelBakery/]: Unable to load model: 'xxx' referencing missing ...
       [ModelManager/]: Failed to load model xxx:models/custom/xxx.json
       [mixin/]: Mixing MixinEntityModelLoader ... into ...
     资源/模型加载失败在 MC 里**从不致命**（游戏会把它渲染成紫黑格子继续跑），
     拿它当"错误类型"就是纯粹的噪音。
     代价：焦土卦在实践中基本变成空卦。这是如实反映，不粉饰。 */
  { gua: 'ASSET', exclude: [
    'blockstate definition', 'ModelBakery/', 'ModelManager/', '[mixin/]',
    'WARN]', 'DEBUG]',
    /* 剩下这批长这样，没有 ModelManager 前缀、还是 ERROR 级：
       [Worker-Main-2/ERROR]: Failed to load model bucket_of_frog:models/item/cold.json
     特征是冒号后跟模型路径 :models/ 。 */
    ':models/',
  ], why: '资源/模型重载告警，游戏照常跑，实测 939+3 次误触发' },

  /* ── 2. 空囊 RESOURCE PACK：178+155 = 333 次，占总量 21% ──
     两批噪音：
       [ResourcePackLoader/CORE]: Generating PackInfo named mod:xxx ...   (DEBUG 扫描进度)
       [Render thread/INFO]: Reloading ResourceManager: vanilla, ..., fabric (aclodgrabber, ...)
       resourcepackoverrides 8.0.3
     `resourcepack` 这个 12 字符的词太短，会撞上模组 id 里的各种组合。
     而同卦的 `Maybe try a lower resolution resourcepack` 才是真正的报错原文，
     删掉短词不影响覆盖。 */
  { gua: 'RESOURCE PACK', exclude: [
    'ResourcePackLoader/CORE',
  ], removeKw: ['resourcepack'],
    why: 'resourcepack 12 字符太短，撞模组 id（resourcepackoverrides / Reloading ResourceManager 列表）；实测 333 次' },

  /* ── 3. 遥断 CONNECTION：133 + 71 次 ──
     `disconnect` 命中的是 Sodium 的着色器补丁提示：
       to fix waving water disconnecting from other water blocks
     —— 一模一样的行刷了 133 遍。**这是子串事故，不是判别力不足**：
     删词是最干净的修法。删掉后同卦还有 Connection reset /
     NetworkException / Internal Exception / Timed out 撑着。

     `Timed out` 71 次里逐行看过，**约 59 次是模组在后台拉数据**：
       java.net.http.HttpConnectTimeoutException: HTTP connect timed out   (16)
       Caused by: java.net.ConnectException: HTTP connect timed out        (16)
       Cannot read file from 'https://raw.githubusercontent.com/...'
       Failed to fetch contributors data from url https://...
       io exception while checking patreon/versions: Read timed out
     剩下约 12 次是**真的**在连 MC 服务器：
       io.netty.channel.AbstractChannel$AnnotatedConnectException:
         Connection timed out: getsockopt: LAPTOP-.../26.240.183.73:25565
     所以只排"明确是 HTTP 客户端"的那些，25565 那种原样保留 ——
     宁可漏一次远端 HTTP 超时，也不能把真服务器掉线判没了。 */
  { gua: 'CONNECTION', removeKw: ['disconnect'],
    exclude: [
      'io exception while checking',
      'HttpConnectTimeoutException', 'HttpTimeoutException',
      "Cannot read file from 'http", 'Failed to fetch contributors data from url',
    ],
    why: '子串事故 disconnect(133)；Timed out 里 59/71 是模组后台 HTTP 超时，保留 25565 服务器超时' },

  /* ── 4. 渊薮 MISSING FILES：122 次 ──
     `libraries\net\minecraft` 命中的是 Forge 模组发现的加载进度行：
       [ModFileParser/LOADING]: Considering mod file candidate E:\...\libraries\net\minecraft...
       [ModFileParser/LOADING]: Mod file E:\...\libraries\net\minecraftforge\fmlcore...
     任何 Forge 实例启动都会刷几十条。同卦另外 3 个词
     （contained no existing paths / Couldn't find any version / Failed to load libraries）
     都很具体，删掉这条不影响覆盖。 */
  { gua: 'MISSING FILES', removeKw: ['libraries\\net\\minecraft'],
    why: 'Forge ModFileParser 加载进度行，任何 Forge 实例都刷，实测 122 次' },

  /* ── 5. 失和 VERSION CONFLICT：23 次 ──
     `Failed to load mod` 是 `Failed to load model` 的**子串** ——
     100% 的命中都是资源加载，不是模组版本冲突。
     改成删词会连 Forge 真实的 "Failed to load mod xxx" 一起丢掉，
     所以用行级排除更精确：噪音行的特征是 "Failed to load model"。 */
  { gua: 'VERSION CONFLICT', exclude: [
    'Failed to load model',
  ], why: 'Failed to load mod 是 Failed to load model 的子串，实测 23 次全是噪音' },

  /* ── 6. 悬机 TIMEOUT：35 次 ──
     裸 `Watchdog` 命中两种噪音：
       Option 'mixin.feature.integrated_server_watchdog' overriden ...   (WARN 配置项)
       Found valid mod file fullstackwatchdog-1.0.1+1.19.2-forge.jar   (DEBUG 模组名)
     同卦的 ServerWatchdog / A single server tick took / running for over
     保留不动。 */
  { gua: 'TIMEOUT', exclude: [
    'integrated_server_watchdog', 'fullstackwatchdog',
  ], why: '命中 watchdog 配置项名和 watchdog 模组名，实测 35 次' },

  /* ── 7. 越界 INDEX ERROR：57 次 ──
     KubeJS 配方解析和 geckolib Molang 解析会打大量
     IndexOutOfBoundsException 的 WARN/INFO，都是模组内部容错，游戏照常跑。
     真正的数组越界崩溃会出现在 crash-report 的堆栈里，不长这样。 */
  { gua: 'INDEX ERROR', exclude: [
    'Error parsing recipe',
    /* ⚠️ 坑：日志里是 `[STDERR]:`（冒号），不是 `[STDERR/]`（斜杠）。
       两种都见过，所以只写 STDERR 三个字，两种形式都能覆盖。 */
    'STDERR',
  ], why: 'KubeJS/geckolib/音效 解析告警，游戏照常跑，实测 57+8 次' },

  /* ── 8. 错杂 CONFIG CORRUPT：2 次 ──
     `nightconfig` 命中的是配置文件**监视线程**的堆栈帧：
       at com.electronwill.nightconfig.core.file.FileWatcher$WatcherThread.run
     这只是"nightconfig 在跑"，不是"配置坏了"。同卦另两个词很具体。 */
  { gua: 'CONFIG CORRUPT', exclude: [
    'FileWatcher',
  ], why: '命中 nightconfig 监视线程堆栈帧，不是解析失败，实测 2 次' },

  /* ── 9. 尘垢 WORLD DATA：1 次 ──
     `Chunk loading` 命中的是成功消息：
       Async chunk loading for player lichaohong completed
     同卦的 Cannot join world / Cannot deserialize / corrupted chunk 才是真信号。 */
  { gua: 'WORLD DATA', removeKw: ['Chunk loading'],
    why: '子串事故：命中 "Async chunk loading ... completed" 这条成功消息' },

  /* ── 10. 障目 GRAPHICS：1 次 ──
     `OpenGL error` 命中的是每次启动都会**无条件打印**的提示语：
       [Render thread/INFO]: Creating GLProxy... If this is the last message
       you see there must have been an OpenGL error.
     它不是报错，是一句"如果这行之后日志就断了，说明前面有 GL 错误"的引导语。
     真正的 GL 报错在更前面的行里，长得完全不一样。 */
  { gua: 'GRAPHICS', exclude: ['Creating GLProxy'],
    why: 'Creating GLProxy 提示语每次启动都打（条件性提示，非报错），实测 1 次' },
];

/* ============================================================
   刻意**保留**的命中（看起来像误判，但证据表明是真阳性）
   ------------------------------------------------------------
   改这些之前请先想清楚，否则会制造漏诊：
     · 迷阵 MIXIN FAILURE（18 次）—— 来自 epicfight 真正崩过的实例。
       那两份日志崩完之后也写了退出标记，被我的粗分类归成"正常"。
       这是**真阳性**，动它就是制造漏诊。
     · 遥断 Connection reset / 旧典 NoSuchMethodError / 埋骨 level.dat
       —— 都是 `Caused by: ...` 开头的真异常链。
     · 名讳 .DS_Store / Non [a-z0-9_.-] character in namespace
       —— 资源包里的文件确实命名不合法，只是 MC 会"ignoring"跳过。
       对整合包玩家来说这是真问题（可能导致资源不加载）。
     · 障目 OpenGL error —— **已移出本名单**：实为每次启动都无条件打印的
       "Creating GLProxy... If this is the last message you see there must have
       been an OpenGL error." 提示语，属噪音，已改为 exclude。
       （我第一遍把它当成"真警告"判断错了，是被反样本测出来的。）
   ============================================================ */
const PRESERVE = [
  'MIXIN FAILURE: InvalidInjectionException / Critical injection failure / mixin apply / could not find any targets matching',
  'CONNECTION: Connection reset',
  'INCOMPATIBLE: NoSuchMethodError',
  'WORLD DATA: level.dat',
  'PATH ENCODING: .DS_Store / Non [a-z0-9_.-] character in namespace',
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

module.exports = { SIG, FIXES, PRECISION, PRESERVE, RISKY, coverage };
