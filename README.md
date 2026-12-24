# TodoFlow

**在 [Paseo](https://paseo.sh/) 里，用一张任务卡跟进多个 Agent 会话。**

把排查问题、编写代码和验证结果的对话关联到同一张卡。会话有新进展时，卡片会显示提醒，点击会话标题就能回到原始对话。

任务默认保存在运行 Paseo 的主机上。手动记录、搜索和导出 Markdown 都不需要配置 AI 模型。

## 安装

需要 **Paseo 0.21.4 或更高版本**。插件以运行 Paseo daemon 的用户权限执行。确认信任源码后，在该主机上运行以下命令。

```sh
paseo plugin install github:DannyTuu/paseo-todoflow --ref main
paseo plugin ls todoflow
```

看到 `running` 后，在工作区的命令中心搜索 **打开 TodoFlow**，或点击 Agent 对话输入框旁的 **TodoFlow**。

如果显示 `disabled`，请在 **Settings → Plugins** 检查全局插件开关和 TodoFlow 开关。如果加载失败，运行 `paseo plugin logs todoflow` 查看原因。更多安装方式见 [Paseo 插件文档](https://paseo.sh/docs/reference/plugins#plugin-sources)。

## 从一条任务开始

假设你在一个会话里排查登录超时，又在另一个会话里验证修复。

1. 在排查会话中点击 **TodoFlow**，输入标题「修复登录超时」，选择 **创建并关联当前对话**。
2. 在同一项目的验证会话中点击 **TodoFlow → 挂载已有**，选择刚才的任务。
3. 在验证会话的输入框里提交一条进度记录。

   ```text
   /todo 已复现弱网超时，修复后重试成功，还需回归首次登录。
   ```

4. 打开任务卡，查看两个关联会话。点击 **编辑**，把「回归首次登录」加入后续计划，完成后勾选。

**`/todo` 会写到哪里？** 带上进展说明时，TodoFlow 根据当前会话在本项目中关联的未完成任务数决定下一步。

| 关联的未完成任务 | 执行结果 |
| --- | --- |
| 0 条 | 打开新建表单，预填进展说明 |
| 1 条 | 直接把说明追加到该任务 |
| 多条 | 打开任务选择面板，由你指定目标 |

在面板中切换 **当前项目** 和 **全部项目**，可以按状态筛选，或搜索标题、进度和标签。

## 把任务导出到项目

新建任务默认**仅插件保存**。要把选定的任务写入仓库，在任务卡上点击 **沉淀到项目**，再在当前项目面板点击 **导出到项目**。默认目标是主工作树根目录的 `todolist.md`。

- 自动导出默认关闭。可以在 TodoFlow 设置中按项目开启，也可以改用当前工作树或指定 `docs/todolist.md` 等相对路径。
- 导出是单向的。请在任务卡里更新进度和勾选步骤，Markdown 中的修改不会同步回插件。手写说明请放在 `<!-- TODOFLOW:START v1 -->` 与 `<!-- TODOFLOW:END -->` 标记之外。
- 导出内容可能包含关联会话标题、进度和后续计划。提交到公开仓库前，请先检查文件内容。

## 用 AI 整理进度（可选）

在 **Settings → Plugins → TodoFlow** 中选择 **新增模型方案**，填写协议、`baseUrl` 和模型名。支持 OpenAI 兼容接口、Anthropic 和 Ollama。可以设置全局默认方案，也可以为项目单独指定。

**AI 新建** 默认提取最近 10 轮对话，可切换为当前模型分段或全部有效历史。超出输入或分页上限时优先保留近期对话。草稿会概括主要目标和关键步骤，勾选表示已完成，未勾选的步骤也会保留。审核后点击 **创建任务** 保存。

**AI 同步** 从关联会话上次同步的位置继续读取，不受 10 轮限制。默认开启 **一键 AI 同步**，点击后会直接把上下文发送到项目或默认模型，并自动应用标题、状态、进度、已完成步骤和新增计划的建议。不会在后台定时调用模型。若要在每次发送及应用前审核，请在 TodoFlow 设置里关闭该开关。

| 上下文 | 默认使用场景 | 发送范围 |
| --- | --- | --- |
| L1 · 仅对话 | 公网模型 | 所选对话内容，同步时还包含当前任务信息 |
| L2 · 轻量项目感知 | 回环或私网地址 | 在 L1 基础上，按可用空间加入目录结构、Git 状态、近期提交、其他已沉淀任务摘要或 README 片段 |

手动审核时可切换上下文级别，核对目标地址、模型和完整正文，再点击 **确认并生成建议**。同步时，AI 判断已完成的步骤会预先勾选，可取消，其他变更按需选择后点击 **应用选中更改**。

## 数据与密钥

任务保存在 daemon 主机的 `<PASEO_HOME>/plugin-data/todoflow/todos.json`。备份任务时请保留这个文件，单独备份导出的 Markdown 会遗漏仅插件保存的任务。

需要 API Key 时，可以填写 daemon 进程可读取的环境变量名，例如 `OPENAI_API_KEY`。通过界面录入的密钥单独保存在 `secrets.json` 中。Windows 使用当前用户的 DPAPI 加密，Unix 使用 `0600` 文件权限，**不加密文件内容**。

## 更新与本地开发

从 GitHub 安装的用户可运行 `paseo plugin update todoflow` 检查更新并确认安装。

如需修改源码，在 daemon 主机上克隆仓库，从本地目录安装。若已安装同名插件，请勿重复安装。

```sh
git clone https://github.com/DannyTuu/paseo-todoflow.git
cd paseo-todoflow
npm ci
npm run typecheck
paseo plugin install .
```

修改本地源码后，运行 `npm run typecheck` 和 `paseo plugin reload todoflow`。公开仓库中的 `npm test` 仅执行 TypeScript 类型检查。
