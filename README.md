# MapAtlas

MapAtlas 是一个运行在本机回环地址的自有源码映射交接台。它将演练脚本的登记源段拼入可直接阅读的浏览器脚本，同步写出标准 Source Map v3。浏览器在执行脚本时采集演练现场。交接服务将栈坐标映射回源码，再逐段核实手选范围的来源及所需现场证据。

同一段登记原稿在生成脚本中出现多次时，除了按连续窗口签发单个选区，还可以按责任区发起「副本领取」：一次签发领取该登记原稿范围内的**全部完整副本**。被映射锚点拆成若干相接片段的同一副本合并计为一份；独立副本之间无关的生成文字（其他责任区正文、拼装注释等）不进入票据；只复制了选区一部分的出现会标为「部分」并单列。没有完整副本、或完整副本所在责任区缺少浏览器现场时不能签发。下载留存的副本票据若少了一份完整副本，`check-receipt` 会对照本地出版物独立查出，即使票据哈希被重新计算。

## Windows 本机运行

需要 Node.js 22.14 或更新版本。仓库没有 npm 第三方依赖。用 PowerShell 在本目录运行。

```powershell
npm.cmd ci --offline --no-audit --no-fund
npm.cmd run build
npm.cmd test
npm.cmd start
```

打开 http://127.0.0.1:4177 。默认读取 `dist/current.json` 选中的构建。用 `npm.cmd start -- --port 4188` 更改端口。按 Ctrl+C 停止。

1. 保持默认「东西连测」，先点「检查选区」。两段源文在生成文件同一行相接，但还缺少现场。
2. 点「采集现场」。真实浏览器运行演练并记录三个 Error 栈。东西两个责任区可以签发。点「签发交接包」并下载 JSON——这是按连续窗口领取的旧版选区票据。
3. 选择「跨站边界」后再次签发。夹在西区和收尾源码之间的拼装注释没有源位置，页面列出缺口并搁置交接。
4. 在「源码反查」的责任区下拉中选「东区读数」。面板列出该原稿的全部出现：样例中 `survey/east.js` 的同一个 5 行函数在生成脚本里有两份完整副本（分别位于第 2–6 行与第 16–20 行，每份由 62 个相接映射片段组成，合并计为一份），状态徽标为「完整」；点每行的生成范围仍可把该副本填入脚本文字框做单段检查。
5. 采集过现场后，点面板下方的「一次签发全部 2 份完整副本」（或控制栏的「签发责任区全部副本」）。一次签发会把两份不相邻的完整副本同时收入同一张 `kind: "copies"` 票据，副本之间的 `/* station separation */`、西区正文等无关生成文字不会进入。票据清单逐份展示生成范围、原稿范围、映射段数、长度与所属现场；下载的 JSON 可用 `check-receipt` 离线复核。
6. 若某责任区只有只复制了原稿一部分的出现，面板与票据会把它标为「部分」并在 `partialCopies` 中单列，不纳入领取；若一份完整副本都没有，或该责任区没有任何被接受的浏览器现场，副本签发会被搁置，`#inspection` 列出 `no-complete-copy` / `missing-witness` 等待处理项。

## 命令行入口

```powershell
npm.cmd run atlas -- preflight
npm.cmd run atlas -- locate --at 2:1
npm.cmd run atlas -- trace --window transect
npm.cmd run atlas -- trace --from 2:1 --to 2:11 --json
npm.cmd run atlas -- occurrences --region east
npm.cmd run atlas -- check-receipt --receipt PATH_TO_DOWNLOADED_JSON
npm.cmd run atlas -- help build
```

不同的本地交付用 `build --workspace <目录> --out <目录>`，然后用 `serve --out <目录>` 读取。演练目录由 `workspace.json` 和 `originals/` 组成，结构见 `sample/`。本地配方里的自有演练脚本会在浏览器里执行。仅使用自己编写或确认可执行的本仓合成脚本，正文和拼装段使用 LF。浏览器入口为 `globalThis.mapAtlasRun`，现场以 `globalThis.atlasObserve(label, error.stack)` 记录。

行和列在界面与命令行从 1 起算，在 JSON 和 v3 映射里从 0 起算。范围为左闭右开，列按 UTF-16 计算。源码映射锚点提供起点，选区还须逐段满足正文一致、责任区登记及现场证据。交接票号用于一致性检查，会话记录保存在服务进程内。通过页面下载的 JSON 可以脱离当前浏览器会话复核内容与本地构建的对应关系。

## 副本领取与离线完整性

按责任区发起的副本票据带有 `kind: "copies"` 与 `claim`（责任区、源文件、原稿范围），并包含三个清单：

- `copies`：该原稿范围内的**全部完整副本**，每条记录绝对生成偏移 `from/until`、生成点范围、原稿点范围、映射段数 `anchors`、正文 `text`、摘要 `digest` 与落在该副本跨度内的现场 id；
- `partialCopies`：只覆盖原稿范围一部分的出现，必须逐条标明；
- `excerpts`：与 `copies` 一一对应的源码摘录，便于离线阅读。

票据不保存副本之间的生成文字：核对时 `check-receipt` 会从本地出版物（bundle + Source Map + 原稿）重新构建副本清单，按不可变的绝对偏移把票据记录与重建出的完整/部分副本逐一匹配，并重新走查每份副本的映射推进、正文与摘要、现场栈坐标和责任区分配。因此：

- 删掉票据中的一份完整副本，即使同步重算票号 `id = sha256(JSON.stringify(去掉 id 的票据))`，离线复核仍会报 `receipt-copy-missing`（明细给出缺失副本的生成起点）；
- 直接改内容而不重算票号，还会额外报 `receipt-digest`；
- 删掉或伪造部分副本分别报 `receipt-partial-missing` / `receipt-partial-unknown`；
- 旧的连续选区票据（无 `kind`/`claim`）仍走原有核对路径，行为不变。

`occurrences --region east` 现在输出每份出现的状态（`完整`/`部分`）、合并后的映射段数与长度，以及完整/部分计数；加 `--json` 可用于脚本。新增的 `tests/copies.test.mjs` 覆盖样例双副本合并、一次签发全部副本、现场闸门、合成的「两完整 + 一部分」与「仅部分」工作区、哈希重算篡改和 CLI 子进程离线查出缺失副本；`tests/browser.mjs` 也在真实 Chromium 中走了一遍副本签发、下载、CLI 复核与篡改检测。

## Chromium 验证

```powershell
npm.cmd run build
npm.cmd run test:browser
```

探针自动寻找本机 Chrome 或 Edge（Linux 下还会尝试 `/usr/bin/chromium`、`/usr/bin/chromium-browser`、`/usr/bin/google-chrome`、`/usr/bin/google-chrome-stable`），可用 `MAP_ATLAS_CHROMIUM` 指定绝对路径。它以 `--no-sandbox --disable-dev-shm-usage` 启动临时配置的 headless Chromium（容器内必需），打开回环页面，读取页面报告、脚本与映射的 Resource Timing，实际点击签发、副本领取和下载并复核票据。可把 JSON 证据写到指定文件，例如先设置 `$env:MAP_ATLAS_EVIDENCE = '..\author\browser-evidence.json'`。
