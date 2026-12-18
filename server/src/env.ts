// Imported first by index.ts so the variables exist before ai/ reads them.
import { config } from 'dotenv';

config({ path: new URL('../.env', import.meta.url).pathname, quiet: true });
