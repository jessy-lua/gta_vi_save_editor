// Build-time app version, sourced from package.json — the single version
// source of truth (the release workflow bumps it via tools/bump-version.mjs).
// Display form: "1.0" — the release scheme only uses major.minor.
import { version } from '../package.json' with { type: 'json' };

export const APP_VERSION = version.split('.').slice(0, 2).join('.');
