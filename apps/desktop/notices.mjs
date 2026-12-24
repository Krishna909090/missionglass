import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The bundled libraries' licences require their text to travel with the app. This works from the
 * files that really went into the bundles, and stops the build if a library has no licence.
 * @param {Set<string>} files
 */
export function writeNotices(files) {
  /** @type {Map<string, string>} */
  const notices = new Map();
  for (const file of files) {
    if (!file.includes('/node_modules/') && !file.includes('\\node_modules\\')) continue;
    let folder = dirname(file);
    let info;
    for (;;) {
      const manifest = join(folder, 'package.json');
      if (existsSync(manifest)) {
        info = JSON.parse(readFileSync(manifest, 'utf8'));
        if (info.name && info.version) break;
      }
      if (dirname(folder) === folder) throw new Error(`No package found for ${file}`);
      folder = dirname(folder);
    }
    const id = `${info.name} ${info.version}`;
    if (notices.has(id)) continue;
    if (!info.license) throw new Error(`${id} does not state a licence`);
    const name = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
    const text = name
      ? readFileSync(join(folder, name), 'utf8').trim()
      : '(no licence file shipped)';
    notices.set(id, `${id}\nLicence: ${info.license}\n\n${text}\n`);
  }
  const sorted = [...notices].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text);
  writeFileSync('dist/THIRD_PARTY_LICENSES.txt', sorted.join(`\n${'-'.repeat(80)}\n\n`));
}
