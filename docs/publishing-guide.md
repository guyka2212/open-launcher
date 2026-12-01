# Publishing guide for game creators

Open Launcher installs your game straight from a **GitHub release**. To publish, you make a release with your builds and paste its link into Open Launcher.

In short: **Profile menu → Publish a game**, create a draft, fill in the store page, upload images, add a version from your GitHub release, then click **Publish**.

## 1. Name your files so the OS is obvious

Open Launcher picks the operating system from each file name. Use one file per OS:

| OS | Recognised names |
|---|---|
| Windows | `*.exe`, `*.msi`, `*-windows.zip`, `*-win64.zip` |
| Linux | `*.AppImage`, `*.deb`, `*.rpm`, `*-linux.zip`, `*.tar.gz` |
| macOS | `*.dmg`, `*-macos.zip`, `*-mac.zip`, `*-darwin.tar.gz` |
| Android | `*.apk` |

Examples: `starfall-windows.zip`, `starfall.AppImage`, `starfall-macos.zip`, `starfall.apk`.

You can fix any wrong match in the publish form, so these names are a convenience, not a requirement.

## 2. Make the release

1. On GitHub, open your repository, go to **Releases**, then **Draft a new release**.
2. Create a tag such as `v1.0.0`.
3. Attach your build files.
4. Publish it. Open Launcher can't read draft releases.

Open Launcher records each file's name, size and download link. When GitHub provides a SHA-256 checksum, Open Launcher records that too, and the launcher verifies every download against it.

## 3. Add the version in Open Launcher

Open your game in the **Creator dashboard**, go to **Versions** and paste the link:

Either link works:

- A specific release: `https://github.com/you/your-game/releases/tag/v1.0.0`
- The newest release: `https://github.com/you/your-game/releases/latest`

The repository must be **public**.

## 4. Archives and the file to launch

If you ship a `.zip` or `.tar.gz`, the launcher extracts it and asks you which file starts the game (for example `Starfall.exe` or `bin/starfall`). An `.AppImage` is made executable automatically.

## Keeping a launch secret

Files in a published GitHub release are public, even if your Open Launcher page says "Coming soon". To keep a build secret until launch day, leave the GitHub release as a **draft** and publish it on release day. Open Launcher still withholds download links for unreleased games, but it can't hide files that are already public on GitHub.

## Updates

To ship an update, publish a new GitHub release and add it as a new version, with patch notes, on your game's dashboard. Players' launchers check for updates on startup.

## The store page

Before you can publish, the checklist on the right needs:

- a short description (shown on store cards and in search)
- a cover image (portrait, 600 × 900 recommended)
- a header image (wide, 1920 × 620 recommended)
- at least 3 screenshots (1920 × 1080 recommended)
- a version from GitHub

Images are resized and compressed for you. You can also add a full description (Markdown), tags (up to 20, 5 of them your own), a YouTube trailer, links, languages and system requirements.

**Publish** lists the game in the store. **Publish as unlisted** makes it reachable only by link. **Back to draft** takes it down again.

## Release dates

Set a future release date to show a countdown on your page. Players can wishlist the game, and they get a notification when it comes out. The server won't hand out download links before that moment.

## News and stats

Post announcements from the **News** tab; everyone who follows the game gets a notification. The **Stats** tab shows daily page views, downloads, wishlists, followers and play time.

## Android games

Attach an `.apk` to the release and pick **Android** as its platform. Players on the Open Launcher Android app install it through Android's installer.
