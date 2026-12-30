import { Box, Button, ButtonGroup, Field, FieldError, FieldGroup, FieldLabel, FieldRow, PasswordInput, Text } from '@rocket.chat/fuselage';
import type { FormEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

export type AppLockOverlayProps = {
	onUnlock: (password: string) => Promise<boolean>;
};

const AppLockOverlay = ({ onUnlock }: AppLockOverlayProps) => {
	const { t } = useTranslation();
	const [password, setPassword] = useState('');
	const [error, setError] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const previouslyFocusedRef = useRef<HTMLElement | null>(null);
	const inputId = useId();
	const errorId = `${inputId}-error`;

	useEffect(() => {
		previouslyFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		inputRef.current?.focus();
		return () => {
			previouslyFocusedRef.current?.focus();
		};
	}, []);

	const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!password || submitting) {
			return;
		}

		setSubmitting(true);
		let valid = false;
		try {
			valid = await onUnlock(password);
		} catch {
			valid = false;
		} finally {
			setSubmitting(false);
		}

		if (!valid) {
			setError(true);
			setPassword('');
			inputRef.current?.focus();
			return;
		}

		setError(false);
	};

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Tab' || !dialogRef.current) {
				return;
			}
			const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('input, button:not([disabled])'));
			if (!focusable.length) {
				return;
			}
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;
			if (!dialogRef.current.contains(active) || active === dialogRef.current) {
				event.preventDefault();
				(event.shiftKey ? last : first).focus();
				return;
			}
			if (event.shiftKey && active === first) {
				event.preventDefault();
				last.focus();
				return;
			}
			if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener('keydown', onKeyDown);
		return () => document.removeEventListener('keydown', onKeyDown);
	}, []);

	return createPortal(
		<Box
			ref={dialogRef}
			tabIndex={-1}
			position='fixed'
			inset={0}
			zIndex={10000}
			display='flex'
			alignItems='center'
			justifyContent='center'
			backgroundColor='surface-light'
			role='dialog'
			aria-modal='true'
			aria-label={t('App_lock')}
		>
			<Box backgroundColor='surface-tint' borderRadius='large' padding='x24' maxWidth='x300' width='full'>
				<form onSubmit={handleSubmit}>
					<FieldGroup>
						<Text is='h2' fontScale='h2' color='default'>
							{t('App_is_locked')}
						</Text>
						<Field>
							<FieldLabel htmlFor={inputId}>{t('App_lock_password')}</FieldLabel>
							<FieldRow>
								<PasswordInput
									ref={inputRef}
									id={inputId}
									value={password}
									onChange={(event) => setPassword(event.currentTarget.value)}
									aria-invalid={error ? 'true' : 'false'}
									aria-describedby={error ? errorId : undefined}
								/>
							</FieldRow>
							{error && (
								<FieldError id={errorId} role='alert'>
									{t('App_lock_wrong_password')}
								</FieldError>
							)}
						</Field>
						<ButtonGroup>
							<Button type='submit' variant='primary' loading={submitting}>
								{t('App_lock_unlock')}
							</Button>
						</ButtonGroup>
						<Text is='p' fontScale='c1' color='hint'>
							{t('App_lock_forgot_password')}
						</Text>
					</FieldGroup>
				</form>
			</Box>
		</Box>,
		document.body,
	);
};

export default AppLockOverlay;
