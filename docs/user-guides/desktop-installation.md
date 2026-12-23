# Install the desktop app

The [latest release](https://github.com/Krishna909090/missionglass/releases/latest) has the download for Macs with Apple
Silicon and macOS 13 or later. For other systems, `pnpm package` in the source makes these files in
`apps/desktop/release`.

| System                 | File                               | Tested          |
| ---------------------- | ---------------------------------- | --------------- |
| macOS on Apple Silicon | `Missionglass-0.1.0-mac-arm64.dmg` | Yes             |
| Windows                | `Missionglass-0.1.0-win-x64.exe`   | App only, by CI |
| Linux                  | `.AppImage` and `.deb`             | App only, by CI |

"App only" means the packaged app passes its automated tests, but nobody has tried the installer.

## macOS

1. Open the DMG and drag Missionglass to Applications.
2. Open Missionglass. The app is not notarised, so macOS blocks a downloaded copy the first time.
3. Go to **System Settings → Privacy & Security** and choose **Open Anyway**. Do this only if you trust where
   the file came from.

Closing the window keeps Missionglass in the Dock, where it still receives events. Quit it to stop.

## Windows

SmartScreen may warn about an unknown publisher. The installer needs no administrator rights.

## First start

- **Explore demo** plays a simulated mission. Its workspace is separate and takes no real events.
- **Create project** makes an empty project.
- **Connect existing agents** makes a project and shows the [setup steps](connect-node-agent.md).

## Problems

| What you see                     | What to do                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| "The local server did not start" | Choose **Try again**. If it stays, the message says why.                                               |
| Agents stopped connecting        | Another program may have taken port 47318. Compare the address in **Connect agents** with your `.env`. |

## Remove

Delete the app, then its [data folder](../security/data-privacy.md#where-it-is-stored). To keep the app and
only remove data, use **Settings → Delete all data**.
