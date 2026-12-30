import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { lintableFiles, parseArgs, selectE2eSpecs } from './ci-local.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'ci-local.mjs');

const roots = [];
const fixture = (files) => {
	const root = mkdtempSync(join(tmpdir(), 'ci-local-'));
	roots.push(root);
	for (const path of files) {
		mkdirSync(join(root, path, '..'), { recursive: true });
		writeFileSync(join(root, path), '');
	}
	return root;
};

after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('parseArgs defaults to fast checks on origin/main', () => {
	assert.deepEqual(parseArgs([]), { help: false, base: 'origin/main', withBuild: false, withE2e: false, allE2e: false });
});

test('parseArgs parses flags and --base forms', () => {
	assert.deepEqual(parseArgs(['--with-build', '--with-e2e', '--base', 'main']), {
		help: false,
		base: 'main',
		withBuild: true,
		withE2e: true,
		allE2e: false,
	});
	assert.equal(parseArgs(['--base=HEAD~1']).base, 'HEAD~1');
	assert.equal(parseArgs(['--help']).help, true);
	assert.equal(parseArgs(['-h']).help, true);
	assert.deepEqual(parseArgs(['--all-e2e']).withE2e, true);
	assert.equal(parseArgs(['--all-e2e']).allE2e, true);
});

test('parseArgs rejects unknown arguments and empty or flag-like --base', () => {
	assert.throws(() => parseArgs(['--nope']), /unknown argument: --nope/);
	for (const args of [['--base='], ['--base'], ['--base', '--with-build']]) {
		assert.throws(() => parseArgs(args), /--base requires a non-empty ref/);
	}
});

test('lintableFiles keeps js/mjs/ts/tsx only', () => {
	assert.deepEqual(
		lintableFiles(['a.js', 'b.mjs', 'c.ts', 'd.tsx', 'e.json', 'f.md', 'g.yml', 'h.spec.ts', 'i.css']),
		['a.js', 'b.mjs', 'c.ts', 'd.tsx', 'h.spec.ts'],
	);
});

test('selectE2eSpecs picks changed custom specs or all specs with --all-e2e', () => {
	const root = fixture([
		'apps/meteor/tests/e2e/custom/req-002.spec.ts',
		'apps/meteor/tests/e2e/custom/req-001.spec.ts',
		'apps/meteor/tests/e2e/custom/helper.ts',
	]);
	const changed = [
		'apps/meteor/tests/e2e/custom/req-002.spec.ts',
		'apps/meteor/tests/e2e/retention-policy.spec.ts',
		'apps/meteor/server/x.ts',
	];
	assert.deepEqual(selectE2eSpecs(root, changed, false), ['apps/meteor/tests/e2e/custom/req-002.spec.ts']);
	assert.deepEqual(selectE2eSpecs(root, changed, true), [
		'apps/meteor/tests/e2e/custom/req-001.spec.ts',
		'apps/meteor/tests/e2e/custom/req-002.spec.ts',
	]);
});

test('cli: --help exits 0 and prints usage', () => {
	const result = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0);
	assert.match(result.stdout, /Usage: yarn ci:local/);
	assert.match(result.stdout, /--with-build/);
	assert.match(result.stdout, /--with-e2e/);
	assert.match(result.stdout, /--base <ref>/);
});

test('cli: bad arguments exit non-zero', () => {
	const result = spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8' });
	assert.equal(result.status, 2);
	assert.match(result.stderr, /unknown argument: --bogus/);
});
