/**
 * Identity this fork ships under, imported instead of literals so upstream merges conflict only on
 * one-line imports. Every name differs from upstream's so both apps install side by side. Files
 * that cannot import TypeScript repeat these values; FORK.md lists them.
 */

export const FORK_DISPLAY_NAME = "Kinako";

export const FORK_MARK_VIEWBOX = "27 24 80 80";
export const FORK_MARK_STEM_PATH =
  "M32 33Q32 27 38 27H47Q53 27 53 33V55L77 30Q80 27 84 27H95Q101 27 97 33L71 61Q66 66 60 66H53V95Q53 101 47 101H38Q32 101 32 95Z";
export const FORK_MARK_BRANCH_PATH =
  "M63 77Q71 75 77 69L100 94Q106 101 97 101H86Q82 101 79 98L61 81Q59 79 63 77Z";

/** Base data directory under the user's home, the default `T3CODE_HOME`. */
export const FORK_HOME_DIR_NAME = ".kinako";

/** CLI command, release archive prefix, and single-executable name. */
export const FORK_CLI_NAME = "kinako";

/** npm package of the CLI launcher. Its command is still `FORK_CLI_NAME`; `kinako` on npm belongs to someone else. */
export const FORK_NPM_PACKAGE_NAME = "kinako-cli";

/** GitHub `owner/name` for releases, triage, and issues. */
export const FORK_REPOSITORY = "niranjan94/kinako";

/** Checked-in project file the app reads first and is the only one it writes; upstream's `t3.json` is still read when this one is absent. */
export const FORK_PROJECT_FILE_NAME = "kinako.json";

/** Email for commits the app makes itself; matches no real account. */
export const FORK_GIT_EMAIL = "kinako@localhost";

export const FORK_DESKTOP_APP_ID = "io.niranjan.kinako";
export const FORK_DESKTOP_DEV_APP_ID = `${FORK_DESKTOP_APP_ID}.dev`;

/** Production mobile bundle id and Play package; also names the Play Store listing. */
export const FORK_MOBILE_APP_ID = "io.niranjan.kinako";
/** App Store Connect app id, the `idNNN` in the App Store page URL. */
export const FORK_APP_STORE_ID = "6822450068";

/** Experimental Nitro mobile client bundle/application IDs. */
export const FORK_NITRO_APP_ID = `${FORK_DESKTOP_APP_ID}.nitro`;
export const FORK_NITRO_DEV_APP_ID = `${FORK_NITRO_APP_ID}.dev`;

/**
 * Desktop package name, Linux executable, and the desktop entry's StartupWMClass. Distinct from
 * `FORK_CLI_NAME` because a .deb links its executable into /usr/bin.
 */
export const FORK_DESKTOP_NAME = "kinako-desktop";

/** Electron profile directory under the OS app-data directory. */
export const FORK_DESKTOP_PROFILE_DIR = "kinako";
export const FORK_DESKTOP_DEV_PROFILE_DIR = "kinako-dev";

/** Freedesktop application id, also the D-Bus name prefix the GNOME extension trusts. */
export const FORK_LINUX_APP_ID = "io.niranjan.Kinako";

/** systemd unit, launchd label stem, and agent slice name for the background service. */
export const FORK_SERVICE_NAME = "kinako";

/** Docker image name for the security engagement sandbox box; versioned by the box's BoxManager. */
export const FORK_SECURITY_BOX_IMAGE_NAME = "kinako-security-box";

/**
 * Origin of copied thread links. GitHub Pages serves it from the `gh-pages` branch: a page that
 * opens the thread in the apps, and the applinks entry that lets iOS open them directly.
 */
export const FORK_THREAD_LINK_ORIGIN = "https://kinako.niranjan.io";

export const FORK_URL_SCHEME = "kinako";
export const FORK_DEV_URL_SCHEME = "kinako-dev";
export const FORK_PREVIEW_URL_SCHEME = "kinako-preview";
export const FORK_NITRO_URL_SCHEME = `${FORK_URL_SCHEME}-nitro`;
export const FORK_NITRO_DEV_URL_SCHEME = `${FORK_NITRO_URL_SCHEME}-dev`;

/**
 * Managed policy locations administrators deploy to. Sharing upstream's would let a T3 Code policy
 * govern this app, and one with keys this build does not know would stop it from starting.
 */
export const FORK_MANAGED_POLICY_DIR_NAME = "Kinako";
export const FORK_LINUX_MANAGED_POLICY_DIR = "/etc/kinako";
export const FORK_WINDOWS_POLICY_SUBKEY = "SOFTWARE\\Policies\\Kinako";
/** Group Policy template namespace; a central store rejects two templates that share one. */
export const FORK_WINDOWS_POLICY_NAMESPACE = "Niranjan.Policies.Kinako";

export const FORK_DEFAULT_PORT = 3873;
export const FORK_DEFAULT_TAILSCALE_SERVE_PORT = 8443;
