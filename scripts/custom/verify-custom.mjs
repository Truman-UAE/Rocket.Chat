#!/usr/bin/env node
// Deterministic guardrails for custom work: REQ doc shape + index, EE boundary, custom tests alongside code.
//
// Usage: node scripts/custom/verify-custom.mjs [--base <ref>] [--allow-ee] [--skip-test-check]
// Exits 1 if any check fails.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REQ_DIR = 'docs/custom/requirements';
const REQUIRED_HEADINGS = ['Intent', 'Done', 'Boundary', 'Verification'];
const EE_PATH_RE = /^(?:ee|apps\/meteor\/ee)\//;
const E2E_CUSTOM_RE = /^apps\/meteor\/tests\/e2e\/custom\/.+\.spec\.ts$/;
const SERVER_OR_MODEL_RE = /^(?:apps\/meteor\/server\/|packages\/models\/src\/models\/)/;
const TEST_FILE_RE = /\.(?:test|spec)\.ts$/;

export const checkReqDocs = (root) => {
	const errors = [];
	const dir = join(root, REQ_DIR);
	if (!existsSync(dir)) return { ok: false, errors: [`missing ${REQ_DIR}`] };

	const files = readdirSync(dir)
		.filter((f) => /^REQ-.*\.md$/.test(f))
		.sort();
	if (files.length === 0) errors.push(`no REQ-*.md files in ${REQ_DIR}`);

	for (const file of files) {
		const lines = readFileSync(join(dir, file), 'utf8').split('\n');
		for (const heading of REQUIRED_HEADINGS) {
			const re = new RegExp(`^##\\s+${heading}\\b`);
			if (!lines.some((line) => re.test(line))) errors.push(`${file}: missing heading "## ${heading}"`);
		}
		if (!lines.some((line) => /^- Door:\s*\S/.test(line))) errors.push(`${file}: missing "- Door:" line`);
	}

	const readmePath = join(dir, 'README.md');
	if (!existsSync(readmePath)) {
		errors.push(`missing ${REQ_DIR}/README.md`);
	} else {
		const links = [...readFileSync(readmePath, 'utf8').matchAll(/\]\((?:\.\/)?(REQ-[^)\s]+\.md)\)/g)].map((m) => m[1]);
		const indexed = new Set(links);
		const actual = new Set(files);
		for (const file of actual) {
			if (!indexed.has(file)) errors.push(`README.md: missing index entry for ${file}`);
		}
		for (const file of indexed) {
			if (!actual.has(file)) errors.push(`README.md: index entry for missing ${file}`);
		}
	}

	return { ok: errors.length === 0, errors };
};

export const checkBoundary = (changedFiles, { allowEe = false } = {}) => {
	if (allowEe) return { ok: true, errors: [] };
	const offenders = changedFiles.filter((file) => EE_PATH_RE.test(file));
	return { ok: offenders.length === 0, errors: offenders.map((file) => `touches EE path: ${file}`) };
};

export const checkCustomTests = (root, { changedFiles, addedFiles }) => {
	const errors = [];

	for (const file of addedFiles.filter((f) => E2E_CUSTOM_RE.test(f))) {
		const content = existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
		if (!/\btest(?:\.describe(?:\.serial)?)?\s*\(/.test(content)) {
			errors.push(`${file}: no test( or test.describe( block`);
		}
	}

	const touchedServer = changedFiles.filter((f) => SERVER_OR_MODEL_RE.test(f) && !TEST_FILE_RE.test(f));
	const touchedTest = changedFiles.some((f) => TEST_FILE_RE.test(f));
	if (touchedServer.length > 0 && !touchedTest) {
		errors.push(`server/model changes without a *.test.ts / *.spec.ts change: ${touchedServer.join(', ')}`);
	}

	return { ok: errors.length === 0, errors };
};

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });

export const getChangedFiles = (root, base) => {
	const diff = (rev, ...extra) =>
		git(root, ['-c', 'core.quotepath=false', 'diff', '--no-renames', '--name-only', '-z', ...extra, rev]);
	const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
	const split = (out) => out.split('\0').filter(Boolean);
	return {
		changedFiles: [
			...new Set([
				...split(diff(`${base}...HEAD`)),
				...split(diff('HEAD')),
				...split(untracked),
			]),
		],
		addedFiles: [
			...new Set([
				...split(diff(`${base}...HEAD`, '--diff-filter=A')),
				...split(diff('HEAD', '--diff-filter=A')),
				...split(untracked),
			]),
		],
	};
};

export const hasAllowEeMarker = (root, base, prBody = '') => {
	const messages = git(root, ['log', '--format=%B', `${base}..HEAD`]);
	return /\[allow-ee\]/i.test(`${messages}\n${prBody}`);
};

const parseArgs = (argv) => {
	const options = { base: 'origin/main', allowEe: false, skipTestCheck: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--allow-ee') options.allowEe = true;
		else if (arg === '--skip-test-check') options.skipTestCheck = true;
		else if (arg === '--base' || arg.startsWith('--base=')) {
			options.base = arg === '--base' ? argv[++i] : arg.slice('--base='.length);
			if (!options.base || options.base.startsWith('-')) throw new Error('--base requires a non-empty ref');
		} else throw new Error(`unknown argument: ${arg}`);
	}
	return options;
};

const report = (name, result) => {
	console.log(`${result.ok ? 'PASS' : 'FAIL'} ${name}${result.errors.length ? `: ${result.errors.join('; ')}` : ''}`);
	return result.ok;
};

const main = (argv) => {
	const root = process.cwd();
	let options;
	try {
		options = parseArgs(argv);
	} catch (error) {
		report('args', { ok: false, errors: [error.message] });
		process.exitCode = 1;
		return;
	}

	const results = [];
	results.push(report('req-docs', checkReqDocs(root)));

	let changedFiles = [];
	let addedFiles = [];
	let diffOk = true;
	try {
		({ changedFiles, addedFiles } = getChangedFiles(root, options.base));
	} catch (error) {
		diffOk = false;
		results.push(report('diff', { ok: false, errors: [`git diff ${options.base}...HEAD failed: ${error.message.split('\n')[0]}`] }));
	}

	if (diffOk) {
		const allowEe = options.allowEe || hasAllowEeMarker(root, options.base, process.env.PR_BODY ?? '');
		results.push(report(`boundary${allowEe ? ' (EE allowed)' : ''}`, checkBoundary(changedFiles, { allowEe })));

		if (options.skipTestCheck) {
			console.log('SKIP custom-tests (--skip-test-check)');
		} else {
			results.push(report('custom-tests', checkCustomTests(root, { changedFiles, addedFiles })));
		}
	}

	if (results.every(Boolean)) {
		console.log(`custom guardrails: OK (${changedFiles.length} changed files vs ${options.base})`);
	} else {
		console.log(`custom guardrails: FAILED (${changedFiles.length} changed files vs ${options.base})`);
		process.exitCode = 1;
	}
};

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2));
}
