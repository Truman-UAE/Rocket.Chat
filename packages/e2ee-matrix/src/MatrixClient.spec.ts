import type { IRoom } from '@rocket.chat/core-typings';

import { connectMatrixHost, type MatrixHost } from './host.js';
import { captureMatrixLogin, resolveMatrixRoom, startMatrix } from './MatrixClient.js';
import type { MatrixMessage } from './MatrixFailures.js';
import { connectMatrixStorage, type MatrixLoginStorage } from './storage.js';

const mockStop = jest.fn();
const mockReceive = jest.fn(async (message: MatrixMessage) => ({ ...message, msg: 'opened' }));
const mockStart = jest.fn(() => ({ stop: mockStop, receive: mockReceive }));
const mockResolve = jest.fn();
const mockLogin = jest.fn(() => true);

jest.mock('./MatrixEngine.js', () => ({
	startMatrix: mockStart,
	resolveMatrixRoom: mockResolve,
	captureMatrixLogin: () => mockLogin,
}));

const settle = () => new Promise((resolve) => setTimeout(resolve));

const encrypted = { _id: 'matrix', t: 'e2e', e2e: 'pending', content: { algorithm: 'm.megolm.v1.aes-sha2' } } as MatrixMessage;
let receive: (message: MatrixMessage) => Promise<MatrixMessage>;
let device: string | null;
let token: string | null;
let stored: MatrixMessage[];

beforeEach(() => {
	jest.clearAllMocks();
	device = null;
	token = 'login';
	stored = [];
	connectMatrixStorage({ get: () => device, getLiveLoginToken: () => token } as unknown as MatrixLoginStorage);
	connectMatrixHost({
		messages: { all: () => stored },
		onMessageReceived: (transform: typeof receive) => {
			receive = transform;
			return () => undefined;
		},
	} as unknown as MatrixHost);
});

describe('MatrixClient', () => {
	it('has no login to capture without a session', () => {
		expect(captureMatrixLogin()()).toBe(false);
	});

	it('captures the login of a session that is still loading, until that login changes', async () => {
		const stop = startMatrix(true);
		const login = captureMatrixLogin();
		expect(login()).toBe(true);
		token = 'replacement';
		expect(login()).toBe(false);
		token = 'login';
		await settle();
		stop();
	});

	it('never accepts a session that ended, even for a moment', async () => {
		const stop = startMatrix(true);
		await settle();
		mockLogin.mockReturnValue(false);
		expect(captureMatrixLogin()()).toBe(false);
		mockLogin.mockReturnValue(true);
		stop();
		expect(captureMatrixLogin()()).toBe(false);
	});

	it('does not reach the engine for a room that is not a Matrix room', async () => {
		await expect(resolveMatrixRoom({ _id: 'GENERAL', t: 'c' } as IRoom)).resolves.toBeUndefined();
		expect(mockResolve).not.toHaveBeenCalled();
	});

	it('does not start a session that was stopped while the engine was loading', async () => {
		startMatrix(true)();
		await settle();
		expect(mockStart).not.toHaveBeenCalled();
	});

	it('starts the session before an operation requested right after it', async () => {
		const order: string[] = [];
		mockStart.mockImplementationOnce(() => {
			order.push('start');
			return { stop: mockStop, receive: mockReceive };
		});
		mockResolve.mockImplementationOnce(() => order.push('resolve'));

		const stop = startMatrix(true);
		await resolveMatrixRoom({ _id: 'dm', t: 'd', federated: true } as IRoom);
		expect(order).toEqual(['start', 'resolve']);

		stop();
		expect(mockStop).toHaveBeenCalledTimes(1);
	});

	it('waits for the first Matrix message when the login does not use Matrix', async () => {
		const stop = startMatrix(false);
		const plain = { _id: 'plain', msg: 'hi' } as MatrixMessage;
		await expect(receive(plain)).resolves.toBe(plain);
		await settle();
		expect(mockStart).not.toHaveBeenCalled();

		await expect(receive(encrypted)).resolves.toMatchObject({ msg: 'opened' });
		expect(mockStart).toHaveBeenCalledTimes(1);
		stop();
	});

	it.each([
		[
			'the login has a device',
			() => {
				device = 'device';
			},
		],
		['a Matrix message is already on screen', () => stored.push(encrypted)],
	])('starts right away when %s', async (_, arrange) => {
		arrange();
		const stop = startMatrix(false);
		await settle();
		expect(mockStart).toHaveBeenCalledTimes(1);
		stop();
	});

	it('starts a waiting session for the first operation', async () => {
		const stop = startMatrix(false);
		await resolveMatrixRoom({ _id: 'dm', t: 'd', federated: true } as IRoom);
		expect(mockStart).toHaveBeenCalledTimes(1);
		stop();
	});
});
