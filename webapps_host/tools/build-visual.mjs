import { build } from 'vite';
import { visualConfig } from '../vite.config.mjs';
import { SAFE_ID } from '../server/releases.mjs';
const [id, projectRoot] = process.argv.slice(2);
if (!SAFE_ID.test(id)) throw new Error('Ungültige Visual-ID');
await build({ ...visualConfig(id, projectRoot), configFile: false });