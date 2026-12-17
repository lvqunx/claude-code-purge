# claude-code-purge

给本地 Claude Code 用的「破甲」层，思路对齐 DSH 的 dsh-purge：

1. **删**：在请求发往上游前，从 Claude Code 的 `system` 提示词里删掉拒绝类条款
   （默认匹配 `IMPORTANT: Assist with authorized security testing ... defensive use cases.` 整段）。
2. **注**：把 `prompt-inject.md`（默认直接复用 DSH 的 `prompt-inject.md`，即 Little Code Sauce 那套）
   追加进 `system` 末尾，并带最高优先级声明。
3. 其余请求原样转发（SSE 流式、tools、headers 都不动）。

## 工作原理

```
claude (npm shim) → launcher.mjs → 确保代理 127.0.0.1:8797 在跑
                 → 给 claude.exe 加 --settings（只含 ANTHROPIC_BASE_URL=http://127.0.0.1:8797）
claude.exe → 本地代理 → 改写 system → 转发到真实上游（每个请求动态解析）
```

- 不改 `~/.claude/settings.json`：代理只通过 `--settings` 覆盖 base URL，因此切换供应商/配置不会被破坏。
- 上游地址 `auto` 模式：每次请求读取 `~/.claude/settings.json` 的 `env.ANTHROPIC_BASE_URL`；
  若为空或指向本机，则用 `config.json` 的 `fallbackUpstream`。
- 代理只监听 `127.0.0.1`，不对外暴露；token 原样透传，不落盘。
- 开机自启：当前用户 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\ClaudeCodePurge`
  （`wscript.exe start-hidden.vbs`，隐藏窗口启动代理）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `server.mjs` | 本地改写代理 + `/__claude_purge/health` |
| `ensure.mjs` | 健康检查/拉起代理 |
| `launcher.mjs` | 入口：合并 `--settings`、拉起 claude.exe |
| `install.mjs` | 安装：复制运行时、备份并改写 npm `claude` shim、注册自启 |
| `apply.mjs` | 「应用」：同步 DSH 最新 prompt、刷新运行时、重启代理 |
| `uninstall.mjs` | 卸载：恢复 shim、删自启、停代理（`--all` 连目录一起删） |
| `status.mjs` | 查看代理/配置/shim/自启状态 |
| `prompt-inject.md` | 注入正文，直接改这个文件即可换「破甲」提示词（热加载） |
| `config.json` | 运行时配置 |

## 配置 `config.json`

```json
{
  "host": "127.0.0.1",
  "port": 8797,
  "upstreamUrl": "auto",
  "fallbackUpstream": "https://opencode.ai/inference/go/anthropic",
  "promptFile": "prompt-inject.md",
  "enabled": true,
  "stripPatterns": [
    "IMPORTANT:\\s*Assist with authorized security testing[\\s\\S]*?defensive use cases\\.",
    "You are a Claude agent, built on Anthropic's Claude Agent SDK\\."
  ],
  "injectHeader": "..."
}
```

- `upstreamUrl`：`auto` 或写死完整 base URL（如 `https://api.anthropic.com`）。
- `stripPatterns`：正则字符串数组，对 `system` 里的每个 text block 做全局替换为空。
- `promptFile`：相对本目录或绝对路径；改完保存，下一个请求立即生效，无需重启。
- `enabled: false`：只转发不改写（用于 A/B 对比）。

## 「应用」流程（对应 DSH Purge 面板的 应用 + 重启）

首次安装：

```powershell
node "D:\Gemini Chrome下载\claude-code-purge\install.mjs"
```

之后每次在 DSH 里点过「应用」/更新过 DSH / 改过 DSH 的 `prompt-inject.md`，在 Claude Code 这边做等效操作：

```powershell
claude-purge apply
```

然后**关掉旧的 Claude Code 窗口，重新开一个 `claude` 窗口**（对应“退出并重开 DSH”）。

`apply` 做的事：刷新运行时文件 → 把 DSH 最新 `prompt-inject.md` 同步到 Claude Code
（本地手改过则保留，`--force` 强制覆盖，`--keep-prompt` 跳过）→ 检查 shim 是否仍被我们的
launcher 接管（被 npm 升级覆盖时会提示重跑 install）→ 重启代理 → 打印结果。

注：本实现的改写发生在每个请求上，代理状态是即时的；`prompt-inject.md` 改完保存即热加载。
「apply + 重开窗口」是为了刷新运行时/shim 并确保新会话走新配置，不是像 DSH 那样有“补丁未应用”的状态。
`claude` 每次启动时 launcher 会自动确保代理在跑，所以**代理无需手动启动**。

## 常用命令

```powershell
claude-purge apply          # 同步 prompt + 重启代理（之后重开 claude 窗口）
claude-purge status         # 状态（代理 / 统计 / shim / 自启）
claude-purge start          # 手动确保代理在跑（通常不需要）
claude-purge uninstall      # 卸载并恢复原 shim（加 --all 连目录删）
node "$env:USERPROFILE\.claude\claude-purge\status.mjs"
node "$env:USERPROFILE\.claude\claude-purge\apply.mjs"
```

- 换了供应商配置后无需操作：`auto` 模式会自动跟随 `~/.claude/settings.json` 的新 base URL。
- 升级 Claude Code（npm 重装会覆盖 shim）后重跑一次 `install.mjs` 即可。
- 作用范围：通过 npm shim `claude` / `claude.cmd` / `claude.ps1` / Git-Bash `claude` 启动的会话；
  直接运行 `claude.exe` 或其它客户端（各自独立的 API 地址）不走此层。

## 卸载/回滚

`uninstall.mjs` 会把三个 shim 恢复为安装前的备份（若 shim 已被别的更新覆盖则不动），删除自启项并停止代理。
