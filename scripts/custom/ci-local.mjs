#!/usr/bin/env node
// Runs the local CI checks in sequence and reports PASS/FAIL/SKIP for each.
//
// Usage: node scripts/custom/ci-local.mjs [--base <ref>] [--with-build] [--with-e2e] [--all-e2e]
// Exits 1 if any check fails.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getChangedFiles } from './verify-custom.mjs';

const APP_INFO_URL = 'http://localhost:3000/api/info';
const DEFAULT_MONGO_URL = 'mongodb://127.0.0.1:3101/meteor?retryWrites=true';
const E2E_CUSTOM_RE = /^apps\/meteor\/tests\/e2e\/custom\/.+\.spec\.ts$/;
const LINTABLE_RE = /\.(?:js|mjs|ts|tsx)$/;

export const USAGE = `Usage: yarn ci:local [options]
       node scripts/custom/ci-local.mjs [options]

Runs local CI checks sequentially and prints PASS/FAIL/SKIP for each.
Exits non-zero if any check fails.

Default (fast, seconds):
  1. verify-custom   node scripts/custom/verify-custom.mjs --base <base>
  2. script tests    node --test scripts/custom/verify-custom.test.mjs
  3. format          yarn format:check
  4. docs links      node scripts/check-docs-links.mjs docs
  5. oxlint          oxlint on changed .js/.mjs/.ts/.tsx files (skips if none)

Options:
  --base <ref>   Base ref for changed-file checks (default: origin/main)
  --with-build   Also run yarn build at the repo root (slow, minutes)
  --with-e2e     Also run changed custom e2e specs when the local app is up
                 (http://localhost:3000/api/info returns 200); otherwise SKIP
  --all-e2e      With e2e, run all apps/meteor/tests/e2e/custom/*.spec.ts
                 (implies --with-e2e)
  -h, --help     Show this help and exit

Environment:
  MONGO_URL      Used for --with-e2e (default: ${DEFAULT_MONGO_URL})

E2E app not running? See docs/custom/verify.md:
  cd apps/meteor && TEST_MODE=true yarn dev   (wait for /api/info 200)
`;

export const parseArgs = (argv) => {
	const options = { help: false, base: 'origin/main', withBuild: false, withE2e: false, allE2e: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') options.help = true;
		else if (arg === '--with-build') options.withBuild = true;
		else if (arg === '--with-e2e') options.withE2e = true;
		else if (arg === '--all-e2e') {
			options.allE2e = true;
			options.withE2e = true;
		} else if (arg === '--base' || arg.startsWith('--base=')) {
			options.base = arg === '--base' ? argv[++i] : arg.slice('--base='.length);
			if (!options.base || options.base.startsWith('-')) throw new Error('--base requires a non-empty ref');
		} else throw new Error(`unknown argument: ${arg}`);
	}
	return options;
};

export const lintableFiles = (files) => files.filter((file) => LINTABLE_RE.test(file));

export const selectE2eSpecs = (root, changedFiles, allE2e) => {
	if (allE2e) {
		const dir = join(root, 'apps/meteor/tests/e2e/custom');
		if (!existsSync(dir)) return [];
		return readdirSync(dir)
			.filter((file) => file.endsWith('.spec.ts'))
			.sort()
			.map((file) => `apps/meteor/tests/e2e/custom/${file}`);
	}
	return [...new Set(changedFiles.filter((file) => E2E_CUSTOM_RE.test(file)))].sort();
};

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

const run = (command, args, options = {}) => {
	const started = Date.now();
	const result = spawnSync(command, args, {
		cwd: options.cwd,
		env: { ...process.env, ...options.env },
		encoding: 'utf8',
		stdio: options.capture ? 'pipe' : 'inherit',
	});
	return {
		status: result.status,
		error: result.error,
		output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
		ms: Date.now() - started,
	};
};

const printFailure = (name, result) => {
	if (result.error) console.error(result.error.message);
	if (result.output?.trim()) console.error(result.output.trim());
	console.log(`FAIL ${name} (${seconds(result.ms)}, exit ${result.status ?? 'signal'})`);
};

const runStage = (name, command, args, options = {}) => {
	console.log(`\n> ${name}`);
	const result = run(command, args, options);
	if (result.status === 0) {
		console.log(`PASS ${name} (${seconds(result.ms)})`);
		return true;
	}
	printFailure(name, result);
	return false;
};

const skipStage = (name, reason) => {
	console.log(`\n> ${name}`);
	console.log(`SKIP ${name}: ${reason}`);
};

const changedFilesOrFail = (root, base) => {
	try {
		return getChangedFiles(root, base).changedFiles;
	} catch (error) {
		console.log(`\n> diff`);
		console.log(`FAIL changed-files: ${error.message.split('\n')[0]}`);
		return null;
	}
};

const lintStage = (root, options) => {
	const name = 'oxlint (changed files)';
	if (!existsSync(join(root, 'node_modules/.bin/oxlint'))) {
		skipStage(name, 'node_modules/.bin/oxlint not found (run yarn install)');
		return true;
	}
	const changed = changedFilesOrFail(root, options.base);
	if (changed === null) return false;
	const files = lintableFiles(changed).filter((file) => existsSync(join(root, file)));
	if (files.length === 0) {
		skipStage(name, 'no changed .js/.mjs/.ts/.tsx files');
		return true;
	}

	console.log(`\n> ${name}: ${files.join(', ')}`);
	const oxlint = join(root, 'node_modules/.bin/oxlint');
	let result = run(oxlint, files, { cwd: root, capture: true });
	// The root config ignores scripts/**, so retry with the shared rules when only ignored files were given.
	if (result.status !== 0 && /No files found to lint/.test(result.output)) {
		result = run(oxlint, ['--config', 'packages/lint-config/oxlint.json', ...files], { cwd: root, capture: true });
	}
	if (result.status === 0) {
		console.log(`PASS ${name} (${seconds(result.ms)})`);
		return true;
	}
	printFailure(name, result);
	return false;
};

const isAppRunning = async () => {
	try {
		const response = await fetch(APP_INFO_URL, { signal: AbortSignal.timeout(3000) });
		return response.status === 200;
	} catch {
		return false;
	}
};

const e2eStage = async (root, options) => {
	const name = 'e2e (custom specs)';
	if (!options.withE2e) {
		skipStage(name, 'not requested (pass --with-e2e)');
		return true;
	}
	let changed = [];
	if (!options.allE2e) {
		changed = changedFilesOrFail(root, options.base);
		if (changed === null) return false;
	}
	const specs = selectE2eSpecs(root, changed, options.allE2e);
	if (specs.length === 0) {
		skipStage(name, options.allE2e ? 'no custom e2e specs found' : 'no changed custom e2e specs (pass --all-e2e for all)');
		return true;
	}
	if (!(await isAppRunning())) {
		skipStage(
			name,
			`app not running at ${APP_INFO_URL} (start: cd apps/meteor && TEST_MODE=true yarn dev; see docs/custom/verify.md)`,
		);
		return true;
	}
	const meteorDir = join(root, 'apps/meteor');
	const specArgs = specs.map((spec) => `./${relative(meteorDir, join(root, spec))}`);
	const mongoUrl = process.env.MONGO_URL || DEFAULT_MONGO_URL;
	return runStage('e2e (custom specs)', 'yarn', ['test:e2e', ...specArgs], {
		cwd: meteorDir,
		env: { MONGO_URL: mongoUrl },
	});
};

const main = async (argv) => {
	let options;
	try {
		options = parseArgs(argv);
	} catch (error) {
		console.error(`ci:local: ${error.message}`);
		console.error('Run with --help for usage.');
		process.exitCode = 2;
		return;
	}
	if (options.help) {
		console.log(USAGE);
		return;
	}

	const root = process.cwd();
	const results = [];

	results.push(
		runStage('verify-custom', process.execPath, ['scripts/custom/verify-custom.mjs', '--base', options.base], { cwd: root }),
	);
	results.push(
		runStage('script tests', process.execPath, ['--test', 'scripts/custom/verify-custom.test.mjs'], { cwd: root }),
	);
	results.push(runStage('format', 'yarn', ['format:check'], { cwd: root }));
	results.push(runStage('docs links', process.execPath, ['scripts/check-docs-links.mjs', 'docs'], { cwd: root }));
	results.push(lintStage(root, options));

	if (options.withBuild) {
		results.push(runStage('build (--with-build)', 'yarn', ['build'], { cwd: root }));
	} else {
		skipStage('build', 'not requested (pass --with-build; slow, minutes)');
	}
	results.push(await e2eStage(root, options));

	if (results.every(Boolean)) {
		console.log(`\nci:local: OK (${results.length} checks)`);
	} else {
		console.log(`\nci:local: FAILED (${results.filter(Boolean).length}/${results.length} passed)`);
		process.exitCode = 1;
	}
};

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main(process.argv.slice(2));
}
