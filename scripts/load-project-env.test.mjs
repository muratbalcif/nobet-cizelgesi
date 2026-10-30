import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProjectEnv } from './load-project-env.mjs';

test('loads DATABASE_URL from the project env file without overriding the shell', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nobet-env-'));
  const previous = process.env.DATABASE_URL;
  try {
    await writeFile(join(directory, '.env'), 'DATABASE_URL="postgresql://fixture/db"\n');
    delete process.env.DATABASE_URL;

    loadProjectEnv(directory);

    assert.equal(process.env.DATABASE_URL, 'postgresql://fixture/db');

    process.env.DATABASE_URL = 'postgresql://shell/db';
    loadProjectEnv(directory);
    assert.equal(process.env.DATABASE_URL, 'postgresql://shell/db');
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
