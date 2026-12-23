// Playwright drives the app through the inspector, which release builds switch off.
const forTests = process.env.AGENTRADAR_TEST_BUILD === '1';

/** @type {import('electron-builder').Configuration} */
export default {
  appId: 'dev.agentradar.desktop',
  productName: 'AgentRadar',
  directories: { output: forTests ? 'release/test' : 'release', buildResources: 'build-resources' },
  // Everything is bundled into dist, so no node_modules are shipped.
  files: ['dist/**/*', '!dist/THIRD_PARTY_LICENSES.txt', 'package.json', '!node_modules'],
  extraResources: [
    { from: '../../packages/sdk-node/dist-pack', to: 'sdk', filter: ['*.tgz'] },
    { from: '../../LICENSE', to: 'LICENSE.txt' },
    { from: '../../NOTICE', to: 'NOTICE.txt' },
    { from: 'dist/THIRD_PARTY_LICENSES.txt', to: 'THIRD_PARTY_LICENSES.txt' },
  ],
  electronLanguages: ['en', 'en-US'],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: forTests,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  mac: {
    category: 'public.app-category.developer-tools',
    target: ['dmg', 'zip'],
    // Ad-hoc signature: runs on Apple Silicon, but is not notarised. A Developer ID replaces this.
    identity: '-',
    hardenedRuntime: false,
  },
  win: { target: ['nsis'] },
  nsis: { oneClick: true, perMachine: false },
  linux: {
    executableName: 'agentradar',
    target: ['AppImage', 'deb'],
    category: 'Development',
    maintainer: 'AgentRadar contributors',
  },
};
