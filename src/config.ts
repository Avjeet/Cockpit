import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { openCodeDataDir } from "./opencode-sessions.ts";

export type JiraConfig = { url: string; email: string; token: string } | null;
export type GitLabConfig = { apiUrl: string; token: string } | null;
export type GitHubConfig = { apiUrl: string; token: string } | null;
export type AnthropicConfig = { apiKey: string } | null;
export type SlackConfigLoaded = { mode: "bot"; token: string; teamId: string } | null;
export type MailConfig = {
  host: string;
  port: number;
  user: string;
  pass: string;
  secure: boolean;
} | null;

export type SessionProvider = "claude" | "opencode";

export type Config = {
  jira: JiraConfig;
  gitlab: GitLabConfig;
  github: GitHubConfig;
  anthropic: AnthropicConfig;
  slack: SlackConfigLoaded;
  mail: MailConfig;
  pinnedProjects: string[];
  pollIntervals: { jiraMs: number; gitlabMs: number; githubMs: number; mailMs: number };
  sessions: { provider: SessionProvider; historyPath: string; projectsRoot: string; openCodeDataDir: string };
  errors: string[];
};

export async function loadConfig(): Promise<Config> {
  const errors: string[] = [];
  const home = homedir();
  const claudeJsonPath = join(home, ".claude.json");

  let claudeJson: any = {};
  try {
    claudeJson = JSON.parse(await readFile(claudeJsonPath, "utf8"));
  } catch (err: any) {
    errors.push(`Could not read ${claudeJsonPath}: ${err.message}`);
  }

  const mcpServers = claudeJson.mcpServers ?? {};

  const jiraEnv = mcpServers["mcp-atlassian"]?.env ?? {};
  const jira: JiraConfig =
    jiraEnv.JIRA_URL && jiraEnv.JIRA_USERNAME && jiraEnv.JIRA_API_TOKEN
      ? {
          url: jiraEnv.JIRA_URL.replace(/\/+$/, ""),
          email: jiraEnv.JIRA_USERNAME,
          token: jiraEnv.JIRA_API_TOKEN,
        }
      : null;
  if (!jira) {
    errors.push(
      "Jira credentials missing: configure mcpServers['mcp-atlassian'].env with JIRA_URL, JIRA_USERNAME, JIRA_API_TOKEN in ~/.claude.json"
    );
  }

  const gitlabEnv = mcpServers["gitlab"]?.env ?? mcpServers["mcp-gitlab"]?.env ?? {};
  const gitlabToken =
    process.env.GITLAB_PERSONAL_ACCESS_TOKEN ||
    process.env.GITLAB_TOKEN ||
    gitlabEnv.GITLAB_PERSONAL_ACCESS_TOKEN ||
    gitlabEnv.GITLAB_TOKEN ||
    "";
  const gitlab: GitLabConfig = gitlabToken
    ? {
        apiUrl: (gitlabEnv.GITLAB_API_URL || "https://gitlab.com/api/v4").replace(/\/+$/, ""),
        token: gitlabToken,
      }
    : null;
  if (!gitlab) {
    errors.push(
      "GitLab credentials missing: add a 'gitlab' MCP block to ~/.claude.json with GITLAB_PERSONAL_ACCESS_TOKEN, or export GITLAB_PERSONAL_ACCESS_TOKEN"
    );
  }

  const anthropicKey = process.env.ANTHROPIC_API_KEY || "";
  const anthropic: AnthropicConfig = anthropicKey ? { apiKey: anthropicKey } : null;
  if (!anthropic) {
    errors.push(
      "ANTHROPIC_API_KEY not set; sessions will show first-prompt only (no LLM summaries)"
    );
  }

  const slackEnv = mcpServers["slack"]?.env ?? mcpServers["mcp-slack"]?.env ?? {};
  let slack: SlackConfigLoaded = null;
  if (slackEnv.SLACK_BOT_TOKEN || slackEnv.SLACK_TOKEN) {
    slack = {
      mode: "bot",
      token: slackEnv.SLACK_BOT_TOKEN ?? slackEnv.SLACK_TOKEN,
      teamId: slackEnv.SLACK_TEAM_ID ?? "",
    };
  }

  // GitHub: env var or mcpServers.github
  const githubEnv = mcpServers["github"]?.env ?? mcpServers["mcp-github"]?.env ?? {};
  const githubToken =
    process.env.GITHUB_TOKEN ||
    process.env.GITHUB_PERSONAL_ACCESS_TOKEN ||
    githubEnv.GITHUB_TOKEN ||
    githubEnv.GITHUB_PERSONAL_ACCESS_TOKEN ||
    "";
  const github: GitHubConfig = githubToken
    ? {
        apiUrl: (githubEnv.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, ""),
        token: githubToken,
      }
    : null;

  // Mail (IMAP). Read from cockpit-specific block in ~/.claude.json under
  // mcpServers.cockpit-mail.env to avoid clashing with anything else.
  const mailEnv = mcpServers["cockpit-mail"]?.env ?? {};
  let mail: MailConfig = null;
  if (mailEnv.MAIL_HOST && mailEnv.MAIL_USER && mailEnv.MAIL_PASS) {
    mail = {
      host: mailEnv.MAIL_HOST,
      port: Number(mailEnv.MAIL_PORT) || 993,
      user: mailEnv.MAIL_USER,
      pass: mailEnv.MAIL_PASS,
      secure: mailEnv.MAIL_SECURE === "false" ? false : true,
    };
  }

  // Auto-detect session provider. Explicit env var wins; otherwise probe for
  // OpenCode data dir, fall back to Claude Code.
  const envProvider = process.env.COCKPIT_SESSION_PROVIDER as SessionProvider | undefined;
  let provider: SessionProvider = envProvider ?? "claude";
  const ocDataDir = openCodeDataDir();
  if (!envProvider) {
    try {
      await stat(join(ocDataDir, "session"));
      provider = "opencode";
    } catch {
      // OpenCode not present — keep "claude"
    }
  }

  return {
    jira,
    gitlab,
    github,
    anthropic,
    slack,
    mail,
    pinnedProjects: ["shop", "theme", "jtlconnector"],
    pollIntervals: { jiraMs: 90_000, gitlabMs: 60_000, githubMs: 90_000, mailMs: 120_000 },
    sessions: {
      provider,
      historyPath: join(home, ".claude", "history.jsonl"),
      projectsRoot: join(home, ".claude", "projects"),
      openCodeDataDir: ocDataDir,
    },
    errors,
  };
}
