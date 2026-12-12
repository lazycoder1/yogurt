/**
 * The brand: everything that names this build to people, to macOS and to other apps. This fork (Teardown) and
 * upstream Yogurt differ only here, so merging either way touches this one file. Upstream's values are in the
 * comments; put them back to build Yogurt again.
 *
 * Code can't import this everywhere, so a test (test/brand.test.ts) holds these in step:
 * electron-builder.yml and package.json (productName, appId, file names, Info.plist sentences), the Mac helpers'
 * Info.plist names, and native/yogurt-mcp/main.swift (the bundle id it opens the app by).
 */

/**
 * The name people see: windows, menus, the tray, onboarding and every sentence that names the app (the locale tables
 * say {product}, which t() fills in). Upstream: 'Yogurt'.
 */
export const productName = 'Teardown'
/**
 * The name the system lists the app under (System Settings' privacy lists, Applications, Spotlight, the firewall):
 * the build's productName. Sentences that send the person to find the app there say {listed}. Upstream: 'Yogurt'.
 */
export const listedName = 'Teardown'
/**
 * The bundle id (Mac), AppUserModelID (Windows). macOS keys its permissions on it: a new one asks for the microphone,
 * the call's sound and the screen again, once. It must never be upstream's, or the AI apps helper could open an
 * installed Yogurt instead. Upstream: 'so.yogurt.app'.
 */
export const appId = 'com.lazybuilds.teardown'
/**
 * The profile folder (settings, meetings, recordings, models) under Application Support / %APPDATA% / ~/.config.
 * Kept as upstream's: existing notes stay where they are with no move, and the native helpers (yogurt-mcp,
 * yogurt-mcp-relay, the Windows installer) look for it by this name. The cost: Teardown and an upstream Yogurt
 * on one computer would share notes and could not run at the same time. Upstream: 'Yogurt'.
 */
export const dataFolder = 'Yogurt'
/**
 * Where an installed copy looks for new versions, or null for none: the updater stays off. A Teardown build must
 * never install an upstream Yogurt release. Upstream: { owner: 'FrigadeHQ', repo: 'yogurt' }.
 */
export const updateFeed: { owner: string; repo: string } | null = null
/**
 * The Mac App Store build: the Apple team, and the app group shared by the app and the AI apps helper (yogurt-mcp).
 * The sandboxed app keeps its profile in its own container, where the helper (started by an AI app, in a sandbox of
 * its own) can't reach, so the MCP socket and the quit mark go in this group's folder instead. The group is also
 * what Chromium's sandboxed processes need to start at all. build/entitlements.mas*.plist and yogurt-mcp/main.swift
 * repeat it. Upstream builds no store version.
 */
export const appleTeam = '4QW5T392AR'
export const appGroup = `${appleTeam}.${appId}`
/** What AI apps see this MCP server as (serverInfo); the tool names stay the same. Upstream: 'yogurt'. */
export const mcpServerName = 'teardown'

/** upstream's site and code: the export credit, About and the sharing pages (sharing.ts) still point here */
export const projectWebsite = 'https://yogurt.so'
export const projectRepository = 'https://github.com/FrigadeHQ/yogurt'
/** the project this one is built on, credited in About (MIT License) */
export const upstreamName = 'Yogurt'
