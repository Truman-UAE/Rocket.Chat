import type { TestRunnerConfig } from '@storybook/test-runner';

type Page = Parameters<NonNullable<TestRunnerConfig['preVisit']>>[0];

// The stories of a file share a page, and a page takes a function only once
const pagesWithKeyboard = new WeakSet<Page>();

const config: TestRunnerConfig = {
	async preVisit(page) {
		if (pagesWithKeyboard.has(page)) {
			return;
		}

		await page.exposeFunction('__typeKeys', (text: string) => page.keyboard.type(text));
		pagesWithKeyboard.add(page);
	},
};

export default config;
