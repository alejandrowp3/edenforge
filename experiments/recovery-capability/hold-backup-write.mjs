// Test-only loader registration; the v2 CLI source stays unchanged.
import {register} from 'node:module';
register('./hold-write-loader.mjs',import.meta.url);
