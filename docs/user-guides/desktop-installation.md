# Install the desktop app

The [latest release](https://github.com/Krishna909090/missionglass/releases/latest) has the downloads for Macs with
Apple Silicon (macOS 13 or later) and for 64-bit Windows 10 or 11. For Linux, `pnpm package` in the source
makes the files in `apps/desktop/release`.

| System                 | File                               | Tested                        |
| ---------------------- | ---------------------------------- | ----------------------------- |
| macOS on Apple Silicon | `Missionglass-0.1.0-mac-arm64.dmg` | Yes                           |
| Windows                | `Missionglass-0.1.0-win-x64.exe`   | By script, on a GitHub server |
| Linux                  | `.AppImage` and `.deb`             | App only, by CI               |

On Windows a script installed the app, used it and removed it again on Windows Server 2025. Nobody has tried
it by hand on a PC yet. "App only" means the packaged app passes its automated tests, but nobody has tried
the installer.

## macOS

1. Open the DMG and drag Missionglass to Applications.
2. Open Missionglass. The app is not notarised, so macOS blocks a downloaded copy the first time.
3. Go to **System Settings → Privacy & Security** and choose **Open Anyway**. Do this only if you trust where
   the file came from.

Closing the window keeps Missionglass in the Dock, where it still receives events. Quit it to stop.

## Windows

1. Open the downloaded file. The app is not signed, so Windows may show "Windows protected your PC".
2. Choose **More info**, then **Run anyway**. Do this only if you trust where the file came from.
3. The installer needs no answers and no administrator rights. Missionglass opens when it is done, and has a
   shortcut on the desktop and in the Start menu.

If Smart App Control is on in Windows 11, it can block the app without offering **Run anyway**.

Closing the window ends Missionglass. While it is closed, it receives no events.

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

On a Mac delete the app. On Windows remove it in **Settings → Apps → Installed apps**. Your projects and
messages stay on the computer, so also delete the [data folder](../security/data-privacy.md#where-it-is-stored). To keep the app and
only remove data, use **Settings → Delete all data**.
