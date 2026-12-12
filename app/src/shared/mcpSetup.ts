/**
 * The Mac App Store build can't write an AI app's settings (they're outside its sandbox), so Settings → AI apps
 * shows what to paste instead, one per app. The CLIs' syntax as of Codex CLI 0.169 (`codex mcp add <NAME> -- <COMMAND>`)
 * and Claude Code 2.1 (`claude mcp add [--scope user] <name> -- <command>`); Claude Desktop reads
 * claude_desktop_config.json's mcpServers.
 */
export type McpClient = 'codex' | 'claude-code' | 'claude-desktop'
export type McpSetup = { client: McpClient; name: string; kind: 'command' | 'config'; text: string }

/** a word the shell passes as it is: left bare when it's plain, else in single quotes */
export function shellWord(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}

/** server: the MCP server's name (project.ts mcpServerName); helper: yogurt-mcp inside the installed app */
export function mcpSetups(server: string, helper: string): McpSetup[] {
  const name = shellWord(server)
  const cmd = shellWord(helper)
  return [
    { client: 'codex', name: 'Codex', kind: 'command', text: `codex mcp add ${name} -- ${cmd}` },
    // --scope user: every project of the person's, as their meetings aren't one project's
    { client: 'claude-code', name: 'Claude Code', kind: 'command', text: `claude mcp add --scope user ${name} -- ${cmd}` },
    { client: 'claude-desktop', name: 'Claude Desktop', kind: 'config', text: JSON.stringify({ mcpServers: { [server]: { command: helper } } }, null, 2) },
  ]
}
