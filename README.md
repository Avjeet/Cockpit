# cockpit

Personal dashboard that aggregates Jira tickets, GitLab MRs, and Claude Code session history into one live UI.

## Run

```bash
npm install
node bin/cockpit.ts serve   # starts the server, prints URL
node bin/cockpit.ts open    # opens the browser (reuses live server if any)
```

## Slash command

`/cockpit` from any Claude Code session runs `cockpit open`. Install once:

```bash
ln -sfn "$(pwd)/bin/cockpit-wrapper.sh" ~/.local/bin/cockpit
```

## Configuration

cockpit reads tokens from existing locations — it does not store secrets.

- **Jira**: from `~/.claude.json` → `mcpServers["mcp-atlassian"].env` (`JIRA_URL`, `JIRA_USERNAME`, `JIRA_API_TOKEN`)
- **GitLab**: from `~/.claude.json` → `mcpServers["gitlab"].env` (`GITLAB_PERSONAL_ACCESS_TOKEN`, `GITLAB_API_URL`) — add this MCP block alongside `mcp-atlassian`
- **Anthropic** (for session summaries): `ANTHROPIC_API_KEY` env var

If any are missing, the corresponding pane shows a setup card; the others still work.

## Layout

```
bin/cockpit.ts          CLI entry: serve | open | status
src/
  config.ts             credential resolution
  session-file.ts       ~/.cockpit/sessions/{pid}.json mgmt
  jira.ts               REST client
  gitlab.ts             REST client
  sessions.ts           ~/.claude/history.jsonl + transcript parser
  extract.ts            ticket ID and MR URL regex
  summarize.ts          Claude Haiku summaries, cached
  poller.ts             diff-and-emit Jira + GitLab updates
  ws-bus.ts             WS pub/sub
  server.ts             node:http server + ws upgrade
public/
  index.html
  app.js                Preact + htm via esm.sh
  styles.css            dark theme
```
