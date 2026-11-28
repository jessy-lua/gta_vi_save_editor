// Release version bump: minor +1 with the 1.9 → 2.0 roll the release scheme
// uses (major.minor only — patch stays 0).
//
//   node tools/bump-version.mjs          print what would change, touch nothing
//   node tools/bump-version.mjs --write  update package.json
//
// In GitHub Actions it also emits `version` (semver, e.g. 1.1.0) and `display`
// (e.g. 1.1) outputs for later jobs.
import fs from 'node:fs';

const FILE = new URL('../package.json', import.meta.url);
const pkg = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const [maj, min] = String(pkg.version ?? '').split('.').map(Number);
let major = Number.isFinite(maj) ? maj : 0;
let minor = Number.isFinite(min) ? min : 0;
minor += 1;
if (minor > 9) { major += 1; minor = 0; }
const version = `${major}.${minor}.0`;
const display = `${major}.${minor}`;

if (process.argv.includes('--write')) {
  pkg.version = version;
  fs.writeFileSync(FILE, JSON.stringify(pkg, null, 2) + '\n');
}

console.log(`bump: ${pkg.version} -> ${version} (display v${display})`);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ndisplay=${display}\n`);
}
