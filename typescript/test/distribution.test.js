import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('checked-in package matches the source and GitHub entry point', () => {
  const root = JSON.parse(readFileSync('../package.json', 'utf8'));
  const sdk = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(root.name, sdk.name);
  assert.equal(root.version, sdk.version);
  const out = mkdtempSync(join(tmpdir(), 'trunk-sdk-'));
  try {
    execFileSync('tsc', ['-p', 'tsconfig.json', '--outDir', out]);
    for (const kind of ['import', 'types']) {
      const file = sdk.exports['.'][kind];
      assert.equal(root.exports['.'][kind], file.replace('./', './typescript/'));
      assert.deepEqual(readFileSync(file), readFileSync(join(out, file.slice('./dist/'.length))));
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
