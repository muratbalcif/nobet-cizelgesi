import dotenv from 'dotenv';
import { resolve } from 'node:path';

export function loadProjectEnv(directory = process.cwd()) {
  dotenv.config({ path: resolve(directory, '.env'), override: false });
}
