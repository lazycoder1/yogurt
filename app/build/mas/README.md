# Teardown on TestFlight (Mac App Store build)

## Build eight (2026-12-14): the finished capsule

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612128). `altool --validate-app`: **VERIFY SUCCEEDED
  with no errors**. Not uploaded. Build seven was never uploaded and is kept
  as `Teardown-mas-arm64-build202612127.pkg`.
- The capsule's window is 48×108pt: a 36×96 capsule with a 6pt shadow margin. The voice level is horizontal lines
  stacked vertically, and the old pill and hover card are gone.
- Checked in the sandboxed test copy (fake mode, so nothing asks for permission), with the main window minimised:
  - macOS reports the capsule window as 48×108. Its three 28pt controls are at 10,10, 10,40 and 10,70.
  - Freeze opened the markup screen, and Escape closed it with the capsule still there. Stop ended the recording and
    closed the capsule. Neither brought the main window back.
- Not checked in the app: a click in the shadow margin reaching the window behind. Click-through follows the real
  pointer, which needs full-screen control, and a real click there would land in someone else's window. The unit
  test "passes clicks only in the shadow and the capsule's corners" (test/widgetWindow.test.ts) covers it.

## Build seven (2026-12-14): the minimised recorder is a three-control capsule

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64-build202612127.pkg` (build 202612127). `altool --validate-app`: **VERIFY SUCCEEDED
  with no errors**. Not uploaded. Build six is kept as `Teardown-mas-arm64-build202612126.pkg`.
- Has the widget session's capsule (voice level, Stop, screen freeze; no hover card or transcript), the call-audio fix
  from build six, and both theme fonts.
- Checked in the sandboxed test copy (`com.lazybuilds.teardown.sandboxtest`), run with `YOGURT_FAKE=1` so the
  microphone, call audio and screen are stand-ins and nothing asks for permission:
  - Recording, then Window → Minimize: the capsule shows at the screen edge with "Recording Meeting. Open Meeting",
    "Stop recording" and "Freeze the screen to mark it up (⌥⇧3)". There is no transcript preview.
  - A real click on freeze opened the markup screen with Cancel and Save to transcript. The main window stayed down.
    Escape closed it and the capsule stayed.
  - A real click on Stop ended the recording (`done`) and closed the capsule. The main window stayed down.
- Not checked: the real microphone, call audio or screen capture under the capsule. Those need the permissions, which
  only a person can allow.

## Build six (2026-12-13): call audio decided from what the tap delivers

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64-build202612126.pkg` (build 202612126). `altool --validate-app`: **VERIFY SUCCEEDED
  with no errors**. Not uploaded. Build five is kept as `Teardown-mas-arm64-build202612125.pkg`.
- Fixed: "can't hear the call audio" showed at every recording start in the store build (builds 123 to 125). With no
  private TCC, the status was only ever asked or unknown, and recording start warned on anything but granted.
- Sandboxed probe (2026-12-13): in every case the tap, the device and the IO proc start with noErr and buffers arrive.
  Allowed with sound gives real samples. Allowed with nothing playing, not asked yet, and denied all give exact zeros.
- So now (`src/main/storeCallAudio.ts`): the first non-zero sample on a recording's call side sets `audioHeard`, which
  makes it granted. Before that it reads as asked or unknown and never warns. Only a tap that fails to start warns.
  The auto-start before a call no longer needs granted in the store build.

## Build five (2026-12-12): build four plus the bundled theme fonts

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612125). `altool --validate-app`: **VERIFY SUCCEEDED
  with no errors**. Not uploaded. Build four's package is kept as `Teardown-mas-arm64-build202612124.pkg`; it has no
  font files.
- Both fonts are in the packaged `app.asar` (`out/renderer/assets/Figtree-latin-wght-*.woff2` and
  `EBGaramond-latin-600-*.woff2`), byte-identical to the sources, and the CSS's `@font-face` rules point at them.

## Build four (2026-12-12): build three plus the onboarding session's theme and logo fixes

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612124), from the combined tree. `altool
  --validate-app`: **VERIFY SUCCEEDED with no errors**. Not uploaded. Build three's package is kept as
  `Teardown-mas-arm64-build202612123.pkg`.

## Build three (2026-12-12): dictation, shortcuts, auto-export on; no private API

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612123, version 0.3.117). Build two's package is kept
  as `Teardown-mas-arm64-build202612122.pkg`.
- Only two things stay off in the store build: **names in calls** (the sandbox refuses Accessibility's server, so it
  can't read call windows; Settings says so) and **the updater** (TestFlight updates the app).
- **Dictation and every global shortcut** (dictation, start/stop recording, mute mic, open Teardown) were all behind
  `dictationAvailable`, which was false in the store build. They're on now. Shortcuts use Electron's `globalShortcut`,
  which works sandboxed with no prompt.
  - **Paste**: `CGEventPost` with the sandbox's own "post events" permission. `ax-auth` calls
    `CGRequestPostEventAccess`, and the entry appears under Privacy & Security → Accessibility. Until it's allowed, the
    words are copied and the pill says "Copied. Press ⌘V to paste." Settings → Dictation says the same.
  - The focused field can't be checked, because Accessibility is refused. Secure input (password fields) is still
    detected, and nothing is pasted or kept then.
  - **Fn / right-side modifier / Escape**: listen-only taps, which need Input Monitoring. "Allow Input Monitoring to use
    this key" calls `CGRequestListenEventAccess` and opens the pane. The default ⌘⇧Space needs nothing.
- **Call audio**: `yogurt-mac`, `yogurt-audio` and `yogurt-mcp` are built with `-D MAS` (`TEARDOWN_MAS=1 sh
  scripts/native.sh`, which `release-mas.sh` uses), so they contain no private API (`TCCAccess*`,
  `_AXUIElementGetWindow`); `release-mas.sh` checks this.
  - The store build starts the tap directly. `yogurt-audio audio-auth` starts one for 2 s, which shows the system's
    prompt.
  - The answer can't be read without private TCC, so once call audio has been asked for, the row says "Check in
    Settings" (`audioAsked`).
- **Auto-export**: the folder panel returns a security-scoped bookmark (`autoExportBookmark`). It's opened at each
  launch with `app.startAccessingSecurityScopedResource`. A folder without a bookmark is picked again.
- Checked in a sandbox (the probe app and the store helpers, each signed with app-sandbox only):
  - The sandbox **denies `mach-lookup com.apple.axserver`**, so AX into other apps (names in calls, the focused field)
    can't work. It also denies `com.apple.universalaccessAuthWarn`, so Accessibility's own prompt can't show.
  - Allowed: `CGRequestPostEventAccess` reaches tccd (`kTCCServicePostEvent`), listen-only taps can be created, and
    `RegisterEventHotKey` works.
  - `AudioHardwareCreateProcessTap` works, and `yogurt-audio audio-auth` started a tap (`{"started":true}`). tccd showed
    the System Audio Recording prompt (`AUTHREQ_PROMPTING kTCCServiceAudioCapture`).
  - Store `yogurt-mac` without any grant:
    - `fn-watch` and `escape-watch` exit 2, so the key reads as needing permission.
    - `dictation-deliver copy` puts the words on the clipboard.
    - `dictation-deliver paste` falls back to copy (exit 2).
  - In the sandboxed test app:
    - All four shortcuts register (`taken: false`), and right Option reads `fnStatus: permission`.
    - Settings → Dictation shows the copy-then-⌘V wording.
    - Settings → Recording shows the names-in-calls line, and Storage shows auto-export.
- Needs a person (prompts, a panel):
  - Dictate with the mic allowed. Allow Accessibility and check that it pastes; allow Input Monitoring and check Fn.
  - Pick an auto-export folder, quit, relaunch, and check that a new meeting is written there.
  - Allow call audio and check that a call's other side is recorded.

## Build two (2026-12-12): AI apps on in the store build

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612122, version 0.3.117). `xcrun altool --validate-app`
  with the App Store Connect API key: **VERIFY SUCCEEDED with no errors** (the app group passes with the current
  profile). Not uploaded. Build one's package is kept as `Teardown-mas-arm64-build202612121.pkg`.
- AI apps (MCP) are on in the store build. The sandboxed app puts `mcp.sock` and the `quit-by-user` mark in the app
  group's folder, `~/Library/Group Containers/4QW5T392AR.com.lazybuilds.teardown/` (`helperFolder`,
  src/main/mcp/index.ts; `appGroup`, src/shared/project.ts). The Developer ID build keeps them in the profile folder.
- `yogurt-mcp` is started by the AI app, not by Teardown, so it can't inherit Teardown's sandbox. It has a sandbox of its
  own plus the same app group (`entitlements.mas.mcp.plist`). When it runs sandboxed (`APP_SANDBOX_CONTAINER_ID` is
  set), it looks in the group folder (`containerURL(forSecurityApplicationGroupIdentifier:)`); otherwise it uses the
  profile folder as before. `release-mas.sh` checks the helper has the group.
- A sandboxed app can't write Codex's or Claude's settings. Settings → AI apps in the store build shows one entry per
  app, each with Copy (src/shared/mcpSetup.ts):
  `codex mcp add teardown -- <helper>`, `claude mcp add --scope user teardown -- <helper>`, and the Claude Desktop
  `mcpServers` JSON.
- Checked in the sandboxed test copy:
  - A stdio MCP client run from a clean shell through the bundled helper: initialize, 44 tools listed, `create_meeting`,
    `list_meetings`, `get_meeting` and `get_transcript` all answered from the sandboxed app's own data.
  - `codex mcp add` and `claude mcp add`, each with a throwaway config folder: both accepted the commands as shown.
    Claude Code's health check reported "✔ Connected".
  - The Settings screen shows the three entries, and Copy copies the exact command.
- Not checked: the helper opening a closed Teardown (`open -b com.lazybuilds.teardown` from inside its sandbox). The
  test copy has a different bundle id, and a store-signed app only runs once installed from TestFlight. Check it on
  the TestFlight build: quit Teardown with the app's own Quit (no mark is left, as an AI app can still start it), then
  start a chat in Claude.

## Build one (2026-12-12): internal TestFlight only

- Signed `.pkg`: `app/dist-mas/Teardown-mas-arm64.pkg` (build 202612121, version 0.3.117), app signed
  "Apple Distribution", package signed "3rd Party Mac Developer Installer", store profile embedded. Not validated with
  App Store Connect and not uploaded (no credential yet).
- **The app group is required**, not optional: without `com.apple.security.application-groups` Electron dies at launch
  (`bootstrap_check_in 4QW5T392AR.<bundle id>.MachPortRendezvousServer: Permission denied`). It is in
  `entitlements.mas.plist`. The current profile has no App Groups; team-prefixed groups normally pass on macOS, but
  enabling App Groups on the App ID (group `4QW5T392AR.com.lazybuilds.teardown`) and regenerating the profile removes
  the risk of the upload being rejected for it.
- Gated in the store build (`capabilities(platform, process.mas)`, shared/platform.ts), each saying "Not in this
  TestFlight build yet. It comes in an update.": dictation, AI apps (MCP), auto-export to a folder; names in calls
  (and so the Accessibility row) are off; the updater is off (`updatesOn({ store })`).
- Checked in a sandboxed copy (same mas Electron and entitlements, Developer ID signed, bundle id
  `com.lazybuilds.teardown.sandboxtest`): launches; sandboxed `yogurt-mac` runs; model downloads work; parakeet-server
  transcribes on Metal; the notes model loads on Metal and answers. Not checked (need a person to click Allow):
  microphone, call audio, Screen Recording / freeze, calendar prompt.
- `release-mas.sh`: `TEARDOWN_MAS_PREBUILT=1` packages an already-built `out/` and `resources/bin` (what build one used,
  from a copy of `app/` so the running dev app's files were never rebuilt).

Status before build one: **Phase 1, prepared, not applied.** Nothing in `electron-builder.yml` or the app's code is changed yet; the files
below are new. A store build is a different app from the Developer ID dmg: bundle id `com.lazybuilds.teardown`, its
own sandbox container, its own permissions, no auto-update. It does not see the dmg build's notes.

| File | What it is |
| --- | --- |
| `build/entitlements.mas.plist` | the app's entitlements (sandbox, app group, mic, calendar, network, files, Apple Events) |
| `build/entitlements.mas.inherit.plist` | every program Teardown starts: `app-sandbox` + `inherit`, nothing else |
| `build/entitlements.mas.mcp.plist` | `yogurt-mcp` only: its own sandbox + the app group (an AI app starts it, not Teardown) |
| `build/entitlements.mas.loginhelper.plist` | Electron's Login Helper: its own sandbox |
| `build/mas/electron-builder.mas.yml` | the `mas` / `masDev` config, extending `electron-builder.yml` (proposal) |
| `scripts/sign-mas.cjs` | `mas.sign`: replaces `scripts/sign.cjs`, whose per-helper hardened-runtime sets would leave helpers unsandboxed |
| `scripts/release-mas.sh` | build → sign → `.pkg` → local checks → (opt-in) `altool --validate-app` / `--upload-app` |

## What the owner must do by hand (developer portal + App Store Connect)

Checked on this Mac on 2026-12-12: the keychain has **Developer ID Application**, **Apple Distribution** and
**Apple Development** for team 4QW5T392AR. It has **no installer certificate** and **no macOS provisioning profile**
(only iOS profiles for other apps). No App Store Connect API key is in `~/.appstoreconnect/private_keys`.

1. **App ID** `com.lazybuilds.teardown` (exists). In its capabilities, enable **App Groups** and add
   `4QW5T392AR.com.lazybuilds.teardown`. (On macOS a team-prefixed group needs no separate registration for store apps,
   but listing it keeps the profile's entitlements and the app's in step; regenerate profiles after this.)
   Nothing else to enable: microphone, calendar, network and sandbox are not portal capabilities.
2. **Mac Installer Distribution certificate** (Certificates → + → "Mac Installer Distribution"), from a CSR made in
   Keychain Access on this Mac. Its keychain name is `3rd Party Mac Developer Installer: Gautam Sabhahit (4QW5T392AR)`.
   electron-builder signs the `.pkg` with it; without it there is no upload.
3. **Mac App Store provisioning profile** (Profiles → + → Distribution → "Mac App Store Connect"), App ID
   `com.lazybuilds.teardown`, certificate "Apple Distribution". Save it as
   `app/build/mas/Teardown_Mac_App_Store.provisionprofile`. (Contains no secret; commit it or keep it out, your call.)
4. *(for testing the sandbox before uploading)* Register this Mac (Devices → + , its Provisioning UDID from
   System Information → Hardware), then a **macOS App Development** profile for the same App ID with the
   "Apple Development" certificate → `app/build/mas/Teardown_Mac_Development.provisionprofile`.
5. **An upload credential**, one of:
   - API key: App Store Connect → Users and Access → Integrations → Team Keys → +, role **App Manager**. Download
     `AuthKey_<KEY_ID>.p8` once into `~/.appstoreconnect/private_keys/`. Run with
     `TEARDOWN_ASC_KEY_ID=… TEARDOWN_ASC_ISSUER_ID=…`.
   - or an app-specific password (appleid.apple.com), stored once with
     `xcrun altool --store-password-in-keychain-item teardown-asc -u <Apple ID> -p <password>`, run with
     `TEARDOWN_ASC_APPLE_ID=<Apple ID>`.
6. **App Store Connect, app "Teardown Notes"** (Apple id 6846332647): nothing is needed for *internal* TestFlight beyond
   the app record and adding yourself under TestFlight → Internal Testing. For *external* testers: the TestFlight
   "Test Information" (feedback email, description, privacy policy URL) and a Beta App Review. The App Privacy
   questionnaire is required before external testing; with everything on device the answer is "Data Not Collected",
   unless link sharing or Granola sync sends data, which should be checked. The store name can stay "Teardown Notes";
   the name under the icon is `CFBundleDisplayName` = "Teardown".

Then: `cd app && sh scripts/release-mas.sh` (checks only), `TEARDOWN_MAS_VALIDATE=1 …`, `TEARDOWN_MAS_UPLOAD=1 …`.

## Feature by feature, under the App Sandbox

Legend: **OK** works as is · **ENT** works with the named entitlement (already in the files above) ·
**CODE** needs a code change (Phase 2) · **NO** cannot work in a sandboxed store app.

| Feature | Verdict | Detail |
| --- | --- | --- |
| Microphone (yogurt-audio, dictation) | **ENT** | `device.audio-input` on the app; the helper inherits it. Prompt: `NSMicrophoneUsageDescription`. |
| System / call audio (Core Audio process tap) | **OK** + **CODE** | Taps need no entitlement, only `NSAudioCaptureUsageDescription`. But `yogurt-audio` and `yogurt-mac` check and request it by `dlopen`ing the private TCC.framework (`TCCAccessPreflight`/`TCCAccessRequest`): private API, a rejection reason at review (2.5.1), and possibly blocked by the sandbox. Store build: drop those calls; the first tap triggers the system prompt, and a silent tap means "denied". |
| Screen Recording (desktopCapturer, freeze) | **OK** | No entitlement or Info.plist key exists; `desktopCapturer` (ScreenCaptureKit) works sandboxed and the system prompt names Teardown. Same monthly re-confirm prompt as the dmg build. Verify in Phase 2. |
| Calendar (EventKit in yogurt-mac) | **ENT** | `personal-information.calendars`; helper inherits. Prompt: `NSCalendars(FullAccess)UsageDescription`. Verify the prompt attributes to Teardown from a sandboxed child. |
| Accessibility: dictation paste (CGEvent ⌘V), focused-field read, Fn/Escape taps | **CODE**, partly **NO** | Posting synthetic keys (`CGEventPost`) is allowed sandboxed once the person grants Accessibility (MAS clipboard apps do this). Reading other apps' AX elements (focused field check, `call-watch`'s call-window trees, Firefox title) and `.defaultTap` event taps are, per Apple's DTS, not available to sandboxed apps; `.listenOnly` taps need Input Monitoring instead. Store build: keep paste, switch Fn/Escape to listen-only taps (Input Monitoring prompt), drop the focus check and AX call names. To confirm in Phase 2 on a real mas-dev build before promising dictation. |
| Names in calls (AX trees of Zoom/Meet/Teams) | **NO** | AX into other apps; also uses private `_AXUIElementGetWindow`. Gate off with an explanation. |
| Browser tab title (call detection), pause Music/Spotify | **ENT** (temporary exception) | `temporary-exception.apple-events` naming each browser and player (in the plist). Fine for internal TestFlight; App Review may reject it, then gate off. |
| Global shortcuts (freeze, record, mic, open, dictation) | **OK** | Electron `globalShortcut` (Carbon hot keys) works sandboxed, no prompt. |
| Bundled helpers (`yogurt-mac`, `yogurt-audio`, `whisper-server`, `parakeet-server`, `.node` addons) | **ENT** | Signed with `entitlements.mas.inherit.plist` by `scripts/sign-mas.cjs`. Child processes inherit the app's sandbox (so whisper-server's 127.0.0.1 port is covered by the app's `network.server`). |
| `yogurt-mcp` (AI apps → Teardown) | **CODE** + **ENT** | Started by Claude/Cursor, not Teardown, so inherit-only would be killed: own sandbox + app group (`entitlements.mas.mcp.plist`). **The socket must move**: in the container `<home>/Library/Containers/com.lazybuilds.teardown/Data/Library/Application Support/Teardown/mcp.sock` is ~115 bytes for this user, over the 104-byte `sun_path` limit, and the helper's own sandbox can't see it anyway. Use the group container `~/Library/Group Containers/4QW5T392AR.com.lazybuilds.teardown/mcp.sock` (90 bytes here): app via `app.getPath` + group path, helper via `FileManager.containerURL(forSecurityApplicationGroupIdentifier:)`. Also: helper opens `so.yogurt.app` (must be `com.lazybuilds.teardown`), reads `quit-by-user` from the profile (move to the group container), and its `CFBundleIdentifier` `so.yogurt.mcp` should become `com.lazybuilds.teardown.mcp`. On macOS 15+ a non-provisioned helper touching a group container may show "would like to access data from other apps": test. |
| AI apps settings: config snippet / path shown | **CODE** (small) | The path to tell AI apps is `/Applications/Teardown.app/Contents/Resources/bin/yogurt-mcp`; the app cannot write other apps' config files (it doesn't today). |
| Local models: download + node-llama-cpp (Metal) | **OK** | Models are data, downloaded into the container (`network.client`). node-llama-cpp's `.node`/`.dylib` are in the bundle (asarUnpack) and signed with the app; without hardened runtime there is no library validation to fight, and `allow-jit` is moot. Metal works sandboxed. Container must have room for multi-GB models (same disk). Nothing executable is downloaded (guideline 2.5.2): keep it that way. |
| `node:sqlite` | **OK** | Databases live in the container's Application Support. |
| Keychain (`safeStorage`) | **OK** | Own keychain items; a fresh store install starts with none. |
| Auto-update (electron-updater) | **CODE** | Must be off: `process.mas` → no update checks, no "Update" pill/menu. Electron's mas build ships without Squirrel; the script fails if Squirrel is present. |
| Opening System Settings panes (`x-apple.systempreferences:`) | **OK** | `shell.openExternal` of a URL is allowed. |
| Login item | **OK** | Electron's mas build implements `setLoginItemSettings` (SMAppService); Login Helper is signed with its own sandbox. |
| Network client | **ENT** | `network.client`. |
| Local servers (whisper 127.0.0.1, Granola OAuth loopback, iPhone companion) | **ENT** | `network.server`; companion also needs `NSLocalNetworkUsageDescription` + `NSBonjourServices` (in the yml). |
| Save/Open panels (export, backup, restore, audio upload) | **ENT** | `files.user-selected.read-write`. |
| Auto-export to a chosen folder (across launches) | **CODE** + **ENT** | Needs security-scoped bookmarks: `dialog.showOpenDialog({ securityScopedBookmarks: true })`, store the bookmark, `app.startAccessingSecurityScopedResource(bookmark)` before writing. Entitlement `files.bookmarks.app-scope` is in. Without the code it works until relaunch, then fails. |
| Granola local import hint (`~/Library/Application Support/Granola`) | **ENT** (temporary exception) | Read-only home-relative exception in the plist; otherwise a sandboxed `homedir()` is the container and the hint never shows. Granola's OAuth/MCP import is unaffected. |
| Fn key's system action (`defaults read com.apple.HIToolbox`) | **CODE** (minor) | A sandboxed `defaults` reads the container's prefs, so it returns nothing; the code already treats that as "unknown". Fine. |
| "Restart" (`open -n -a <app>`) | **OK** | Prefer `app.relaunch()` in the mas build. |
| Data from the dmg build | **NO** (by design) | A store install has its own container and bundle id; meetings recorded by the dmg build aren't visible. Use Backup → Restore to move them. |

## Electron / electron-builder facts this rests on (checked in node_modules)

- Electron 44.9.1, electron-builder / app-builder-lib 26.17.0, @electron/osx-sign 1.3.3.
- `mas` options = `mac` options deep-merged with `mas` options (`macPackager.js`), so `mac.sign: scripts/sign.cjs`,
  `mac.entitlements` and `mac.extendInfo` would leak into the store build: the yml overrides each.
- Store signing identities: `Apple Distribution` / `3rd Party Mac Developer Application`; `.pkg`:
  `3rd Party Mac Developer Installer`; mas-dev: `Apple Development`, no `.pkg` (`MacTargetHelper.js`).
- Hardened runtime is off for mas unless `hardenedRuntime: true`.
- Entitlements per file: the app → `mas.entitlements`; `Library/LoginItems` → `entitlementsLoginHelper`; everything
  else → `entitlementsInherit`.
- `ElectronTeamID` is **not** added by electron-builder; the yml adds it to Info.plist.
- `afterPack` (`scripts/after-pack.cjs`) only treats `darwin` as a Mac, so the store build skips the executable-UUID
  rewrite (`mac-uuid.cjs`). Harmless; Phase 2 can add `mas`.
- The Electron mas zip is downloaded by electron-builder on first build (~100 MB).
- Dry run, 2026-12-12, unsigned (`--mac mas --dir -c.mas.identity=null` with this config): packs fine (438 MB).
  Info.plist: `com.lazybuilds.teardown`, Teardown, ElectronTeamID 4QW5T392AR, ITSAppUsesNonExemptEncryption false,
  min 14.4. No Squirrel, no crashpad. Programs to sign: `MacOS/Teardown`, the 4 `Teardown Helper*` apps, `Teardown Login
  Helper`, and `Resources/bin/{yogurt-mac,yogurt-audio,yogurt-mcp,whisper-server,parakeet-server}`. `asar-check` passes.
  `dist-mas/` is not in `.gitignore` yet (Phase 2).

## Review risks (beyond internal TestFlight)

Internal TestFlight testers get builds after automated processing, no App Review. External testers and the store
go through review, where these are the likely problems:
1. Private API: `TCCAccessPreflight`/`TCCAccessRequest` via `dlopen`, `_AXUIElementGetWindow`. Remove from the store build.
2. Temporary-exception entitlements (Apple Events targets, Granola folder): each needs a written justification.
3. Accessibility for dictation: allowed for posting keys, scrutinised; describe it in review notes.
4. Screen Recording + system audio + mic in one app: explain the meeting-notes purpose in review notes.
