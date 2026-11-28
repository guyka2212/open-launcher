# Publishing guide for game creators

Open Launcher installs your game straight from a **GitHub release**. To publish, you make a release with your builds and paste its link into Open Launcher.

> The publish form arrives in the next Open Launcher update. Set up your release like this now and it will work then.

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

## 3. Paste the link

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
