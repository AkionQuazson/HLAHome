// Compares public/games and public/tools with their catalog.json files.
//
//   node scripts/catalog.js          report folders missing from a catalog,
//                                    and catalog entries with no folder
//   node scripts/catalog.js --add    also add missing folders to the catalog
//
// A game or tool repo can describe itself with an hla.json in its root, using
// the same fields as a catalog entry (name, description, tags, status,
// account, color, thumbnail). --add copies those in; without one, the folder
// name is used and the rest is left for you to fill in.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const add = process.argv.includes('--add');
const FIELDS = ['name', 'description', 'tags', 'status', 'account', 'color', 'thumbnail'];

let problems = 0;
for (const section of ['games', 'tools']) {
  const dir = path.join(root, section);
  const file = path.join(dir, 'catalog.json');
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const known = new Set(catalog.items.map((i) => i.slug));

  const folders = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name);

  for (const slug of folders) {
    if (known.has(slug)) continue;
    const hasIndex = fs.existsSync(path.join(dir, slug, 'index.html'));
    problems += 1;
    console.log(`${section}/${slug}: not in ${section}/catalog.json${hasIndex ? '' : ' (and has no index.html)'}`);
    if (!add) continue;

    let manifest = {};
    const manifestFile = path.join(dir, slug, 'hla.json');
    if (fs.existsSync(manifestFile)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      } catch (err) {
        console.log(`  ! ${section}/${slug}/hla.json is not valid JSON: ${err.message}`);
      }
    }
    const entry = { slug, name: slug, path: `/${section}/${slug}/`, description: '', tags: [], status: 'beta', account: 'none' };
    for (const f of FIELDS) if (manifest[f] !== undefined) entry[f] = manifest[f];
    catalog.items.push(entry);
    console.log(`  + added${fs.existsSync(manifestFile) ? ' from hla.json' : ''}`);
  }

  for (const item of catalog.items) {
    // Apps with their own server (ownServer: true) live outside public/ and
    // are reached through an Apache ProxyPass, so they have no folder here.
    const local = item.path?.startsWith(`/${section}/${item.slug}/`) && !item.ownServer;
    if (local && !folders.includes(item.slug) && item.status !== 'coming-soon') {
      problems += 1;
      console.log(`${section}/${item.slug}: in the catalog but there's no folder for it here`);
    }
  }

  if (add) fs.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
}

if (!problems) console.log('Catalogs match the folders.');
else if (!add) console.log('\nRun with --add to add the missing folders.');
