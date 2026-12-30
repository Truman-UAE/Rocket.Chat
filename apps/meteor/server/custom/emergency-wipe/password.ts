import { hashPassword, verifyPassword } from '@rocket.chat/accounts';

export const hashEmergencyWipePassword = (password: string): Promise<string> => hashPassword(password);

export const verifyEmergencyWipePassword = async (password: string, passwordHash: string): Promise<boolean> => {
	if (!passwordHash) {
		return false;
	}

	return verifyPassword(password, passwordHash);
};
