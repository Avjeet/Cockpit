// Reads & writes credential blocks in ~/.claude.json (mcpServers.{slack,gitlab,...})
// without overwriting other keys. Used by Settings → Connect / Disconnect.
//
// SAFETY: every write creates a timestamped backup at
// ~/.cockpit/backups/claude.json.<ts>.bak BEFORE writing. This is a recovery
// path for accidental deletions / bad writes. The newest 10 are kept.

import { mkdir, readFile, readdir, unlink, writeFile, copyFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const CLAUDE_JSON = join(homedir(), ".claude.json");
const BACKUP_DIR = join(homedir(), ".cockpit", "backups");
const MAX_BACKUPS = 10;

async function readClaudeJson(): Promise<any> {
  const raw = await readFile(CLAUDE_JSON, "utf8");
  return JSON.parse(raw);
}

async function backupClaudeJson(): Promise<string | null> {
  try {
    await mkdir(BACKUP_DIR, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = join(BACKUP_DIR, `claude.json.${ts}.bak`);
    await copyFile(CLAUDE_JSON, dest);
    // Trim oldest backups
    try {
      const files = (await readdir(BACKUP_DIR))
        .filter((f) => f.startsWith("claude.json.") && f.endsWith(".bak"))
        .sort();
      while (files.length > MAX_BACKUPS) {
        const oldest = files.shift()!;
        await unlink(join(BACKUP_DIR, oldest)).catch(() => {});
      }
    } catch { /* ignore trim errors */ }
    return dest;
  } catch (err: any) {
    // If the source doesn't exist there's nothing to back up; that's fine.
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

async function writeClaudeJson(data: any): Promise<void> {
  await backupClaudeJson();
  await writeFile(CLAUDE_JSON, JSON.stringify(data, null, 2));
}

export async function listBackups(): Promise<string[]> {
  try {
    const files = await readdir(BACKUP_DIR);
    return files
      .filter((f) => f.startsWith("claude.json.") && f.endsWith(".bak"))
      .sort()
      .reverse()
      .map((f) => join(BACKUP_DIR, f));
  } catch {
    return [];
  }
}

export async function setSlackCredentials(
  args: { mode: "bot"; token: string; teamId: string }
): Promise<void> {
  const data = await readClaudeJson();
  if (!data.mcpServers) data.mcpServers = {};
  data.mcpServers.slack = {
    type: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-slack"],
    env: {
      SLACK_BOT_TOKEN: args.token,
      SLACK_TEAM_ID: args.teamId,
    },
  };
  await writeClaudeJson(data);
}

export async function clearSlackCredentials(): Promise<void> {
  const data = await readClaudeJson();
  if (data.mcpServers?.slack) {
    delete data.mcpServers.slack;
    await writeClaudeJson(data);
  }
}

export async function setJiraCredentials(
  args: { url: string; email: string; token: string }
): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  if (!data.mcpServers) data.mcpServers = {};
  // Preserve existing block (command, args, etc.) and just update env.
  const existing = data.mcpServers["mcp-atlassian"] ?? {
    type: "stdio",
    command: "uvx",
    args: ["mcp-atlassian"],
  };
  data.mcpServers["mcp-atlassian"] = {
    ...existing,
    env: {
      ...(existing.env ?? {}),
      JIRA_URL: args.url.replace(/\/+$/, ""),
      JIRA_USERNAME: args.email,
      JIRA_API_TOKEN: args.token,
    },
  };
  await writeClaudeJson(data);
}

export async function clearJiraCredentials(): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  const env = data.mcpServers?.["mcp-atlassian"]?.env;
  if (env) {
    delete env.JIRA_URL;
    delete env.JIRA_USERNAME;
    delete env.JIRA_API_TOKEN;
    await writeClaudeJson(data);
  }
}

export async function setGitLabCredentials(
  args: { apiUrl?: string; token: string }
): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  if (!data.mcpServers) data.mcpServers = {};
  const existing = data.mcpServers["gitlab"] ?? data.mcpServers["mcp-gitlab"] ?? {
    type: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-gitlab"],
  };
  data.mcpServers["gitlab"] = {
    ...existing,
    env: {
      ...(existing.env ?? {}),
      GITLAB_PERSONAL_ACCESS_TOKEN: args.token,
      ...(args.apiUrl ? { GITLAB_API_URL: args.apiUrl.replace(/\/+$/, "") } : {}),
    },
  };
  await writeClaudeJson(data);
}

export async function clearGitLabCredentials(): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  for (const key of ["gitlab", "mcp-gitlab"]) {
    const env = data.mcpServers?.[key]?.env;
    if (env) {
      delete env.GITLAB_PERSONAL_ACCESS_TOKEN;
      delete env.GITLAB_TOKEN;
    }
  }
  await writeClaudeJson(data);
}

export async function setGitHubCredentials(
  args: { apiUrl?: string; token: string }
): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  if (!data.mcpServers) data.mcpServers = {};
  const existing = data.mcpServers["github"] ?? data.mcpServers["mcp-github"] ?? {
    type: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
  };
  data.mcpServers["github"] = {
    ...existing,
    env: {
      ...(existing.env ?? {}),
      GITHUB_PERSONAL_ACCESS_TOKEN: args.token,
      GITHUB_TOKEN: args.token,
      ...(args.apiUrl ? { GITHUB_API_URL: args.apiUrl.replace(/\/+$/, "") } : {}),
    },
  };
  await writeClaudeJson(data);
}

export async function clearGitHubCredentials(): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  for (const key of ["github", "mcp-github"]) {
    const env = data.mcpServers?.[key]?.env;
    if (env) {
      delete env.GITHUB_PERSONAL_ACCESS_TOKEN;
      delete env.GITHUB_TOKEN;
    }
  }
  await writeClaudeJson(data);
}

export async function setMailCredentials(
  args: { host: string; port: number; user: string; pass: string; secure: boolean }
): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  if (!data.mcpServers) data.mcpServers = {};
  data.mcpServers["cockpit-mail"] = {
    // Not actually a real MCP server — cockpit-only credential block.
    type: "stdio",
    command: "true",
    args: [],
    env: {
      MAIL_HOST: args.host,
      MAIL_PORT: String(args.port),
      MAIL_USER: args.user,
      MAIL_PASS: args.pass,
      MAIL_SECURE: args.secure ? "true" : "false",
    },
  };
  await writeClaudeJson(data);
}

export async function clearMailCredentials(): Promise<void> {
  const data = await readClaudeJson().catch(() => ({}));
  if (data.mcpServers?.["cockpit-mail"]) {
    delete data.mcpServers["cockpit-mail"];
    await writeClaudeJson(data);
  }
}
