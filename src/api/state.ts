import { createHash } from 'node:crypto';

// Long polling for `/state`: a request waits until the state differs from the hash the client last saw, or until its
// patience runs out. One shared loop reads the state while anyone is waiting, so the database load does not depend on
// the number of waiting requests.

export interface StateSnapshot {
	body: string;
	/** SHA-1 of the body, also sent as ETag */
	hash: string;
}

export function snapshot(body: string): StateSnapshot {
	return { body, hash: createHash('sha1').update(body).digest('hex') };
}

/** Accepts a bare hash or an ETag value (`"<hash>"`, `W/"<hash>"`). */
export function parseHash(value: string): string | null {
	const hash = value.replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
	return /^[0-9a-f]{40}$/.test(hash) ? hash : null;
}

interface Waiter {
	since: string;
	resolve: (state: StateSnapshot) => void;
}

export function createStateWatcher(read: () => Promise<StateSnapshot>, intervalMs: number) {
	const waiters = new Set<Waiter>();
	let looping = false;

	async function loop() {
		if (looping) return;
		looping = true;
		try {
			while (waiters.size > 0) {
				await new Promise((resolve) => setTimeout(resolve, intervalMs));
				let state: StateSnapshot;
				try {
					state = await read();
				} catch {
					continue; // transient database error, the next round retries
				}
				for (const waiter of waiters) {
					if (waiter.since !== state.hash) {
						waiters.delete(waiter);
						waiter.resolve(state);
					}
				}
			}
		} finally {
			looping = false;
		}
	}

	/** Returns at once if the state differs from `since`, otherwise when it changes or after `waitMs`. */
	async function waitForChange(since: string, waitMs: number, signal?: AbortSignal): Promise<StateSnapshot> {
		const current = await read();
		if (current.hash !== since || waitMs <= 0) return current;

		return new Promise((resolve) => {
			const finish = (state: StateSnapshot) => {
				clearTimeout(timeout);
				signal?.removeEventListener('abort', onAbort);
				waiters.delete(waiter);
				resolve(state);
			};
			const waiter: Waiter = { since, resolve: finish };
			const onAbort = () => finish(current); // client gone, stop waiting
			const timeout = setTimeout(() => {
				waiters.delete(waiter);
				read().then(finish, () => finish(current));
			}, waitMs);

			signal?.addEventListener('abort', onAbort);
			waiters.add(waiter);
			void loop();
		});
	}

	return { waitForChange, waiting: () => waiters.size };
}
