import { describe, it } from 'node:test';

import { expect } from 'chai';

import { hashEmergencyWipePassword, verifyEmergencyWipePassword } from './password';

describe('emergency wipe password', () => {
	it('stores a salted hash that does not contain the plaintext password', async () => {
		const plaintext = 'correct horse battery staple';
		const [firstHash, secondHash] = await Promise.all([hashEmergencyWipePassword(plaintext), hashEmergencyWipePassword(plaintext)]);

		expect(firstHash).to.be.a('string').and.not.include(plaintext);
		expect(firstHash).to.not.equal(secondHash);
		expect(await verifyEmergencyWipePassword(plaintext, firstHash)).to.be.true;
		expect(await verifyEmergencyWipePassword(plaintext, secondHash)).to.be.true;
	});

	it('rejects a wrong password or an empty hash', async () => {
		const hash = await hashEmergencyWipePassword('correct horse battery staple');

		expect(await verifyEmergencyWipePassword('wrong password', hash)).to.be.false;
		expect(await verifyEmergencyWipePassword('correct horse battery staple', '')).to.be.false;
	});
});
