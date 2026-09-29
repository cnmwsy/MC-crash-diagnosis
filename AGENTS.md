# AI 改代码的规矩（AGENTS.md）

> 这个文件会跟着 Git 走，换机器、换 AI 都能读到。**改代码前先读它。**

---

## 0. 每次动手前（硬性）

```bash
git status                    # 1. 看有没有别人/上次的未提交改动
git log --oneline -3          # 2. 看最近做到哪
node app/test-extreme.js && node app/test-watch.js && \
node app/test-locate.js && node app/test-divine.js && node app/test-cases.js
                              # 3. 确认当前是干净的（exit 全 0）
```

**工作区不干净就先别动手**——覆盖别人的改动比写新功能危险。

---

## 1. 分支规则

| 分支 | 用途 | 谁能直接推 |
|---|---|---|
| `main` | **稳定可跑**的版本，只接受合并 | 人 / 主 Agent |
| `release` | 打包验证分支，打 exe 在这里 | 发布 Agent |
| `ui-mc-style` | UI / 视觉改动 | UI Agent |
| `brand-name` | 命名 / 文案 / 元数据 | 发布 Agent |
| `experiment` | 试水，随时可弃 | 任何人 |

```bash
git checkout -b 某某改动     # 从 main 开新分支
# ...改代码...
node app/test-*.js           # 必须全绿
git add <明确的文件>          # 别 git add .
git commit -m "说明"
git checkout main && git merge 某某改动
```

**禁止**：在 `main` 上直接改代码；一次 `git add .` 混进无关文件。

---

## 2. 修改纪律

- **一次只做一件事**。不要"顺便重构一下"。
- **不要覆盖式重写大文件**。改 `index.html` / `renderer.js` 用精确替换，
  不要整文件覆写——这两���文件是当前最容易被改坏的（见下方事故记录）。
- **改完必须报文件清单**：`改了哪几个文件、每个改了什么、测试结果`。

---

## 3. 这个项目里踩过的坑（别再踩）

| 事故 | 症状 | 根因 |
|---|---|---|
| `build.files` 漏 `divine.js` | 打包后推演浮层 404，功能全废 | dev 模式读源目录，**测不出来** |
| 删函数用跨行正则 | 36827→18791 字节，20 个函数消失，`node --check` 还通过 | 语法合法但内容错位 |
| 括号配对删函数算错结束位置 | 连带删掉 `const STAGES` → 分析静默失败 | 结束位置算错 |
| 重建 body 漏元素 id | `Cannot set properties of null` | 手写 HTML 容易漏 |
| `catch` 只弹 3 秒 toast | 异常被吞，界面"没反应"也看不出原因 | 现在有 `window.__errs` |

**核心教训**：这个项目的启动链是 `await` 链，**任何一处抛异常都会静默卡死**。
光看界面只知道"没反应"，不知道卡在哪。排查第一步永远是读 `window.__errs`。

---

## 4. 验证纪律

```bash
# 功能验证（必跑，264 项）
cd E:\MC崩溃诊断App\app
node test-extreme.js   # 68  诊断内核/等级/拖放
node test-watch.js      # 10  实时盯梢
node test-locate.js     # 19  元凶 jar 定位
node test-divine.js     # 79  六爻推演
node test-cases.js      # 78  端到端（3 真实报告 + 5 合成样本）

# 打包后必须验的（dev 测不出来）
node _intermediate/check-files.js   # 运行时依赖是否都在 build.files 白名单里
```

**打包后还要确认**：
- exe 能启动、窗口 1100×750
- 顶栏显示的是**该实例的版本号**
- `%APPDATA%\<productName>\config.json` 还在（改名会改这个路径）

---

## 5. 截图纪律

`PrintWindow` 抓 Electron 窗口**会失真**（颜色错、元素丢帧）。
必须用 `main.js` 里已有的 `capturePage` 通道：

```powershell
$env:UI_SHOT="E:\路径\out.png"; $env:UI_SHOT_DELAY=30000
npx electron . --auto
```

怀疑"CSS 没生效 / 元素不见了"时，**先读 DOM 证伪**（`getComputedStyle`、
`querySelectorAll` 数量），不要直接改 CSS——我曾差点把一个渲染失真当成风格跑偏。

---

## 6. 不能碰的东西

- **不要删 `assets/char.png` / `char-head.png`**（方块算卦先生）
- **不要删 `divine.js` 或改卦算法**（`test-divine.js` 79 项锁死，卦表对过《序卦传》）
- **不要把卦象台词改成随机文案**——台词必须由真实诊断生成，否则界面会说出和结论矛盾的话
- **不要改 `gua.json` 的 `sev`/等级映射**（`test-extreme.js` 锁死，含"禁紫档"）
