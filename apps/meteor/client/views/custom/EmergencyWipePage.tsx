import { Button, Callout, Field, FieldGroup, FieldLabel, FieldRow, PasswordInput } from '@rocket.chat/fuselage';
import { HeroLayout, HeroLayoutTitle } from '@rocket.chat/layout';
import type { EmergencyWipeResult } from '@rocket.chat/rest-typings';
import { useEndpoint, useSetting } from '@rocket.chat/ui-contexts';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import ContentColumn from '../../components/ContentColumn';
import { getErrorMessage as getRequestErrorMessage } from '../../lib/errorHandling';

const EmergencyWipePage = () => {
	const { t } = useTranslation();
	const enabled = useSetting('Custom_EmergencyWipe_Enabled', false);
	const wipe = useEndpoint('POST', '/v1/emergency-wipe');

	const [password, setPassword] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [result, setResult] = useState<EmergencyWipeResult | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const getErrorMessage = (err: unknown): string => {
		const errorType =
			err && typeof err === 'object' && 'errorType' in err && typeof (err as { errorType?: unknown }).errorType === 'string'
				? (err as { errorType: string }).errorType
				: '';
		const text = getRequestErrorMessage(err, 'Emergency_wipe_wrong_password');

		if (errorType === 'error-too-many-requests' || /too many requests/i.test(text)) {
			return t('Emergency_wipe_locked_out');
		}
		if (errorType === 'error-emergency-wipe-not-configured') {
			return t('Emergency_wipe_not_configured');
		}
		if (errorType === 'error-emergency-wipe-invalid-password' || /invalid emergency wipe password/i.test(text)) {
			return t('Emergency_wipe_wrong_password');
		}
		if (/emergency wipe is disabled/i.test(text)) {
			return t('Emergency_wipe_disabled');
		}

		return text || t('Emergency_wipe_wrong_password');
	};

	const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
		event.preventDefault();
		setError(null);
		setResult(null);
		setIsSubmitting(true);

		try {
			const wipeResult = await wipe({ password });
			setResult(wipeResult);
			setPassword('');
		} catch (err) {
			setError(getErrorMessage(err));
		} finally {
			setIsSubmitting(false);
		}
	};

	return (
		<HeroLayout>
			<HeroLayoutTitle>{t('Emergency_wipe_title')}</HeroLayoutTitle>
			<ContentColumn size='reading'>
				{!enabled ? (
					<Callout type='warning'>{t('Emergency_wipe_disabled')}</Callout>
				) : (
					<form onSubmit={handleSubmit}>
						<FieldGroup>
							<Field>
								<FieldLabel htmlFor='emergency-wipe-password'>{t('Emergency_wipe_screen_help')}</FieldLabel>
								<FieldRow>
									<PasswordInput
										id='emergency-wipe-password'
										data-qa='emergency-wipe-password'
										value={password}
										placeholder={t('Emergency_wipe_password_placeholder')}
										disabled={isSubmitting}
										autoComplete='off'
										onChange={(event) => setPassword(event.currentTarget.value)}
									/>
								</FieldRow>
							</Field>
							<Button type='submit' variant='primary' disabled={isSubmitting || !password} data-qa='emergency-wipe-submit'>
								{t('Emergency_wipe_submit')}
							</Button>
							{error && (
								<Callout type='danger' data-qa='emergency-wipe-error'>
									{error}
								</Callout>
							)}
							{result && (
								<Callout type='success' data-qa='emergency-wipe-success'>
									{t('Emergency_wipe_success', { count: result.clearedMessages })}
								</Callout>
							)}
						</FieldGroup>
					</form>
				)}
			</ContentColumn>
		</HeroLayout>
	);
};

export default EmergencyWipePage;
