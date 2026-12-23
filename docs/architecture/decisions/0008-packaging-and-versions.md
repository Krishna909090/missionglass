# 8. electron-builder and pinned versions

**Decision.** electron-builder makes the installers. All dependency versions are exact. TypeScript stays at
6.0 because typescript-eslint does not support 7 yet.

**Why.** electron-builder makes DMG, NSIS, AppImage and deb files from one configuration, and can switch off
Electron features that attackers use, such as running the app as plain Node.js. The app is fully bundled, so
no `node_modules` folder ships, and the build collects the licence of every library that does.

**Cost.** electron-builder depends on packages with known advisories. They only run while packaging.
