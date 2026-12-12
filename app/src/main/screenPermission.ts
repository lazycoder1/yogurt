import { desktopCapturer, systemPreferences } from 'electron'

/**
 * Screen Recording, the full kind (Privacy_ScreenCapture's upper list), which Teardown's freeze needs for desktopCapturer.
 * Call audio uses the audio-only kind instead; the two are separate switches in the same pane of System Settings.
 */
export const macScreenStatus = (): string => systemPreferences.getMediaAccessStatus('screen')

/**
 * Asks the way the freeze itself captures: one tiny desktopCapturer read. The first time, the Mac shows its own
 * Screen Recording prompt and lists Yogurt in System Settings; after that it shows nothing and returns at once.
 * The prompt belongs to the same call the freeze makes, so the person never meets a second, different one, and no
 * helper rebuild is needed. The 1×1 thumbnail keeps it from rendering the screen.
 */
export async function askMacScreen(): Promise<void> {
  await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 }, fetchWindowIcons: false })
}
