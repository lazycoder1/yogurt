import { describe, expect, it } from 'vitest'
import { mcpSetups, shellWord } from '../src/shared/mcpSetup'
import { groupFolder } from '../src/main/mcp/paths'

const helper = '/Applications/Teardown.app/Contents/Resources/bin/yogurt-mcp'

describe('store build AI apps setup', () => {
  it('gives each AI app its own command or settings', () => {
    const [codex, code, desktop] = mcpSetups('teardown', helper)
    expect(codex.text).toBe(`codex mcp add teardown -- ${helper}`)
    expect(code.text).toBe(`claude mcp add --scope user teardown -- ${helper}`)
    expect(JSON.parse(desktop.text)).toEqual({ mcpServers: { teardown: { command: helper } } })
    expect([codex.kind, code.kind, desktop.kind]).toEqual(['command', 'command', 'config'])
  })

  it('quotes a path the shell would split', () => {
    expect(shellWord('/Applications/My Apps/Teardown.app/x')).toBe(`'/Applications/My Apps/Teardown.app/x'`)
    expect(shellWord(`/a/it's`)).toBe(`'/a/it'\\''s'`)
    expect(mcpSetups('teardown', '/A B/yogurt-mcp')[0].text).toBe(`codex mcp add teardown -- '/A B/yogurt-mcp'`)
  })

  it('puts the socket in the app group folder under the real home, short enough for a Unix socket', () => {
    const dir = groupFolder('/Users/someone', '4QW5T392AR.com.lazybuilds.teardown')
    expect(dir).toBe('/Users/someone/Library/Group Containers/4QW5T392AR.com.lazybuilds.teardown')
    // sockaddr_un.sun_path is 104 bytes on macOS
    expect(`${dir}/mcp.sock`.length).toBeLessThan(104)
  })
})
