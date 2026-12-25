import { defineTranslations, type useTranslation } from "@getpaseo/plugin/client";

export function isChineseLocale(locale: string): boolean {
  return locale.trim().toLowerCase().startsWith("zh");
}

const EXACT_SERVER_MESSAGES_EN: Readonly<Record<string, string>> = {
  // Watch fallback
  "订阅已断开，正在重连...": "Subscription disconnected. Reconnecting…",

  // L2 modules
  "README 片段": "README snippet",

  // Common handlers / store errors
  "无法关联已归档的对话。": "Cannot link an archived chat.",
  "新建任务草稿类型不匹配，请重新生成。": "New task draft type mismatch. Please regenerate.",
  "指定的关联对话与新建草稿采集的对话不一致。":
    "Selected chat does not match the chat captured for this new task draft.",
  "指定的 projectKey 与新建草稿所属项目不一致。":
    "Specified projectKey does not match the project for this new task draft.",
  "无法确认超长首轮的完整结尾序号，拒绝跳过半轮。":
    "Could not verify the end sequence number of the oversized first turn; refusing to skip a partial turn.",
  "配置状态无效或未就绪，请先修复并保存配置后再录入密钥。":
    "Settings are invalid or not ready. Fix and save settings before saving a key.",
  "配置版本已变化，拒绝绑定旧表单密钥；请先重新加载设置并确认目标地址后再录入。":
    "Settings version changed. Refusing to bind a key from a stale form; reload settings and confirm the target URL first.",
  "目标模型地址已发生变更，拒绝将密钥绑定到新地址；请刷新并确认最新地址后重新录入。":
    "Target model URL changed. Refusing to bind the key to the new URL; refresh, confirm the latest URL, and enter it again.",
  "配置状态无效或未就绪，暂无法查询密钥状态。":
    "Settings are invalid or not ready. Cannot query key status right now.",
  "配置状态无效或未就绪，无法测试模型连接。":
    "Settings are invalid or not ready. Cannot test the model connection.",
  "同步模式必须提供 todoId。": "todoId is required in sync mode.",
  "目标任务与当前会话不属于同一项目。":
    "Target task and selected chat do not belong to the same project.",
  "该关联对话已归档，不再支持同步。":
    "This linked chat is archived and can no longer be synced.",
  "当前任务尚未建立同步基线，已跳过后台自动同步。":
    "This task has no sync baseline yet. Automatic background sync was skipped.",
  "当前没有新的可读对话轮次可供同步，已清除待同步提醒。":
    "No new readable conversation turns to sync. Cleared the pending sync reminder.",
  "当前没有新的可读对话轮次可供同步。": "No new readable conversation turns to sync.",
  "所选范围内暂无可读对话，请切换范围或稍后重试。":
    "No readable conversation found in the selected scope. Switch scope or try again later.",
  "增量 Diff 草稿类型不匹配，请重新生成。": "Incremental diff draft type mismatch. Please regenerate.",
  "提交参数与服务端草稿绑定信息不一致，已拒绝应用。":
    "Submitted parameters do not match the server draft binding. Apply rejected.",
  "预期游标与服务端草稿绑定基线不一致，已拒绝应用。":
    "Expected cursor does not match the server draft baseline. Apply rejected.",
  "提交的新增步骤不在当前 AI Diff 建议列表中。":
    "Submitted new steps are not in the current AI diff suggestions.",
  "该会话已进入需重校状态，普通「已阅」无法重置基线；请刷新后点击「确认基线」显式确认。":
    "This chat requires baseline recalibration. \"Mark read\" cannot reset the baseline; refresh and select \"Confirm baseline\" instead.",
  "关联对话处于需重校状态，拒绝自动对齐噪声游标。":
    "Linked chat requires baseline recalibration. Refusing to auto-align cursor.",
  "关联对话已进入需重校状态（历史回退或重置），已拒绝提交旧草稿，请先确认基线后再同步。":
    "Linked chat requires baseline recalibration (history changed or reset). Refusing stale draft; confirm the baseline before syncing.",
  "Paseo 供应商模式无需配置 API Key。":
    "Paseo provider mode does not require an API Key.",
  "Paseo 供应商标识 paseoProvider 不能为空。":
    "Paseo provider ID (paseoProvider) cannot be empty.",
  "无法确定该 Paseo 供应商的默认模型，请在模型方案中显式选择具体模型。":
    "Could not determine the default model for this Paseo provider. Select a specific model in the profile.",
  "Paseo 供应商方案的协议、供应商或模型名已在预览后变更，请重新预览确认。":
    "Paseo provider profile protocol, provider, or model changed after preview. Regenerate the preview to confirm.",
  "当前宿主未提供 Paseo Agent 创建接口，无法使用 Paseo 供应商模式。":
    "This host does not expose the Paseo agent creation API required for Paseo provider mode.",
  "缺少安全的空临时工作目录（ephemeralCwd），已拒绝启动后台摘要 Agent。":
    "Missing safe empty temporary working directory (ephemeralCwd). Refusing to launch background summarization agent.",
  "后台 Agent 未返回文本内容。":
    "Background agent returned no text content.",
  "后台 Agent 触发了工具权限请求并被安全拒绝，已中止本次摘要。":
    "Background agent requested a tool permission and was denied for safety. Summarization aborted.",
  "缺少最新的对话历史快照，已拒绝提交旧草稿。":
    "Missing latest conversation history snapshot. Refusing stale draft.",
  "无法确认超长首轮的完整结尾序号，拒绝跳过半轮，请暂不推进游标或先在卡片手动确认基线。":
    "Could not verify the end sequence number of the oversized first turn; refusing to skip a partial turn. Defer cursor advance or confirm the baseline manually on the card.",

  // project-context.ts
  "项目身份未确认，已硬阻断 AI 外发。":
    "Project identity is unconfirmed. Outbound AI requests are blocked.",
  "尚未配置模型方案，请先前往设置页添加模型方案。":
    "No model profile is configured yet. Add a model profile in Settings first.",
  "该 AI 草稿正在提交中，请勿重复提交。":
    "This AI draft is already being submitted. Do not submit it twice.",
  "草稿不存在或已过期，请重新生成。": "Draft not found or expired. Please regenerate.",
  "草稿已过期，请重新生成。": "Draft expired. Please regenerate.",
  "预览快照已超过 5 分钟有效期，请重新预览确认。":
    "Preview snapshot expired (over 5 minutes old). Please regenerate the preview.",
  "配置状态已失效，拒绝使用旧快照发送，请修复配置并重新预览。":
    "Settings are no longer valid. Refusing to send a stale snapshot; fix settings and preview again.",
  "模型配置已在预览后发生变更，已作废旧快照，请重新预览确认。":
    "Model settings changed after the preview was created. Regenerate the preview to confirm.",
  "模型方案的地址、协议、模型名或密钥引用已在预览后变更，请重新预览确认。":
    "Profile URL, protocol, model, or key reference changed after preview. Regenerate the preview to confirm.",
  "目标任务已不存在，已拒绝旧快照。": "Target task no longer exists. Stale snapshot rejected.",
  "目标任务已解除与该对话的关联，请重新预览。":
    "Target task is no longer linked to this chat. Please preview again.",
  "关联对话已进入需重校状态，已作废旧快照，请先确认基线并重新预览。":
    "Linked chat requires baseline recalibration. Stale snapshot discarded; confirm the baseline and preview again.",
  "关联对话的同步游标已在预览后变化，请重新预览。":
    "Sync cursor for the linked chat changed after preview. Please preview again.",
  "该预览快照正在发送或已被消费，请勿重复提交。":
    "This preview snapshot is already being sent or has been consumed. Do not submit it twice.",
  "预览快照不存在或已失效，请重新生成预览后再发送。":
    "Preview snapshot not found or invalid. Regenerate the preview before sending.",
  "密钥已在预览后更新或切换，已作废旧快照，请重新预览确认。":
    "Key changed after preview. Stale snapshot discarded; regenerate the preview to confirm.",
  "密钥已在发送校验期间更新或清除，已作废旧快照，请重新预览确认。":
    "Key was updated or cleared during pre-send verification. Stale snapshot discarded; regenerate the preview to confirm.",
  "预览快照已失效或已被其他请求消费，请重新预览确认。":
    "Preview snapshot is invalid or was already consumed by another request. Regenerate the preview to confirm.",

  // llm-client.ts
  "OpenAI 兼容接口返回了无效 JSON 对象。":
    "OpenAI-compatible endpoint returned an invalid JSON object.",
  "OpenAI 兼容接口响应缺少 choices。": "OpenAI-compatible response is missing choices.",
  "模型拒绝生成该内容（refusal），未进行降级重试。":
    "Model refused to generate content (refusal). No fallback retry was attempted.",
  "模型输出因达到 maxOutputTokens 上限被截断，已拒绝落盘，请提高输出上限或缩小输入范围。":
    "Model output was truncated at maxOutputTokens and rejected. Increase the output limit or narrow the input.",
  "OpenAI 兼容接口响应缺少可读文本内容。":
    "OpenAI-compatible response is missing readable text content.",
  "Anthropic 接口返回了无效 JSON 对象。": "Anthropic endpoint returned an invalid JSON object.",
  "Anthropic 模型拒绝生成该内容。": "Anthropic model refused to generate this content.",
  "Anthropic 模型输出因达到 max_tokens 上限被截断，已拒绝落盘。":
    "Anthropic model output was truncated at max_tokens and rejected.",
  "Anthropic 响应缺少 content 数组。": "Anthropic response is missing the content array.",
  "Ollama 接口返回了无效 JSON 对象。": "Ollama endpoint returned an invalid JSON object.",
  "Ollama 输出因达到 num_predict 上限被截断，已拒绝落盘。":
    "Ollama output was truncated at num_predict and rejected.",
  "Ollama 响应缺少 message.content。": "Ollama response is missing message.content.",
  "模型服务端返回了非 JSON 响应。": "Model server returned a non-JSON response.",
  "目标地址返回重定向，已拒绝跨源重定向。":
    "Target URL returned a redirect. Cross-origin redirects are blocked.",
  "模型返回了空内容。": "Model returned empty content.",
  "模型输出中未找到合法 JSON 对象。": "No valid JSON object found in model output.",
  "模型输出 JSON 无法解析。": "Model output JSON could not be parsed.",
  "连接测试成功": "Connection succeeded",

  // secrets.ts
  "模型地址 baseUrl 不能为空。": "baseUrl cannot be empty.",
  "模型地址 baseUrl 不是有效的 URL。": "baseUrl is not a valid URL.",
  "模型地址仅支持 http:// 或 https:// 协议。": "Only http:// and https:// URLs are supported.",
  "模型地址严禁内嵌用户名或密码，请使用安全密钥库。":
    "baseUrl must not include embedded credentials. Use the secure keychain instead.",
  "模型地址严禁内嵌用户名或密码，请使用密钥库或环境变量。":
    "baseUrl must not include embedded credentials. Use the secure keychain instead.",
  "模型地址 baseUrl 不得包含查询参数 (?) 或片段 (#)。":
    "baseUrl must not include query parameters (?) or hash fragments (#).",
  "Windows DPAPI 操作超时，未读取或写入明文。":
    "Windows DPAPI operation timed out. No plaintext was read or written.",
  "Windows DPAPI 加解密失败，请确认当前系统账户与加密上下文一致。":
    "Windows DPAPI encrypt/decrypt failed. Ensure the OS account and encryption context match.",
  "Windows DPAPI 返回空结果。": "Windows DPAPI returned an empty result.",
  "无法打开 Windows DPAPI 子进程 stdin 管道。": "Could not open stdin pipe for Windows DPAPI subprocess.",
  "Windows DPAPI 密文格式无效。": "Invalid Windows DPAPI ciphertext format.",
  "Windows DPAPI 解密输出格式异常。": "Unexpected Windows DPAPI decrypt output format.",
  "secrets.json 格式损坏，已拒绝回退明文，请清理或恢复密钥库。":
    "secrets.json is corrupt. Refusing plaintext fallback; clear or restore the keychain.",
  "secrets.json 结构校验失败，已拒绝回退明文。":
    "secrets.json schema validation failed. Refusing plaintext fallback.",
  "非法的 Profile ID。": "Invalid profile ID.",
  "API Key 不能为空。": "API Key cannot be empty.",
  "Windows DPAPI 加密失败，已拒绝明文落盘。":
    "Windows DPAPI encryption failed. Refusing to store plaintext.",
  "写入 secrets.json 失败。": "Failed to write secrets.json.",
  "清理 secrets.json 失败。": "Failed to clear secrets.json.",
  "读取密钥库失败。": "Failed to read keychain.",
  "读取密钥库状态失败。": "Failed to read keychain status.",
  "此密钥由 Windows DPAPI 加密，无法在当前操作系统解密，请重新录入。":
    "This key was encrypted with Windows DPAPI and cannot be decrypted on this OS. Re-enter it.",
  "Windows DPAPI 解密失败，严禁自动回退明文。":
    "Windows DPAPI decryption failed. Plaintext fallback is blocked.",
  "Windows 下拒绝读取非 DPAPI 保护的明文凭据条目，请重新录入密钥。":
    "Refusing to read an unencrypted key entry on Windows. Please re-enter the key.",
  "已不再支持环境变量密钥引用，请编辑模型方案并直接录入 API Key。":
    "Environment variable API keys are no longer supported. Edit the profile to enter an API key directly.",
  "apiKeyRef 格式不受支持：仅允许留空或 secret:<profileId>，严禁在设置中直接填写明文密钥。":
    "Unsupported apiKeyRef format: only empty or secret:<profileId> is allowed. Do not enter plaintext keys in Settings.",
  "模型列表接口返回了非 JSON 响应。": "Model list endpoint returned a non-JSON response.",
  "尚未在密钥库中录入 API Key。": "No API Key stored in the keychain yet.",
  "模型地址已变更，旧密钥已锁定，请重新录入或确认密钥。":
    "Model URL changed. The previous key is locked; re-enter or confirm the key.",
  "apiKeyRef 格式非法，请勿在设置中直接填入明文密钥。":
    "Invalid apiKeyRef format. Do not enter plaintext keys in Settings.",
};

interface RegexRule {
  pattern: RegExp;
  replace: (...args: string[]) => string;
}

const REGEX_SERVER_MESSAGES_EN: readonly RegexRule[] = [
  // L2 modules
  {
    pattern: /^目录树 \((\d+) 项\)$/,
    replace: (_, count) => `Directory tree (${count})`,
  },
  {
    pattern: /^Git 状态 \((\d+) 项\)$/,
    replace: (_, count) => `Git status (${count})`,
  },
  {
    pattern: /^近期提交 \((\d+) 条\)$/,
    replace: (_, count) => `Recent commits (${count})`,
  },

  // Dynamic handlers / store / context messages
  {
    pattern: /^校验对话归档状态失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to verify chat archive status: ${detail}`,
  },
  {
    pattern: /^校验新建草稿历史区间失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to verify new draft history range: ${detail}`,
  },
  {
    pattern: /^新建草稿覆盖的历史区间已失效（([^）]+)），已拒绝创建，请重新生成。$/,
    replace: (_, reason) =>
      `The history range covered by this draft is no longer valid (${reason}). Creation rejected; please regenerate.`,
  },
  {
    pattern: /^模型方案 "([^"]+)" 尚未保存，请先保存该 Profile 后再录入密钥。$/,
    replace: (_, id) => `Model profile "${id}" is not saved yet. Save the profile before entering a key.`,
  },
  {
    pattern: /^模型方案 "([^"]+)" 不存在，请先保存后再测试。$/,
    replace: (_, id) => `Model profile "${id}" does not exist. Save it before testing.`,
  },
  {
    pattern: /^会话 "([^"]+)" 属于不同项目（([^）]+)）。$/,
    replace: (_, agentId, project) => `Chat "${agentId}" belongs to a different project (${project}).`,
  },
  {
    pattern: /^未找到任务 "([^"]+)"。$/,
    replace: (_, todoId) => `Task "${todoId}" was not found.`,
  },
  {
    pattern: /^会话 "([^"]+)" 未关联到该任务。$/,
    replace: (_, agentId) => `Chat "${agentId}" is not linked to this task.`,
  },
  {
    pattern: /^固定提示词与当前任务卡片正文（(\d+) 字符）已接近或超过模型方案 maxInputChars（(\d+)），无法安全装配对话上下文；请精简卡片内容或调大 maxInputChars。$/,
    replace: (_, fixed, max) =>
      `Fixed prompt and task card (${fixed} chars) are near or exceed maxInputChars (${max}). Shorten the card or increase maxInputChars.`,
  },
  {
    pattern: /^组装后的提示词总长（(\d+) 字符）超过模型方案 maxInputChars（(\d+)），请精简任务卡片或调大 maxInputChars。$/,
    replace: (_, total, max) =>
      `Assembled prompt length (${total} chars) exceeds maxInputChars (${max}). Shorten the task card or increase maxInputChars.`,
  },
  {
    pattern: /^采集对话上下文失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to collect chat context: ${detail}`,
  },
  {
    pattern: /^对话历史已重置或发生回退（([^）]+)），请先在卡片上「确认基线」后再进行增量同步。$/,
    replace: (_, reason) =>
      `Chat history was reset or rewound (${reason}). Select "Confirm baseline" on the card before syncing.`,
  },
  {
    pattern: /^步骤 ID "([^"]+)" 不在当前 AI Diff 建议列表中。$/,
    replace: (_, id) => `Step ID "${id}" is not in the current AI diff suggestions.`,
  },
  {
    pattern: /^移除步骤 ID "([^"]+)" 不在当前 AI Diff 建议列表中。$/,
    replace: (_, id) => `Remove step ID "${id}" is not in the current AI diff suggestions.`,
  },
  {
    pattern: /^步骤 ID "([^"]+)" 不能同时勾选完成和移除。$/,
    replace: (_, id) => `Step ID "${id}" cannot be marked both complete and removed.`,
  },
  {
    pattern: /^提交前校验对话历史失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to verify chat history before applying: ${detail}`,
  },
  {
    pattern: /^草稿依赖的历史区间已失效（([^）]+)），已拒绝提交，请重新同步。$/,
    replace: (_, reason) =>
      `The history range for this draft is no longer valid (${reason}). Apply rejected; please sync again.`,
  },
  {
    pattern: /^检测到对话历史已重置或回退（([^，]+)，拒绝静默 rollback\/覆盖基线），已切换为需重校状态，请先核对后再点击「确认基线」。$/,
    replace: (_, reason) =>
      `Chat history reset or rewind detected (${reason}). Switched to recalibration mode instead of overwriting the baseline; review and select "Confirm baseline".`,
  },

  // project-context.ts
  {
    pattern: /^插件配置处于无效或未就绪状态（([\s\S]+)），已硬阻断 AI 外发；请先修复并保存配置。$/,
    replace: (_, detail) =>
      `Plugin settings are invalid or not ready (${detail}). Outbound AI requests are blocked; fix and save settings first.`,
  },
  {
    pattern: /^插件配置处于无效或未就绪状态，已硬阻断 AI 外发；请先修复并保存配置。$/,
    replace: () =>
      "Plugin settings are invalid or not ready. Outbound AI requests are blocked; fix and save settings first.",
  },
  {
    pattern: /^所选模型方案 "([^"]+)" 不存在，已阻断 AI 外发。$/,
    replace: (_, id) => `Selected model profile "${id}" does not exist. Outbound AI requests are blocked.`,
  },
  {
    pattern: /^全局默认模型方案 "([^"]+)" 不存在，请先在设置页修正默认方案。$/,
    replace: (_, id) => `Default model profile "${id}" does not exist. Update the default profile in Settings.`,
  },
  {
    pattern: /^模型返回的 completeStepIds 包含不存在的步骤 ID "([^"]+)"，已拒绝生成草稿。$/,
    replace: (_, id) => `Model returned unknown step ID "${id}" in completeStepIds. Draft rejected.`,
  },
  {
    pattern: /^模型返回的 completeStepIds 存在重复步骤 ID "([^"]+)"，已拒绝生成草稿。$/,
    replace: (_, id) => `Model returned duplicate step ID "${id}" in completeStepIds. Draft rejected.`,
  },
  {
    pattern: /^模型返回的 removeStepIds 包含不存在的步骤 ID "([^"]+)"，已拒绝生成草稿。$/,
    replace: (_, id) => `Model returned unknown step ID "${id}" in removeStepIds. Draft rejected.`,
  },
  {
    pattern: /^模型返回的 removeStepIds 存在重复步骤 ID "([^"]+)"，已拒绝生成草稿。$/,
    replace: (_, id) => `Model returned duplicate step ID "${id}" in removeStepIds. Draft rejected.`,
  },
  {
    pattern: /^步骤 ID "([^"]+)" 同时出现在 completeStepIds 与 removeStepIds 中，已拒绝生成草稿。$/,
    replace: (_, id) => `Step ID "${id}" appears in both completeStepIds and removeStepIds. Draft rejected.`,
  },
  {
    pattern: /^预览绑定的模型方案 "([^"]+)" 已被删除，拒绝发送。$/,
    replace: (_, id) => `Model profile "${id}" bound to this preview was deleted. Send rejected.`,
  },
  {
    pattern: /^目标任务已在预览后更新（当前 rev (\d+)，快照基准 rev (\d+)），请重新预览。$/,
    replace: (_, currentRev, baseRev) =>
      `Target task updated after preview (current rev ${currentRev}, preview rev ${baseRev}). Please preview again.`,
  },
  {
    pattern: /^预览快照模式 \(([^)]+)\) 与当前请求 \(([^)]+)\) 不匹配。$/,
    replace: (_, previewMode, reqMode) =>
      `Preview mode (${previewMode}) does not match current request (${reqMode}).`,
  },
  {
    pattern: /^发送前校验对话历史失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to verify chat history before sending: ${detail}`,
  },
  {
    pattern: /^预览采集区间已失效（([^）]+)），请重新预览。$/,
    replace: (_, reason) => `Preview history range is no longer valid (${reason}). Please preview again.`,
  },

  // llm-client.ts
  {
    pattern: /^模型响应超过 (\d+) 字节上限，已中止读取。$/,
    replace: (_, maxBytes) => `Model response exceeded the ${maxBytes}-byte limit and was aborted.`,
  },
  {
    pattern: /^模型请求失败（HTTP (\d+)）：([\s\S]+)$/,
    replace: (_, status, snippet) => `Model request failed (HTTP ${status}): ${snippet}`,
  },
  {
    pattern: /^模型请求失败（HTTP (\d+)）$/,
    replace: (_, status) => `Model request failed (HTTP ${status})`,
  },
  {
    pattern: /^模型请求超时（(\d+) ms）。请在模型方案中调大 timeoutMs，或缩短输入后重试。$/,
    replace: (_, timeoutMs) =>
      `Model request timed out (${timeoutMs} ms). Increase timeoutMs in the profile or shorten the input.`,
  },
  {
    pattern: /^模型网络请求异常：([\s\S]+)$/,
    replace: (_, msg) =>
      `Model network request error: ${msg === "未知错误" ? "unknown error" : msg}`,
  },
  {
    pattern: /^后台 Agent 执行失败：([\s\S]+)$/,
    replace: (_, msg) =>
      `Background agent failed: ${msg === "未知错误" ? "unknown error" : msg}`,
  },
  {
    pattern: /^后台 Agent 调用异常：([\s\S]+)$/,
    replace: (_, msg) =>
      `Background agent error: ${msg === "未知错误" ? "unknown error" : msg}`,
  },
  {
    pattern: /^模型输出不符合严格 Schema（([^）]+)）：([\s\S]+)$/,
    replace: (_, field, msg) => `Model output failed strict schema validation (${field}): ${msg}`,
  },
  {
    pattern: /^已收到模型响应，但连接测试达到 (\d+) token 上限，回复被截断。$/,
    replace: (_, tokens) =>
      `Model responded, but the connection test hit the ${tokens}-token limit and was truncated.`,
  },

  // secrets.ts
  {
    pattern: /^([\s\S]+) 已拒绝明文落盘。$/,
    replace: (_, prefix) =>
      `${translateServerMessage(prefix, "en")} Refusing to store plaintext.`,
  },
  {
    pattern: /^([\s\S]+) 严禁自动回退明文。$/,
    replace: (_, prefix) =>
      `${translateServerMessage(prefix, "en")} Plaintext fallback is blocked.`,
  },
  {
    pattern: /^无法校验或修正密钥目录权限 \(0o700\)：([\s\S]+)$/,
    replace: (_, detail) => `Failed to verify or fix keychain directory permissions (0o700): ${detail}`,
  },
  {
    pattern: /^读取 secrets\.json 失败 \(([^)]+)\)：无法访问本地密钥库。$/,
    replace: (_, code) => `Failed to read secrets.json (${code}): unable to access local keychain.`,
  },
  {
    pattern: /^获取模型列表失败（HTTP (\d+)）(?:：([\s\S]+))?$/,
    replace: (_, status, detail) =>
      detail ? `Failed to fetch model list (HTTP ${status}): ${detail}` : `Failed to fetch model list (HTTP ${status}).`,
  },
  {
    pattern: /^获取模型列表超时（(\d+) ms）。$/,
    replace: (_, ms) => `Fetching model list timed out (${ms} ms).`,
  },
  {
    pattern: /^获取模型列表失败：([\s\S]+)$/,
    replace: (_, detail) => `Failed to fetch model list: ${detail}`,
  },
  {
    pattern: /^模型列表响应超过 (\d+) 字节上限，已中止读取。$/,
    replace: (_, maxBytes) => `Model list response exceeded the ${maxBytes}-byte limit and was aborted.`,
  },
  {
    pattern: /^Profile "([^"]+)" 仅允许引用自身的密钥 secret:([^。]+)。$/,
    replace: (_, id, refId) => `Profile "${id}" may only reference its own key secret:${refId}.`,
  },
  {
    pattern: /^仅允许引用 secret:([^。]+)。$/,
    replace: (_, refId) => `Only secret:${refId} is allowed.`,
  },
  {
    pattern: /^当前模型地址已从 "([^"]+)" 变更为 "([^"]+)"，出于安全考虑已拒绝复用旧密钥，请重新录入或确认密钥。$/,
    replace: (_, oldUrl, newUrl) =>
      `Model URL changed from "${oldUrl}" to "${newUrl}". Refusing to reuse the previous key for security; re-enter or confirm the key.`,
  },
  {
    pattern: /^密钥库中未找到 Profile "([^"]+)" 的 API Key，请重新录入。$/,
    replace: (_, id) => `No API Key found in the keychain for profile "${id}". Please re-enter it.`,
  },
];

/**
 * Translates common Chinese server/display messages into English when the active locale is not Chinese.
 * Unknown messages and dynamic values (IDs, hosts, revisions, sequence numbers, raw errors) are preserved.
 */
export function translateServerMessage(message: string, locale: string): string {
  if (!message || isChineseLocale(locale)) return message;
  const exact = EXACT_SERVER_MESSAGES_EN[message];
  if (typeof exact === "string") return exact;
  for (const rule of REGEX_SERVER_MESSAGES_EN) {
    if (rule.pattern.test(message)) {
      return message.replace(rule.pattern, rule.replace);
    }
  }
  return message;
}

export interface RawNotice {
  readonly kind: "raw";
  readonly text: string;
}

export function rawNotice(text: string): RawNotice {
  return { kind: "raw", text };
}

export function errNotice(err: unknown): RawNotice {
  return { kind: "raw", text: err instanceof Error ? err.message : String(err) };
}

export type AiDrawerSuccessNotice =
  | { readonly kind: "createdFromDraft"; readonly title: string }
  | {
      readonly kind: "appliedDiff";
      readonly rev: number;
      readonly cursorAdvanced: boolean;
      readonly syncedSeq?: number;
      readonly hasUnsyncedActivity: boolean;
    };

export type SyncCallbackNotice =
  | RawNotice
  | { readonly kind: "staleSyncError" }
  | { readonly kind: "syncedOk"; readonly title: string; readonly hasUnsyncedActivity: boolean };

/**
 * Shared notices passed across mounted components (AiSyncDrawer -> TodoPanel,
 * TodoPanel -> TodoCardEditor) so banners stay localized after locale switches.
 * Multi-field notices concatenate separate labels/values to avoid i18next
 * cross-placeholder substitution when user strings contain `{{...}}`.
 */
export const sharedNoticeMessages = defineTranslations({
  resources: {
    en: {
      createdFromDraft: "Created task \"{{title}}\" from AI draft",
      appliedDiffRevPrefix: "Applied AI sync changes (rev ",
      appliedDiffCursorSep: ", ",
      cursorAdvanced: "cursor moved to seq {{seq}}",
      cursorLatest: "latest",
      cursorUnchanged: "cursor unchanged",
      appliedDiffSuffix: ")",
      appliedDiffMoreSuffix: "; more chat activity pending)",
      staleSyncError: "Settings or task changed. Refresh before syncing.",
      syncedOk: "Synced \"{{title}}\"",
      syncedOkMore: "Synced \"{{title}}\". More chat activity is waiting to sync.",
    },
    zh: {
      createdFromDraft: "已从 AI 草稿创建任务「{{title}}」",
      appliedDiffRevPrefix: "已应用 AI 同步更改（rev ",
      appliedDiffCursorSep: "，",
      cursorAdvanced: "游标推进至 seq {{seq}}",
      cursorLatest: "最新",
      cursorUnchanged: "游标未推进",
      appliedDiffSuffix: "）",
      appliedDiffMoreSuffix: "，仍有新对话待同步）",
      staleSyncError: "设置或任务已更新，请刷新后再同步。",
      syncedOk: "已同步「{{title}}」",
      syncedOkMore: "已同步「{{title}}」，仍有新对话待同步。",
    },
  },
});

export type SharedNoticeT = ReturnType<
  typeof useTranslation<typeof sharedNoticeMessages.resources.en>
>["t"];

export function resolveAiDrawerSuccessNotice(
  notice: AiDrawerSuccessNotice,
  t: SharedNoticeT,
): string {
  if (notice.kind === "createdFromDraft") {
    return t("createdFromDraft", { title: notice.title });
  }
  const cursor = notice.cursorAdvanced
    ? t("cursorAdvanced", { seq: notice.syncedSeq ?? t("cursorLatest") })
    : t("cursorUnchanged");
  return `${t("appliedDiffRevPrefix")}${notice.rev}${t("appliedDiffCursorSep")}${cursor}${
    notice.hasUnsyncedActivity ? t("appliedDiffMoreSuffix") : t("appliedDiffSuffix")
  }`;
}

export function resolveSyncCallbackNotice(
  notice: SyncCallbackNotice,
  t: SharedNoticeT,
  locale: string,
): string {
  if (notice.kind === "raw") {
    return translateServerMessage(notice.text, locale);
  }
  if (notice.kind === "staleSyncError") {
    return t("staleSyncError");
  }
  return notice.hasUnsyncedActivity
    ? t("syncedOkMore", { title: notice.title })
    : t("syncedOk", { title: notice.title });
}
