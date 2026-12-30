import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkBoundary, checkCustomTests, checkReqDocs } from './verify-custom.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'verify-custom.mjs');
const REQ_DIR = 'docs/custom/requirements';

const write = (root, path, content) => {
	mkdirSync(join(root, path, '..'), { recursive: true });
	writeFileSync(join(root, path), content);
};

const roots = [];
const fixture = (files) => {
	const root = mkdtempSync(join(tmpdir(), 'verify-custom-'));
	roots.push(root);
	for (const [path, content] of Object.entries(files)) write(root, path, content);
	return root;
};

after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const reqDoc = (id) =>
	[
		`# ${id}: title`,
		'',
		'- Door: two-way',
		'',
		'## Intent',
		'text',
		'',
		'## Done (machine-checkable)',
		'- [ ] check',
		'',
		'## Boundary',
		'text',
		'',
		'## Verification / evidence',
		'- e2e',
		'',
	].join('\n');

const reqFixture = (extras = {}) =>
	fixture({
		[`${REQ_DIR}/README.md`]: '# Custom requirements\n\n| [REQ-001](REQ-001.md) |\n',
		[`${REQ_DIR}/REQ-001.md`]: reqDoc('REQ-001'),
		...extras,
	});

test('req-docs passes when headings, Door and index are present', () => {
	const root = reqFixture();
	assert.deepEqual(checkReqDocs(root), { ok: true, errors: [] });
});

test('req-docs flags missing headings and missing Door line', () => {
	const root = reqFixture({
		[`${REQ_DIR}/REQ-001.md`]: '# REQ-001\n\n## Intent\n\n## Done\n\n## Verification / evidence\n',
	});
	const { ok, errors } = checkReqDocs(root);
	assert.equal(ok, false);
	assert.ok(errors.some((e) => e.includes('REQ-001.md: missing heading "## Boundary"')));
	assert.ok(errors.some((e) => e.includes('REQ-001.md: missing "- Door:" line')));
});

test('req-docs flags README index entries missing or stale', () => {
	const root = reqFixture({
		[`${REQ_DIR}/REQ-002.md`]: reqDoc('REQ-002'),
		[`${REQ_DIR}/README.md`]: '# Custom requirements\n\n[REQ-001](REQ-001.md)\n[REQ-999](./REQ-999.md)\n',
	});
	const { ok, errors } = checkReqDocs(root);
	assert.equal(ok, false);
	assert.ok(errors.some((e) => e.includes('missing index entry for REQ-002.md')));
	assert.ok(errors.some((e) => e.includes('index entry for missing REQ-999.md')));
});

test('boundary flags EE paths unless allowed', () => {
	const changed = ['apps/meteor/ee/client/a.tsx', 'ee/packages/x.ts', 'apps/meteor/server/b.ts'];
	assert.equal(checkBoundary(changed).ok, false);
	assert.deepEqual(checkBoundary(changed).errors, [
		'touches EE path: apps/meteor/ee/client/a.tsx',
		'touches EE path: ee/packages/x.ts',
	]);
	assert.equal(checkBoundary(changed, { allowEe: true }).ok, true);
	assert.equal(checkBoundary(['apps/meteor/server/b.ts', 'packages/core-typings/src/IRoom.ts']).ok, true);
});

test('custom-tests rejects an added empty custom e2e spec', () => {
	const root = fixture({ 'apps/meteor/tests/e2e/custom/req-001-x.spec.ts': "import { expect } from '../utils/test';\n" });
	const { ok, errors } = checkCustomTests(root, {
		changedFiles: ['apps/meteor/tests/e2e/custom/req-001-x.spec.ts'],
		addedFiles: ['apps/meteor/tests/e2e/custom/req-001-x.spec.ts'],
	});
	assert.equal(ok, false);
	assert.ok(errors[0].includes('no test( or test.describe( block'));
});

test('custom-tests accepts custom e2e specs with test or test.describe', () => {
	const withTest = fixture({ 'apps/meteor/tests/e2e/custom/a.spec.ts': "test('does x', () => {});\n" });
	assert.equal(
		checkCustomTests(withTest, {
			changedFiles: ['apps/meteor/tests/e2e/custom/a.spec.ts'],
			addedFiles: ['apps/meteor/tests/e2e/custom/a.spec.ts'],
		}).ok,
		true,
	);
	const withDescribe = fixture({ 'apps/meteor/tests/e2e/custom/b.spec.ts': "test.describe.serial('b', () => {});\n" });
	assert.equal(
		checkCustomTests(withDescribe, {
			changedFiles: ['apps/meteor/tests/e2e/custom/b.spec.ts'],
			addedFiles: ['apps/meteor/tests/e2e/custom/b.spec.ts'],
		}).ok,
		true,
	);
	for (const source of [
		"test.skip('x', () => {});\n",
		"test.only('x', () => {});\n",
		"test.describe.skip('x', () => {});\n",
	]) {
		const root = fixture({ 'apps/meteor/tests/e2e/custom/c.spec.ts': source });
		assert.equal(
			checkCustomTests(root, {
				changedFiles: ['apps/meteor/tests/e2e/custom/c.spec.ts'],
				addedFiles: ['apps/meteor/tests/e2e/custom/c.spec.ts'],
			}).ok,
			true,
		);
	}
});

test('custom-tests requires a test change when server or model code changes', () => {
	const root = fixture({});
	const serverOnly = { changedFiles: ['apps/meteor/server/lib/x.ts'], addedFiles: [] };
	assert.equal(checkCustomTests(root, serverOnly).ok, false);
	const modelOnly = { changedFiles: ['packages/models/src/models/Rooms.ts'], addedFiles: [] };
	assert.equal(checkCustomTests(root, modelOnly).ok, false);
	assert.equal(
		checkCustomTests(root, {
			changedFiles: ['apps/meteor/server/lib/x.ts', 'apps/meteor/server/lib/x.test.ts'],
			addedFiles: ['apps/meteor/server/lib/x.test.ts'],
		}).ok,
		true,
	);
	assert.equal(
		checkCustomTests(root, {
			changedFiles: ['packages/models/src/models/Rooms.ts', 'packages/models/src/models/Rooms.spec.ts'],
			addedFiles: [],
		}).ok,
		true,
	);
	assert.equal(checkCustomTests(root, { changedFiles: ['packages/models/src/models/Rooms.spec.ts'], addedFiles: [] }).ok, true);
	assert.equal(
		checkCustomTests(root, {
			changedFiles: ['packages/models/src/models/Rooms.ts', 'apps/meteor/tests/e2e/custom/x.spec.ts'],
			addedFiles: [],
		}).ok,
		true,
	);
});

const gitFixture = () => {
	const root = fixture({});
	const env = {
		...process.env,
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_AUTHOR_NAME: 'Test',
		GIT_AUTHOR_EMAIL: 'test@example.com',
		GIT_COMMITTER_NAME: 'Test',
		GIT_COMMITTER_EMAIL: 'test@example.com',
	};
	const git = (...args) => execFileSync('git', ['-C', root, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env });
	git('init', '-b', 'main');
	write(root, `${REQ_DIR}/README.md`, '# Custom requirements\n\n- [REQ-001](REQ-001.md)\n');
	write(root, `${REQ_DIR}/REQ-001.md`, reqDoc('REQ-001'));
	git('add', '.');
	git('commit', '-m', 'base');
	git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	git('checkout', '-b', 'feat');
	return {
		root,
		git,
		commit: (message) => {
			git('add', '-A');
			git('commit', '-m', message);
		},
		run: (args = [], extraEnv = {}) =>
			spawnSync(process.execPath, [SCRIPT, ...args], {
				cwd: root,
				encoding: 'utf8',
				env: { ...process.env, PR_BODY: '', ...extraEnv },
			}),
	};
};

test('cli: default base origin/main catches EE changes', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/server/x.ts', 'export {};\n');
	repo.commit('touch ee');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/server\/x\.ts/);
});

test('cli: [allow-ee] in commit message or PR_BODY allows EE changes', () => {
	const withMarker = gitFixture();
	write(withMarker.root, 'apps/meteor/ee/x.ts', 'export {};\n');
	withMarker.commit('touch ee [allow-ee]');
	const first = withMarker.run();
	assert.equal(first.status, 0);
	assert.match(first.stdout, /PASS boundary \(EE allowed\)/);

	const withBody = gitFixture();
	write(withBody.root, 'ee/x.ts', 'export {};\n');
	withBody.commit('touch ee');
	assert.equal(withBody.run([], { PR_BODY: 'please allow [allow-ee]' }).status, 0);
	assert.equal(withBody.run().status, 1);
});

test('cli: --allow-ee bypasses boundary and --skip-test-check skips test heuristic', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/x.ts', 'export {};\n');
	write(repo.root, 'apps/meteor/server/lib/x.ts', 'export {};\n');
	repo.commit('ee + server');
	const failing = repo.run(['--allow-ee']);
	assert.equal(failing.status, 1);
	assert.match(failing.stdout, /PASS boundary \(EE allowed\)/);
	assert.match(failing.stdout, /FAIL custom-tests:/);

	const skipped = repo.run(['--allow-ee', '--skip-test-check']);
	assert.equal(skipped.status, 0);
	assert.match(skipped.stdout, /SKIP custom-tests/);
});

test('cli: empty or missing --base fails instead of passing vacuously', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/x.ts', 'export {};\n');
	repo.commit('ee');
	for (const args of [['--base='], ['--base'], ['--base', '--allow-ee']]) {
		const result = repo.run(args);
		assert.equal(result.status, 1);
		assert.match(result.stdout, /FAIL args: --base requires a non-empty ref/);
	}
});

test('cli: [allow-ee] on the base branch does not leak into feature commits', () => {
	const repo = gitFixture();
	repo.git('checkout', 'main');
	write(repo.root, 'docs/note.md', 'x\n');
	repo.commit('other PR [allow-ee]');
	repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	repo.git('checkout', 'feat');
	write(repo.root, 'ee/x.ts', 'export {};\n');
	repo.commit('touch ee');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/x\.ts/);
});

test('cli: renaming a file out of ee/ still counts as touching EE', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/x.ts', 'export {};\n');
	repo.commit('add ee');
	repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	mkdirSync(join(repo.root, 'packages'), { recursive: true });
	repo.git('mv', 'ee/x.ts', 'packages/x.ts');
	repo.commit('move ee out');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/x\.ts/);
});

test('cli: renaming a custom e2e spec into place checks it as added', () => {
	const repo = gitFixture();
	write(repo.root, 'apps/meteor/tests/e2e/old.spec.ts', '');
	repo.commit('old spec');
	repo.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	mkdirSync(join(repo.root, 'apps/meteor/tests/e2e/custom'), { recursive: true });
	repo.git('mv', 'apps/meteor/tests/e2e/old.spec.ts', 'apps/meteor/tests/e2e/custom/req-001.spec.ts');
	repo.commit('move spec');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL custom-tests:.*req-001\.spec\.ts: no test/);
});

test('cli: non-ASCII EE paths are still caught (quotepath off)', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/x-é.ts', 'export {};\n');
	repo.commit('touch ee');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/x-é\.ts/);
});

test('cli: script invoked through a symlink still runs', () => {
	const repo = gitFixture();
	const link = join(repo.root, 'verify-link.mjs');
	symlinkSync(SCRIPT, link);
	write(repo.root, 'ee/x.ts', 'export {};\n');
	repo.commit('touch ee');
	const result = spawnSync(process.execPath, [link], { cwd: repo.root, encoding: 'utf8', env: { ...process.env, PR_BODY: '' } });
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/x\.ts/);
});

test('cli: untracked EE changes are checked before committing', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/x.ts', 'export {};\n');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.match(result.stdout, /FAIL boundary: touches EE path: ee\/x\.ts/);
});

test('cli: paths containing quotes or newlines are not skipped', () => {
	const repo = gitFixture();
	write(repo.root, 'ee/q"z.ts', 'export {};\n');
	repo.commit('quoted path');
	const result = repo.run();
	assert.equal(result.status, 1);
	assert.ok(result.stdout.includes('touches EE path: ee/q"z.ts'));
});

test('cli: added custom e2e spec must contain a test', () => {
	const repo = gitFixture();
	write(repo.root, 'apps/meteor/tests/e2e/custom/req-009.spec.ts', '');
	repo.commit('empty spec');
	const empty = repo.run();
	assert.equal(empty.status, 1);
	assert.match(empty.stdout, /FAIL custom-tests:.*no test/);

	write(repo.root, 'apps/meteor/tests/e2e/custom/req-009.spec.ts', "test.describe('x', () => { test('y', () => {}); });\n");
	repo.commit('fill spec');
	assert.equal(repo.run().status, 0);
});
