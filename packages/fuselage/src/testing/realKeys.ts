declare global {
	interface Window {
		__typeKeys?: (text: string) => Promise<void>;
	}
}

/** Whether `typeKeys` works here: only the Storybook test runner has a keyboard to press. */
export const hasRealKeys = () => navigator.userAgent.includes('StorybookTestRunner');

/**
 * Types a text into a field with the keyboard of the browser. React can render between the listeners of a real key press, and never
 * between those of an event a script dispatches, so `userEvent` cannot show a keystroke that such a render loses.
 */
export const typeKeys = async (field: HTMLElement, text: string) => {
	if (!window.__typeKeys) {
		throw new Error('No keyboard to type with: guard the story with hasRealKeys(), and check .storybook/test-runner.ts');
	}

	field.focus();
	await window.__typeKeys(text);
};
