#!/bin/sh
# Teardown for the Mac App Store / TestFlight: app/dist-mas/Teardown-mas-arm64.pkg, sandboxed, signed, checked, and
# (only when asked) validated and uploaded to App Store Connect. Setup the owner does once: build/mas/README.md.
#
#   sh scripts/release-mas.sh                 build + sign + local checks, nothing sent to Apple
#   TEARDOWN_MAS_VALIDATE=1 sh scripts/...    ...then App Store Connect's validation (sends the .pkg, uploads nothing)
#   TEARDOWN_MAS_UPLOAD=1 sh scripts/...      ...then upload: the build appears in TestFlight after processing
#   TEARDOWN_MAS_TYPE=mas-dev sh scripts/...  development-signed app to run on this Mac (no .pkg, never uploaded)
#
# Credentials (never stored in this repository; pick one):
#   App Store Connect API key (recommended): App Store Connect → Users and Access → Integrations → Team Keys,
#     role "App Manager". Put AuthKey_<KEY_ID>.p8 in ~/.appstoreconnect/private_keys/ (altool looks there), then
#       TEARDOWN_ASC_KEY_ID=<KEY_ID> TEARDOWN_ASC_ISSUER_ID=<issuer uuid>
#   or an app-specific password (appleid.apple.com → Sign-In and Security), kept in the keychain:
#       xcrun altool --store-password-in-keychain-item teardown-asc -u <Apple ID> -p <app-specific password>
#       TEARDOWN_ASC_APPLE_ID=<Apple ID>      (the script then uses -p @keychain:teardown-asc)
#
# Other settings: TEARDOWN_BUILD_NUMBER (CFBundleVersion; must grow with every upload, default: UTC yyyymmddHHMM),
# TEARDOWN_MAS_SIGN_ID (default: the keychain's Apple Distribution identity for team 4QW5T392AR),
# TEARDOWN_MAS_PREBUILT=1 (package the out/ and resources/bin already there: no helper or app rebuild, no npm rebuild).
#
# Like release-mac.sh, this rebuilds out/ and resources/bin: run it in a separate checkout (git worktree) while a
# dev copy of the app is running from this one. It refuses to run if it sees one, unless TEARDOWN_MAS_FORCE=1.
set -e
cd "$(dirname "$0")/.."
TEAM=4QW5T392AR
BUNDLE_ID=com.lazybuilds.teardown
TYPE="${TEARDOWN_MAS_TYPE:-mas}"
CONFIG=build/mas/electron-builder.mas.yml
OUT=dist-mas
BUILD_NUMBER="${TEARDOWN_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}"

case "$TYPE" in mas|mas-dev) ;; *) echo "TEARDOWN_MAS_TYPE must be mas or mas-dev" >&2; exit 1;; esac

# --- what must exist before building -------------------------------------------------------------------------------
missing=0
need() { echo "missing: $1" >&2; missing=1; }
if [ "$TYPE" = mas ]; then
  security find-identity -v -p codesigning | grep -q "Apple Distribution: .*($TEAM)" \
    || security find-identity -v -p codesigning | grep -q "3rd Party Mac Developer Application: .*($TEAM)" \
    || need "an Apple Distribution certificate for team $TEAM in the keychain"
  # installer certificates are not code-signing identities: list them without -p codesigning
  security find-identity -v | grep -q "3rd Party Mac Developer Installer: .*($TEAM)" \
    || need "a Mac Installer Distribution certificate (\"3rd Party Mac Developer Installer\") for team $TEAM (README step 2)"
  [ -f build/mas/Teardown_Mac_App_Store.provisionprofile ] \
    || need "build/mas/Teardown_Mac_App_Store.provisionprofile (README step 3)"
else
  security find-identity -v -p codesigning | grep -q "Apple Development: " || need "an Apple Development certificate"
  [ -f build/mas/Teardown_Mac_Development.provisionprofile ] \
    || need "build/mas/Teardown_Mac_Development.provisionprofile listing this Mac (README step 4)"
fi
for f in build/entitlements.mas.plist build/entitlements.mas.inherit.plist build/entitlements.mas.mcp.plist \
         build/entitlements.mas.loginhelper.plist scripts/sign-mas.cjs "$CONFIG"; do
  [ -f "$f" ] || need "$f"
done
[ "$missing" = 0 ] || { echo "See app/build/mas/README.md." >&2; exit 1; }

# the profile must be for this app and this team
profile_check() {
  plist=$(security cms -D -i "$1") || { echo "$1 is not a readable provisioning profile" >&2; exit 1; }
  appid=$(printf '%s' "$plist" | plutil -extract Entitlements.com\\.apple\\.application-identifier raw -o - - 2>/dev/null || true)
  [ "$appid" = "$TEAM.$BUNDLE_ID" ] || { echo "$1 is for '$appid', not $TEAM.$BUNDLE_ID" >&2; exit 1; }
  expiry=$(printf '%s' "$plist" | plutil -extract ExpirationDate raw -o - - 2>/dev/null || true)
  echo "  • profile $1: $appid, expires $expiry"
}
if [ "$TYPE" = mas ]; then profile_check build/mas/Teardown_Mac_App_Store.provisionprofile
else profile_check build/mas/Teardown_Mac_Development.provisionprofile; fi

if [ "${TEARDOWN_MAS_PREBUILT:-0}" != 1 ] && [ "${TEARDOWN_MAS_FORCE:-0}" != 1 ] && pgrep -f "$(cd .. && pwd)/node_modules/electron/dist/Electron.app" >/dev/null 2>&1; then
  echo "A dev copy of the app is running from this checkout; this script rebuilds out/ and resources/bin under it." >&2
  echo "Run it from a git worktree, or set TEARDOWN_MAS_FORCE=1." >&2
  exit 1
fi

# --- build ----------------------------------------------------------------------------------------------------------
rm -rf "$OUT"
SIGN_ARGS=""
if [ "${TEARDOWN_MAS_PREBUILT:-0}" = 1 ]; then
  [ -f out/main/index.js ] && [ -x resources/bin/yogurt-audio ] || { echo "TEARDOWN_MAS_PREBUILT=1 needs out/ and resources/bin built" >&2; exit 1; }
  SIGN_ARGS="-c.npmRebuild=false"
else
  node scripts/notification-native.mjs
  TEARDOWN_MAS=1 sh scripts/native.sh
  npx electron-vite build
fi
[ -n "$TEARDOWN_MAS_SIGN_ID" ] && SIGN_ARGS="$SIGN_ARGS -c.mas.identity=$TEARDOWN_MAS_SIGN_ID"
npx electron-builder --mac "$TYPE" --publish never --config "$CONFIG" -c.buildVersion="$BUILD_NUMBER" $SIGN_ARGS

APP=$(find "$OUT" -maxdepth 2 -name 'Teardown.app' -type d | head -1)
[ -n "$APP" ] || { echo "no Teardown.app in $OUT" >&2; exit 1; }
echo "  • built $APP (build $BUILD_NUMBER)"

# --- local checks: the same things App Store Connect rejects an upload for ------------------------------------------
node scripts/asar-check.mjs "$APP/Contents/Resources/app.asar"
codesign --verify --deep --strict "$APP"
[ -f "$APP/Contents/embedded.provisionprofile" ] || { echo "no embedded.provisionprofile in the app" >&2; exit 1; }
ents() { codesign -d --entitlements - --xml "$1" 2>/dev/null | plutil -convert xml1 -o - - 2>/dev/null; }
has() { ents "$1" | grep -q "<key>$2</key>"; }
has "$APP" com.apple.security.app-sandbox || { echo "the app is not sandboxed" >&2; exit 1; }
# without it Chromium can't register its Mach port rendezvous and the app dies at launch
has "$APP" com.apple.security.application-groups || { echo "the app has no app group (Electron needs $TEAM.$BUNDLE_ID)" >&2; exit 1; }
/usr/libexec/PlistBuddy -c 'Print :ElectronTeamID' "$APP/Contents/Info.plist" | grep -qx "$TEAM" \
  || { echo "Info.plist has no ElectronTeamID $TEAM" >&2; exit 1; }
# every Mach-O executable in the bundle: sandboxed, and inherit-only unless it is started by someone else
bad=0
find "$APP/Contents" -type f -perm +111 | while read -r f; do
  # only programs: libraries (.dylib, .node, framework binaries) are signed but carry no entitlements
  kind=$(file -b "$f")
  case "$kind" in *Mach-O*executable*) ;; *) continue;; esac
  case "$f" in
    "$APP/Contents/MacOS/"*) continue;;
    */Resources/bin/yogurt-mcp|*/Library/LoginItems/*)
      has "$f" com.apple.security.app-sandbox || { echo "not sandboxed: $f" >&2; exit 1; }
      has "$f" com.apple.security.inherit && { echo "inherit on a program the app doesn't start: $f" >&2; exit 1; }
      # the AI apps helper reaches the app's socket through the shared app group
      case "$f" in */Resources/bin/yogurt-mcp) has "$f" com.apple.security.application-groups \
        || { echo "the AI apps helper has no app group: $f" >&2; exit 1; } ;; esac ;;
    *)
      has "$f" com.apple.security.app-sandbox && has "$f" com.apple.security.inherit \
        || { echo "not sandbox+inherit: $f" >&2; exit 1; }
      n=$(ents "$f" | grep -c '<key>' || true)
      [ "$n" = 2 ] || { echo "$f has entitlements beside sandbox+inherit ($n keys)" >&2; exit 1; } ;;
  esac
done || bad=1
[ "$bad" = 0 ] || exit 1
echo "  • every program in the bundle is sandboxed"
# no private API in the store build's own helpers (native.sh with TEARDOWN_MAS=1): App Review rejects it (2.5.1)
for f in yogurt-mac yogurt-audio yogurt-mcp; do
  if strings "$APP/Contents/Resources/bin/$f" | grep -qE 'TCCAccess|PrivateFrameworks/TCC|_AXUIElementGetWindow'; then
    echo "$f calls private API: build the helpers with TEARDOWN_MAS=1 sh scripts/native.sh" >&2; exit 1
  fi
done
echo "  • no private API in the helpers"
# the store build must not carry the updater (Electron's mas build has no Squirrel; electron-updater must be off)
[ ! -d "$APP/Contents/Frameworks/Squirrel.framework" ] || { echo "Squirrel.framework is in a store build" >&2; exit 1; }

if [ "$TYPE" = mas-dev ]; then
  echo "  • mas-dev build ready: open \"$APP\" (runs only on Macs in the development profile)"
  exit 0
fi

PKG=$(find "$OUT" -maxdepth 2 -name '*.pkg' | head -1)
[ -n "$PKG" ] || { echo "no .pkg in $OUT" >&2; exit 1; }
pkgutil --check-signature "$PKG" | grep -q "3rd Party Mac Developer Installer" \
  || { echo "$PKG is not signed with the Mac Installer Distribution certificate" >&2; exit 1; }
echo "  • $PKG"

# --- App Store Connect (only when asked) ----------------------------------------------------------------------------
if [ "${TEARDOWN_MAS_VALIDATE:-0}" != 1 ] && [ "${TEARDOWN_MAS_UPLOAD:-0}" != 1 ]; then
  echo "  • not sent to Apple (TEARDOWN_MAS_VALIDATE=1 to validate, TEARDOWN_MAS_UPLOAD=1 to upload)"
  exit 0
fi
if [ -n "$TEARDOWN_ASC_KEY_ID" ] && [ -n "$TEARDOWN_ASC_ISSUER_ID" ]; then
  set -- --api-key "$TEARDOWN_ASC_KEY_ID" --api-issuer "$TEARDOWN_ASC_ISSUER_ID"
elif [ -n "$TEARDOWN_ASC_APPLE_ID" ]; then
  set -- -u "$TEARDOWN_ASC_APPLE_ID" -p @keychain:teardown-asc
else
  echo "No App Store Connect credential: set TEARDOWN_ASC_KEY_ID + TEARDOWN_ASC_ISSUER_ID, or TEARDOWN_ASC_APPLE_ID (header of this script)." >&2
  exit 1
fi
xcrun altool --validate-app -f "$PKG" -t macos "$@"
if [ "${TEARDOWN_MAS_UPLOAD:-0}" = 1 ]; then
  xcrun altool --upload-app -f "$PKG" -t macos "$@"
  echo "  • uploaded build $BUILD_NUMBER: App Store Connect → Teardown Notes → TestFlight (processing takes 5–30 min)"
fi
