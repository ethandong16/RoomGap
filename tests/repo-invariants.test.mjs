import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkCodeInvariants, checkDocLinks} from '../scripts/lint-repo.mjs';

test('repository satisfies all mechanical code and config invariants', () => {
  assert.deepEqual(checkCodeInvariants(), []);
});

test('doc link checker catches broken links, missing anchors, and private IPs', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'roomgap-doc-lint-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(path.join(root, 'docs'));
  await writeFile(path.join(root, 'docs', 'target.md'), '# Real Heading\n');
  await writeFile(
    path.join(root, 'README.md'),
    [
      '[ok](docs/target.md#real-heading)',
      '[missing](docs/missing.md)',
      '[bad-anchor](docs/target.md#nope)',
      'Visit http://192.168.0.16:4173',
      'Loopback http://127.0.0.1:4173 is fine',
      '',
    ].join('\n')
  );
  const errors = checkDocLinks(root);
  assert.equal(errors.length, 3, errors.join('\n'));
  assert.ok(errors.some(e => e.includes('docs/missing.md')));
  assert.ok(errors.some(e => e.includes('#nope')));
  assert.ok(errors.some(e => e.includes('192.168.0.16')));
});
