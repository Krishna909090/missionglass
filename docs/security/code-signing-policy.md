# Code signing policy

**Status: no release is signed yet.** Windows and macOS warn you the first time you open the app. The project
plans to ask the [SignPath Foundation](https://signpath.org) to sign the Windows files. SignPath has not
accepted the project, and this page will say so if that changes.

If they do, signed Windows releases will carry this notice: "Free code signing provided by
[SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)". Windows
will then show SignPath Foundation as the publisher.

## Rules for signed releases

- Only the Missionglass app and its installer are signed, never the software of others. Libraries inside the
  app keep the signatures they came with.
- Every signed file is built by [GitHub Actions](https://github.com/Krishna909090/missionglass/actions/workflows/release.yml)
  from a version tag in this public repository. A file built on a personal computer is never signed.
- A person approves each release by hand before it is signed.
- Product name and version in the file match the release.
- The [release page](https://github.com/Krishna909090/missionglass/releases) lists a SHA-256 checksum for every
  download.

## Who does what

| Role                                    | Person                                            |
| --------------------------------------- | ------------------------------------------------- |
| Author: changes the source              | [Krishna909090](https://github.com/Krishna909090) |
| Reviewer: checks changes from others    | [Krishna909090](https://github.com/Krishna909090) |
| Approver: allows a release to be signed | [Krishna909090](https://github.com/Krishna909090) |

One person maintains the project, and it takes no code from others. Two-factor authentication is required for
the GitHub account and for the SignPath account.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the
user or the person installing or operating it. It has no telemetry, account, update check or crash upload.
[Data and privacy](data-privacy.md) lists what it saves on your computer.

## What the installer changes

The Windows installer puts the app in your own user folder and adds a shortcut to the Start menu and the
desktop. It needs no administrator rights. [Remove it](../user-guides/desktop-installation.md#remove) in the
Windows settings.

## Report a problem

If a file looks changed, or its checksum differs, do not open it.
[Report it privately](https://github.com/Krishna909090/missionglass/security/advisories/new). Once releases are
signed, you can also write to SignPath at support@signpath.io.
