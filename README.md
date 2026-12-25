# TodoFlow

**English** | [简体中文](./README.zh-CN.md)

**Track multiple Agent chats with a single task card in [Paseo](https://paseo.sh/).**

Link debugging, implementation, and verification chats to the same card. When a linked chat has new activity, the card highlights an alert and lets you jump straight back to the original conversation. Archived chats keep their record with an **Archived** badge and stop sync checks.

Tasks are stored locally on the host running Paseo. Manual task tracking and chat linking work out of the box without configuring any AI model.

## Preview

![Track Task Progress](assets/en/04-progress.png)

| Task Panel | Quick Capture | Linked Chats |
| --- | --- | --- |
| ![Switch Project Views](assets/en/01-projects.png) | ![Create Tasks from Chat](assets/en/02-capture.png) | ![Link Multiple Chats Safely](assets/en/03-link.png) |

## Installation

Requires **Paseo 0.21.4 or later**. The plugin runs with the privileges of the user running the Paseo daemon. After reviewing and trusting the source code, install it on that host:

```sh
paseo plugin install github:DannyTuu/paseo-todoflow --ref main
paseo plugin ls todoflow
```

Once status shows `running`, search **Open TodoFlow** in the workspace Command Center, or click **TodoFlow** beside the Agent chat composer. The settings button in the top-right corner of the panel jumps straight to plugin settings.

If it shows `disabled`, check both the global plugins switch and the TodoFlow toggle in **Settings → Plugins**. If loading fails, run `paseo plugin logs todoflow` for details. See the [Paseo Plugins documentation](https://paseo.sh/docs/reference/plugins#plugin-sources) for other installation sources.

## Start with a Task

Suppose you debug a login timeout in one chat and verify the fix in another:

1. In the debugging chat, click **TodoFlow** beside the composer, enter the title `Fix login timeout`, and click **Create & link this chat**.
2. In the verification chat for the same project, open the task card, click **Edit**, and use **Link current chat** (or **Choose chat**) to attach the second conversation.
3. Submit a progress update directly from the chat input:

   ```text
   /todo Reproduced weak-network timeout; retry succeeds after fix, first-time login check pending.
   ```

4. Open the task card to view both linked chats, check off completed plan steps, or click **Edit** to add follow-up steps and tags.

**Where does `/todo` write?** When given a progress note, TodoFlow chooses the action based on how many active (non-archived) tasks in the current project are linked to this chat:

| Active Linked Tasks | Behavior |
| --- | --- |
| 0 | Opens the new task modal with the note prefilled |
| 1 | Appends the note directly to that task |
| 2+ | Opens the task selector modal so you can pick the target |

In the panel, switch between **Current project** and **All projects**, and filter tasks by tags.

## Optional AI Progress Sync

In **Settings → Plugins → TodoFlow**, click **Add model profile** to configure an AI provider:

- **Paseo configured (No key)**: Reuse a logged-in Paseo provider with zero API key setup (runs via a background Agent in an empty temporary folder with tools denied).
- **Custom HTTP APIs**: Connect **OpenAI-compatible**, **Anthropic**, or **Ollama** endpoints with built-in model detection (**Detect models**), and choose a global default profile.

**New with AI** always opens the preview and review drawer before creating a task. By default it reads the most recent 10 turns (switchable to the current model segment or all valid history, keeping recent turns when input or page limits apply). Checked steps indicate completed items, and unchecked steps are kept as upcoming plan items.

**AI sync** continues incrementally from each linked chat's last synced cursor without the 10-turn limit. You can pick from three **AI sync modes** in Settings:

| AI Sync Mode | Behavior |
| --- | --- |
| **Auto sync** (default) | Automatically updates linked tasks after each chat turn finishes (L1 for cloud / L2 for local) and advances the cursor; manual **AI sync** also applies directly. Safely skips when no model is configured, on oversized first turns, or on conflicts. |
| **Manual one-click** | Only marks an unread dot after turns without spending quota; clicking **AI sync** applies updates directly with the default profile. |
| **Manual with review** | Only marks an unread dot after turns; clicking **AI sync** opens the preview drawer so you can inspect the outbound payload and select each change before applying. |

Context sent to the model depends on the target host and can be changed in the review drawer:

| Context Level | Default Target | Outbound Payload |
| --- | --- | --- |
| **L1 · Chat only** | Cloud / external hosts | Selected chat turns, plus the current task card when syncing |
| **L2 · Light project context** | Loopback / private hosts | Everything in L1 plus read-only project summary (directory tree, Git status, recent commits, or README snippet) within budget |

## Local Data & API Keys

Tasks are saved on the daemon host at `<PASEO_HOME>/plugin-data/todoflow/todos.json`. Keep this file when backing up tasks.

When using a custom HTTP provider that requires an API key, enter the key directly in the TodoFlow Settings form. Keys are stored separately in `secrets.json` and never written to Settings, `todos.json`, or logs. Windows encrypts keys with the current user's DPAPI; Unix stores the file with `0600` permissions (directory `0700`) **without encrypting file contents**.

## Updating & Local Development

Users who installed from GitHub can run `paseo plugin update todoflow` to check for and confirm updates.

To develop locally, clone the repository on the daemon host and install from the local directory (avoid installing twice if a plugin with the same ID is already installed):

```sh
git clone https://github.com/DannyTuu/paseo-todoflow.git
cd paseo-todoflow
npm ci
npm run typecheck
paseo plugin install .
```

After editing local source files, run `npm run typecheck` and `paseo plugin reload todoflow`. In this public repository, `npm test` runs TypeScript type checking.
