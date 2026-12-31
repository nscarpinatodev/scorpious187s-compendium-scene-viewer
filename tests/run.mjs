/** Runs every test file at once, each on its own throwaway world: node tests/run.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

const files = fs.readdirSync(import.meta.dirname).filter(name => name.endsWith('.test.mjs'));
run({ files: files.map(name => path.join(import.meta.dirname, name)), concurrency: true, forceExit: true, timeout: 60000 })
  .on('test:fail', () => { process.exitCode = 1; })
  .compose(spec)
  .pipe(process.stdout);
