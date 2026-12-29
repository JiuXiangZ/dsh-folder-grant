# dsh-folder-grant
[English](README.en.md) | 中文

一个极其轻量的写给 DeepSeek Harness 的小插件。
DeepSeek Harness 原生只能选取单一文件夹作为工作区，而沙箱为什么不能包括多个平行的文件夹呢？
实现方式是给 DeepSeek Harness 的一个主工作目录额外授权几个可写文件夹。在同一个工作区下附加一次后，之后当前工作区下开的会话、以及它派生的子 agent 都可以使用这些附属文件夹。
由于希望保持功能单纯，跨版本泛用性和插件兼容性，我们的做法是往沙箱的写白名单里添加条目，不替换任何 provider，也不修改会话的工作目录。
我们主要希望高度泛用和不冲突性，在有稳定 DeepSeek Harness 版本的时候再考虑 ui 入口，并一直提供对应的无 UI 版本，定位是功能足够单纯足够轻巧，可以轻易的纳入其他工具系统中（统一的 UI 出口），这才是我们的核心价值。

如果不介意版本限制并希望更多功能，可以考虑 dsh-plugin-multi-root-workspace 等已有相关工作。
如果希望 UI 和轻量级，可以考虑 dsh-extra-folders 的工作。

## 它是怎么起作用的
DSH 每次判断「能不能写」都基于一份策略：

```ts
{ mode: 'workspace-write', workspaceRoot, additionalWritableRoots?, sessionId? }
```

插件做的事就是在获得授权的情况下往 `additionalWritableRoots` 加一条：

```js
const outcome = await ctx.approval.request({
  agent, toolName: 'grant_write_dir',
  reason: `Allow this session to write under ${dir}`,
  displayReason: { en, zh },   // 审批界面按当前语言挑一条
  signal,
})
if (outcome !== 'allowed-once') return { granted: [] }

ctx.sandboxPolicy.registerWritableRoot(agent.session, dir)
const after = ctx.sandboxPolicy.resolve({ session: agent.session }) // 回读确认
```

授权就是宿主进程里一个 Map 的条目。没有复制文件，也没有挂载或换根。

## 插件约束

为了广泛参与其他的组合，约束比功能列表更重要。

- **无客户端部分**：没有 `dsh.client`、没有 React、没有插槽、没有样式，也不需要构建。只要有工具注册表、沙箱策略和审批通道就能跑——桌面端、`dsh web`、headless、SDK 宿主都行。
- **无运行时依赖**：`tools.js` 只用 `node:fs`、`node:os`、`node:path`，`index.js` 多一个 `@deepseek-ai/dsh-tools` 用来 `defineTool`。
- **做加法**：调用 `ctx.sandboxPolicy.registerWritableRoot`，不替换 `ctx.fs` / `ctx.sandbox`，所以跟替换 provider 的插件不冲突。
- **触点**：`ctx.tools.register`、`ctx.approval.request`、沙箱策略服务、一个 `agent/pre-step` 监听。
- **profile 里不留存**：状态是 `$DSH_HOME/storages` 下的一个 JSON，按工作目录分键，原子写。删掉插件等于没装过。
- **刹车**：宿主缺方法时，激活阶段写日志并直接返回，不会出现「装上了但没用」的状态。

## 安装

从 [Releases](https://github.com/JiuXiangZ/dsh-folder-grant/releases) 下载最新的 `dsh-folder-grant-<版本>.tgz`，然后：

```powershell
dsh plugin --profile desktop add "file:<下载目录>/dsh-folder-grant-<版本>.tgz"
```

也可以从源码自己打包（`pnpm pack`），再用同样的方式安装。

`package.json` 里写了 `engines.dsh`，不匹配的宿主会拒绝安装。范围是 `>=0.2.2-rc.2 <0.5.0-0`；下限不是估的，`@deepseek-ai/dsh-sandbox-policy` 到 `0.2.2-rc.2` 才有 `registerWritableRoot`，再往前的版本里没有这个方法，装上也不会工作。实跑验证用的是 `0.2.2-rc.5`、`0.3.0-rc.2`、`0.3.0-rc.4`、`0.3.0-rc.5` 和 `0.4.1-alpha.1`。

## 使用

会话中说一句：
> 把 D:\Obsidian\Vault 加到这个会话能写的地方

调用 `grant_write_dir`，点一次同意，这个工作目录下的文件工具就能写进去。每个工作目录默认最多 16 个，可用 `maxRoots` 调整。

撤销：

> 把那个目录的写权限去掉

`revoke_write_dir` 不带参数会清掉这个工作目录的全部授权。

## 侧栏入口

用 Web 或桌面界面时，左侧栏会多一个「可写目录」入口。点开是各工作区记住的额外可写目录，按工作区分组，每一行可以撤销。底部选一个打开中的对话、填一个绝对路径，就把这个目录加给它；这一下是你自己点的，不弹审批。会话里让 agent 调 `grant_write_dir` 仍然要审批。

这个入口要 `0.3.0-rc.2` 起的宿主。更早的版本只有工具，功能不受影响。

DSH 0.3 的 Chat 预设只给网页搜索和抓取工具，所以 Chat 模式下 agent 调不了 `grant_write_dir`，侧栏页面照常可用；要在会话里授权就开 Standard。

## 覆盖到哪，没覆盖到哪

能力边界表。只有前两行来自可写白名单，下面那些都锚在会话的工作目录上。

| 能力 | 附加目录里 | 原因 |
|---|---|---|
| `write` / `edit` | 可以（审批后） | 授权扩大了写策略 |
| `read` | 一直可以 | 读不受文件沙箱限制 |
| `glob` / `grep` | 可以，但要传绝对路径 | 搜索工具接受任意绝对根 |
| `AGENTS.md` 发现 | 不行 | 从工作目录往上找 |
| skills 发现 | 不行 | 只扫固定的四个位置 |
| `@` 文件补全 | 不行 | 候选索引按 agent 的工作目录建 |
| Files 侧栏文件树 | 不行 | 树的作用域从线上的会话身份推导 |
| 改动卡片 / diff | 不行 | 每轮的 git 快照取在工作目录 |
| LSP | 不行 | 语言服务器按 workspace 挂（而且默认没装） |
| shell 写入（Windows） | 不行 | 进程沙箱忽略额外根 |

下半部分要实现，就得让所有读「工作区根」的组件都认识额外根。multi-root 那一类插件是必须替换沙箱 provider 加 fork 文件树来做的，代价是体积和长期维护。这个插件选了加性路线，整份代码更精简。

## 持久化与作用域

授权写在 `$DSH_HOME/storages/folder_grant.json`，按工作目录分键：

```json
{
  "version": 2,
  "scopes": {
    "workspace:e:\\dshworking\\notes": { "roots": ["E:\\Obsidian\\Vault"] }
  }
}
```

每次模型步进之前会重新注册一遍。结果是：

- 同一目录下新开的会话不用再审批
- 子 agent 自动继承，它从父会话的工作目录起步
- 重启宿主后从磁盘恢复

如果只想绑到单个会话，在那行配置里写：

```yaml
- id: folder-grant
  config:
    perWorkspace: false
```

授权过的目录如果被删了，会自动从列表里摘掉。原因是沙箱构建白名单时会对每个额外根做 stat，遇到读不到的会直接抛错，一条死记录会让整个会话的 `write` 和 `edit` 都失败。

## 安全

- `$DSH_HOME`（凭证、会话日志、profile）整个目录树永远不给授权，路径里出现 `.dsh` 段也直接拒
- 会话自己的工作目录会被拒，因为本来就是可写的
- 相对路径、不存在的路径、不是目录的、符号链接，在弹审批之前就拒掉
- 审批是 fail-closed：`rejected`、`cancelled`、`unavailable` 都按没授权处理
- 清理和恢复过程中的异常不会抛到模型步进里

## 代码结构

```
index.js    宿主接线：ctx.tools / ctx.on / ctx.effect，宿主目录候选，两条 HTTP 路由
client.js   浏览器半边：侧栏入口、管理页面
tools.js    纯逻辑：路径策略、授权表、持久化索引
test/       node:test 测试，不需要宿主
```

`tools.js` 只 import Node 内置模块，所以测试可以直接跑：

```powershell
node test/tools.test.mjs
```

`node --test` 也行，但在受限 shell 里跑不了——测试运行器要开子进程管道，会被拦。直接执行文件可以绕过。

## 发布

```powershell
$env:DSH_PNPM='C:\...\pnpm\bin\pnpm.mjs'
node scripts/release.mjs
```

会打包到 `../_releases/<version>/`，已经存在的版本目录不会覆盖。流程是先改 `version`，在 `CHANGELOG.md` 加一节，再跑这个。

## AI 协作声明

这个插件是人机逐步协作写出来的。

| 角色 | 做了什么 |
|---|---|
| 人 | 确定定位与边界、命名、功能取舍、逐版验收与发布；与 AI 逐步协作修改代码 |
| AI（DeepSeek Harness 编码 agent，deepseek-flash） | 与人逐步协作完成代码；编写并执行测试；起草文档 |

文档由 AI 起草，人修正。测试由 AI 完成。

文档里的结论都来自实跑，包括单元测试、Windows 桌面端的真实授权与撤销，以及故意构造的失败用例。没经过实测的部分会明确标出，例如附加目录下交付卡片的渲染。

代码经人审阅后发布。使用中发现问题，请开 issue。

## 许可

MIT，见 [LICENSE](LICENSE)。
