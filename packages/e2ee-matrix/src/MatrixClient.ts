import { MEGOLM_ALGORITHM } from '@rocket.chat/core-typings';

import { getMatrixHost } from './host.js';
import type * as Engine from './MatrixEngine.js';
import type { MatrixMessage } from './MatrixFailures.js';
import { isPrivateMatrixRoom, matrixMediaLimit } from './MatrixRoom.js';
import { getMatrixStorage } from './storage.js';

export type { MatrixDeviceList, MatrixRoomContext, MatrixSendAttempt, VerificationAction, VerificationState } from './MatrixEngine.js';

export { isPrivateMatrixRoom, matrixMediaLimit };

let engine: typeof Engine | undefined;
let loading: Promise<typeof Engine> | undefined;
let startSession: (() => Promise<void>) | undefined;
let running = false;

// The WebAssembly bindings are too large for people who never open a Matrix room to wait for them at startup.
const load = () => {
	loading ??= import('./MatrixEngine.js').then(
		(module) => {
			engine = module;
			return module;
		},
		(error) => {
			loading = undefined;
			throw error;
		},
	);
	return loading;
};

type Session = ReturnType<typeof Engine.startMatrix>;

const isUnread = ({ t, e2e, content }: MatrixMessage) => t === 'e2e' && e2e !== 'done' && content?.algorithm === MEGOLM_ALGORITHM;

/**
 * Starts the session for the current login. Operations called after this one wait for it.
 * A login that neither publishes a device nor has one waits for the first Matrix message or operation.
 */
export const startMatrix = (publish = false) => {
	let session: Session | undefined;
	let starting: Promise<void> | undefined;
	let stopped = false;

	const start = () => {
		starting ??= load().then(
			({ startMatrix }) => {
				if (stopped) return;
				session = startMatrix(publish);
				running = true;
			},
			() => {
				console.warn('Matrix encryption could not be loaded');
				starting = undefined;
				if (!stopped) window.addEventListener('online', start, { once: true });
			},
		);
		return starting;
	};

	const offReceive = getMatrixHost().onMessageReceived(async (message) => {
		if (!isUnread(message)) return message;
		await start();
		return session ? session.receive(message) : message;
	});
	startSession = start;
	if (publish || getMatrixStorage().get('MATRIX_DEVICE') || Array.from(getMatrixHost().messages.all()).some(isUnread)) void start();

	return () => {
		stopped = true;
		if (startSession === start) {
			startSession = undefined;
			running = false;
		}
		window.removeEventListener('online', start);
		offReceive();
		session?.stop();
	};
};

const ready = async () => {
	void startSession?.();
	return load();
};

/** Tells whether the session, or the one still loading, belongs to the login that was current when this was called. */
export const captureMatrixLogin: typeof Engine.captureMatrixLogin = () => {
	if (engine && running) return engine.captureMatrixLogin();
	const start = startSession;
	const token = getMatrixStorage().getLiveLoginToken();
	if (!start || !token) return () => false;
	let started: (() => boolean) | undefined;
	void start().then(() => {
		if (startSession === start && running) started = engine?.captureMatrixLogin();
	});
	return () => (started ? started() : startSession === start && getMatrixStorage().getLiveLoginToken() === token);
};

// Nothing was sent before the engine was loaded, so there is nothing to acknowledge.
export const matrixEditReceipt: typeof Engine.matrixEditReceipt = (...args) => engine?.matrixEditReceipt(...args);

export const resolveMatrixRoom: typeof Engine.resolveMatrixRoom = async (room, operation) => {
	if (!isPrivateMatrixRoom(room) && !room.federation?.encryption) return;
	return (await ready()).resolveMatrixRoom(room, operation);
};

export const readMatrixHistoryAbsences: typeof Engine.readMatrixHistoryAbsences = async (...args) =>
	(await ready()).readMatrixHistoryAbsences(...args);
export const readMatrixDeviceStatus: typeof Engine.readMatrixDeviceStatus = async (...args) =>
	(await ready()).readMatrixDeviceStatus(...args);
export const readMatrixLogoutStatus: typeof Engine.readMatrixLogoutStatus = async (...args) =>
	(await ready()).readMatrixLogoutStatus(...args);
export const inspectMatrixRoom: typeof Engine.inspectMatrixRoom = async (...args) => (await ready()).inspectMatrixRoom(...args);
export const listMatrixDevices: typeof Engine.listMatrixDevices = async (...args) => (await ready()).listMatrixDevices(...args);
export const approveMatrixDevice: typeof Engine.approveMatrixDevice = async (...args) => (await ready()).approveMatrixDevice(...args);
export const renameMatrixDevice: typeof Engine.renameMatrixDevice = async (...args) => (await ready()).renameMatrixDevice(...args);
export const revokeMatrixDevice: typeof Engine.revokeMatrixDevice = async (...args) => (await ready()).revokeMatrixDevice(...args);
export const setupMatrixRecovery: typeof Engine.setupMatrixRecovery = async (...args) => (await ready()).setupMatrixRecovery(...args);
export const checkMatrixRecovery: typeof Engine.checkMatrixRecovery = async (...args) => (await ready()).checkMatrixRecovery(...args);
export const confirmMatrixRecovery: typeof Engine.confirmMatrixRecovery = async (...args) => (await ready()).confirmMatrixRecovery(...args);
export const recoverMatrixDevice: typeof Engine.recoverMatrixDevice = async (...args) => (await ready()).recoverMatrixDevice(...args);
export const backupMatrixKeys: typeof Engine.backupMatrixKeys = async (...args) => (await ready()).backupMatrixKeys(...args);
export const restoreMatrixKeys: typeof Engine.restoreMatrixKeys = async (...args) => (await ready()).restoreMatrixKeys(...args);
export const resetMatrixIdentity: typeof Engine.resetMatrixIdentity = async (...args) => (await ready()).resetMatrixIdentity(...args);
export const rotateMatrixRecovery: typeof Engine.rotateMatrixRecovery = async (...args) => (await ready()).rotateMatrixRecovery(...args);
export const commitMatrixRotation: typeof Engine.commitMatrixRotation = async (...args) => (await ready()).commitMatrixRotation(...args);
export const cancelMatrixRotation: typeof Engine.cancelMatrixRotation = async (...args) => (await ready()).cancelMatrixRotation(...args);
export const verifyMatrixIdentity: typeof Engine.verifyMatrixIdentity = async (...args) => (await ready()).verifyMatrixIdentity(...args);
export const matrixGossip: typeof Engine.matrixGossip = async (...args) => (await ready()).matrixGossip(...args);
export const downloadMatrixMedia: typeof Engine.downloadMatrixMedia = async (...args) => (await ready()).downloadMatrixMedia(...args);
export const sendMatrixText: typeof Engine.sendMatrixText = async (...args) => (await ready()).sendMatrixText(...args);
export const sendMatrixAttachment: typeof Engine.sendMatrixAttachment = async (...args) => (await ready()).sendMatrixAttachment(...args);
export const sendMatrixEdit: typeof Engine.sendMatrixEdit = async (...args) => (await ready()).sendMatrixEdit(...args);
