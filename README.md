# Lean 审计

这个目录是 woslicer-dx core 的可选审计，只在本机由你运行。`run.mjs` 从 core 的 TypeScript 源码生成 Lean 模型，再检查两件事：模型和真实代码在抽样输入上结果相同；手写的定理对模型成立。

目录放在所有仓库之外，不进 CI。其他贡献者不需要安装 Lean，也不需要知道它。目录本身是一个独立的本地 git 仓库，没有远端。

## 运行

需要：

- elan。`lean-toolchain` 固定了 Lean 4.37.0。项目没有 Mathlib 等依赖，可以离线构建。
- Node。
- core 已经执行过 `npm install`。`run.mjs` 用 core 里的 `typescript` 包解析源码。

```sh
node run.mjs                            # 审计 ../core 当前的工作区
node run.mjs --core ../core-invariants  # 审计另一个检出或工作树
```

其他选项：`--samples <数量>` 是每个函数的样本数，默认 400；`--seed <数字>` 是随机种子，默认 1。

首次运行约 90 s，大部分时间花在 `restricted_step_roundtrip` 的证明上。之后 Lake 复用结果：生成的模型和定理文件没变时，一次运行约 3 s。

退出码：0 表示 PASS，1 表示 FAIL，2 表示 STALE（没有失败项，但有目标没检查）。`run.mjs` 只读取 core，不写入。

## 读结果

通过时的输出：

```
Numbering  src/core/formats/numbering.ts
  model    validId, wrap, stepId, markerNextId
  samples  595 agree, 0 outside the model, 0 disagree
  building 2 theorems (a cold build can take a few minutes)
  proved   restricted_step_roundtrip
  proved   extended_step_roundtrip

PASS
```

- `model`：从源码抽取成 Lean 的函数。
- `samples`：用同一组输入分别调用真实 TS 和 Lean 模型。`agree` 是结果相同。`outside the model` 是模型不作判断的输入，比如中间值超出 ±2^53。`disagree` 是结果不同。
- `proved`：定理成立，而且只依赖 Lean 的三个标准公理（`propext`、`Classical.choice` 和 `Quot.sound`），没有 `sorry`。

出问题时按下表处理：

| 输出 | 含义 | 处理 |
|---|---|---|
| `STALE model: … unsupported …` | core 的代码用了抽取器不支持的写法 | 扩展 `extract.mjs`，或删掉这个目标的定理。不要为此改 core |
| `FAIL samples` | 模型和真实 TS 的结果不同，`extract.mjs` 或 `Audit/Js.lean` 有错 | 修 `extract.mjs` 或 `Audit/Js.lean` |
| `FAIL theorem <名称>` | 定理在当前模型上不成立，或证明脚本失效 | 见下一节 |
| `OUTSIDE` 行 | 模型不作判断的样本 | 检查 TS 在这些输入上是否依赖浮点舍入 |

## 定理失败时

样本一致时，先假定模型和代码一致。这时失败只有三种原因：

1. 代码回归：行为确实错了。在 core 里修，并加一个普通测试，期望值来自手算。提交信息不提 Lean。e1b070b 就是这样处理的。
2. 行为有意改变：定理的陈述过时了。改写或删除定理，git 保留旧版本。
3. 证明脚本失效：行为没变，只是代码结构变了。有空再修证明，不急。

`lake build Audit.<目标>` 显示完整报错。要区分第 1 种和后两种，在 core 里为可疑输入写一个具体的测试，或者在 Lean 文件里用 `#eval` 试几个输入。

## 规则

下面几条保证审计不拖慢别人，也不拖慢迭代：

- 不进 core：不加文件、依赖、npm 脚本或 CI，也不在 AGENTS.md 里提它。
- 不为审计改 TS。抽取器不支持某种写法时，扩展抽取器，或者放弃这个目标。
- 审计发现的问题，用 core 的普通测试锁住。CI 里的测试负责挡住回归，这里只负责发现。
- 只给很少改动的领域事实写定理，比如编号规律、切片序号，以及 `.wos` 和 `.bmh` 的往返。界面状态、恢复数据和导出流程交给 core 的属性测试。
- 失败不阻塞发布。失败是一个复查点，按“读结果”和“定理失败时”两节处理。
- 每个 beta 发布前跑一次。改了 `targets.json` 列出的文件后，也可以跑。

## 信任基础

Lean 只检查证明。下面几项 Lean 不检查，结论依赖它们：

- `Audit/Js.lean`：JavaScript 数字模型。每条规则的理由写在文件开头。
- `extract.mjs`：翻译器本身没有证明。每次运行的样本比对是对它的抽查。
- 定理的陈述：Lean 只保证写下的那句话成立。陈述写窄了或写错了，Lean 发现不了。
- 版本：结果只对应运行时 core 的那个提交和工作区。

## 文件

| 路径 | 内容 | 来源 |
|---|---|---|
| `targets.json` | 要抽取的源文件和函数 | 手写 |
| `extract.mjs` | TypeScript 子集到 Lean 的翻译器 | 手写 |
| `run.mjs` | 审计入口 | 手写 |
| `Audit/Js.lean` | JavaScript 数字模型 | 手写，属于信任基础 |
| `Audit/Lemmas.lean` | 证明用的改写规则 | 手写，Lean 已证明 |
| `Audit/Fidelity.lean` | 样本比对和输出 | 手写 |
| `Audit/<目标>.lean` | 定理 | 手写 |
| `Audit/Gen/` | 生成的模型、样本和公理检查 | 每次运行重新生成，不进 git |

## 加一个目标

1. 在 `targets.json` 加一项。键名同时是 Lean 命名空间和定理文件名。`source` 是相对 core 的路径。`functions` 列出要抽取的函数，被调用的函数写在前面。`fuel` 可选，是自递归的展开上限，默认 4。
2. 运行 `node run.mjs`。出现 STALE 时，说明代码超出了抽取器支持的子集，子集写在 `extract.mjs` 开头。扩展抽取器；新运算需要的数字规则写进 `Audit/Js.lean`，并写明理由。
3. 在 `Audit/<目标>.lean` 写定理：导入 `Audit.Gen.<目标>` 和 `Audit.Lemmas`，放进 `namespace <目标>`。

样本只调用导出的函数，而且源文件不能导入其他模块。

## 发现记录

| 日期 | 发现 | core 中的修复 |
|---|---|---|
| 2026-12-16 | extended 编号先相加再取模。步长接近 2^53 时，两数之和超出精确范围：`stepId(2, 2 ** 53 - 1, 'extended')` 返回 608，正确值是 609 | e1b070b，测试 `extended numbering stays exact at the largest accepted step` |
