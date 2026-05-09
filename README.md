# Cockpit

Personal dev dashboard that aggregates Jira tickets, GitLab MRs, GitHub PRs, and AI coding session history into one live local UI.

Supports both **Claude Code** and **OpenCode** as session providers.

## Quick start

```bash
npm install
node bin/cockpit.ts serve   # starts server, prints URL
node bin/cockpit.ts open    # opens browser (reuses live server if already running)
node bin/cockpit.ts status  # print current server status
```

Requires Node.js >= 22.

## Session provider

Cockpit auto-detects which AI coding tool you use:

| Tool | Detection | Session source |
|------|-----------|---------------|
| **Claude Code** | `~/.claude/projects/` exists | `~/.claude/history.jsonl` + per-session `.jsonl` files |
| **OpenCode** | `~/.local/share/opencode/session/` exists | JSON files in `~/.local/share/opencode/` |

If both are installed, OpenCode is preferred. Override with:

```bash
COCKPIT_SESSION_PROVIDER=claude node bin/cockpit.ts serve
# or
COCKPIT_SESSION_PROVIDER=opencode node bin/cockpit.ts serve
```

## Configuration

Cockpit reads credentials from existing config locations — it does not store secrets itself.

### Jira

Add to `~/.claude.json`:

```json
{
  "mcpServers": {
    "mcp-atlassian": {
      "env": {
        "JIRA_URL": "https://your-org.atlassian.net",
        "JIRA_USERNAME": "you@example.com",
        "JIRA_API_TOKEN": "your-api-token"
      }
    }
  }
}
```

Get an API token at [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens).

### GitLab

Either export the env var:

```bash
export GITLAB_PERSONAL_ACCESS_TOKEN=glpat-...
```

Or add to `~/.claude.json` under `mcpServers["gitlab"].env`:

```json
{
  "GITLAB_PERSONAL_ACCESS_TOKEN": "glpat-...",
  "GITLAB_API_URL": "https://gitlab.com/api/v4"
}
```

### GitHub

```bash
export GITHUB_TOKEN=ghp_...
```

### Anthropic (session summaries)

```bash
export ANTHROPIC_API_KEY=sk-ant-...
```

Without this, sessions display their first prompt only — no AI summaries.

### Mail (IMAP)

Add to `~/.claude.json`:

```json
{
  "mcpServers": {
    "cockpit-mail": {
      "env": {
        "MAIL_HOST": "imap.example.com",
        "MAIL_USER": "you@example.com",
        "MAIL_PASS": "your-password",
        "MAIL_PORT": "993"
      }
    }
  }
}
```

If any integration is missing, the corresponding pane shows a setup card. The rest still work.

## Slash command (Claude Code)

`/cockpit` from any Claude Code session runs `cockpit open`. Install once:

```bash
ln -sfn "$(pwd)/bin/cockpit-wrapper.sh" ~/.local/bin/cockpit
```

## Layout

```
bin/
  cockpit.ts              CLI entry: serve | open | status
  cockpit-wrapper.sh      wrapper for /cockpit slash command
menu-bar/
  cockpit.30s.sh          xbar/SwiftBar menu-bar plugin
src/
  config.ts               credential resolution + provider auto-detect
  sessions.ts             Claude Code session parser (history.jsonl + transcripts)
  opencode-sessions.ts    OpenCode session adapter (JSON files)
  session-file.ts         ~/.cockpit/sessions/{pid}.json management
  session-resume.ts       open session in terminal
  jira.ts                 Jira REST client
  gitlab.ts               GitLab REST client
  github.ts               GitHub REST client
  mail.ts                 IMAP mail client
  slack.ts                Slack client
  extract.ts              ticket ID and MR URL regex
  summarize.ts            Claude Haiku session summaries, cached
  poller.ts               diff-and-emit polling for Jira, GitLab, GitHub, mail
  poller-state.ts         poller state persistence
  activity.ts             cross-source activity feed builder
  ws-bus.ts               WebSocket pub/sub bus
  server.ts               node:http server + WebSocket upgrade + API routes
  tree.ts                 session tree builder
  stale.ts                stale-issue detection
  suggestions.ts          cross-source suggestions (link MR ↔ Jira)
  notification-rules.ts   configurable notification rules
  notifications.ts        notification store
  board-config.ts         board column config persistence
  settings-store.ts       user settings persistence
  connect-store.ts        live credential hot-reload
public/
  index.html
  app.js                  Preact + htm (via esm.sh, no build step)
  app/                    UI component modules
  styles.css              dark theme
```
