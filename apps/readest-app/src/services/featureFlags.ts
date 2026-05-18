/**
 * Feature flags for runtime-controlled product surface.
 *
 * Single source of truth — all consumers MUST `import` the flag from this
 * module. Do not re-declare the constant elsewhere; that would split the
 * control point and create persistence-key-style drift bugs where one
 * surface stays hidden after a future flip while another doesn't.
 *
 * Background:
 *   The SunReader (formerly Readest) deployment ships as a browser-only
 *   build for the enterprise document library. Native installers
 *   (macOS/Windows/iOS/Android) and the Tauri auto-updater pipeline are
 *   preserved in the codebase but their user-facing entry points are
 *   gated by this flag. Flip it to `true` to restore the download
 *   surfaces in a single edit.
 */

/**
 * When `false`, the following user-visible entry points are hidden:
 *   - Settings menu "Download SunReader"
 *   - Reader-sidebar BookMenu "Download SunReader"
 *   - About window download/check-update affordances
 *   - UpdaterWindow auto-check (no proactive update prompt)
 *   - Library/Reader page on-mount `checkForAppUpdates` /
 *     `checkAppReleaseNotes` side effects (would open UpdaterWindow)
 *   - Settings "Check Updates on Start" toggle row
 *   - Annotation deep-link landing page download CTA
 *
 * The native client code and CI build pipelines remain intact — only the
 * web-app discovery surfaces are gated.
 */
export const ENABLE_NATIVE_DOWNLOADS = false;
