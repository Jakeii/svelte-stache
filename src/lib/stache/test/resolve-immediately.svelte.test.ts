import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStache } from '../stache.svelte';
import { initStacheCache, StacheCache } from '../../cache.svelte';
import type { ResolveImmediately } from '../../utils';

const withEffectRoot = (fn: () => Promise<void>) => async () => {
	let promise: Promise<void> = Promise.resolve();
	const cleanup = $effect.root(() => {
		promise = fn();
	});
	await promise;
	cleanup();
};

vi.mock('svelte', async () => {
	const svelte = await vi.importActual('svelte');
	return {
		...svelte,
		createContext: <T>() => {
			let context: T;
			return [() => context, (value: T) => (context = value)] as const;
		}
	};
});

// A fetch that never settles until the returned `resolve` is called
const deferredFetch = <T>() => {
	let resolve: (value: T) => void = () => {};
	const promise = new Promise<T>((r) => (resolve = r));
	return { fetch: vi.fn(() => promise), resolve: (value: T) => resolve(value) };
};

// Resolves to 'settled' if `promise` settles before a macrotask, 'pending' otherwise
const raceMacrotask = (promise: PromiseLike<unknown>) =>
	Promise.race([
		Promise.resolve(promise).then(() => 'settled' as const),
		new Promise<'pending'>((r) => setTimeout(() => r('pending'), 0))
	]);

// Tests run in the browser, so 'client' applies here and 'server' does not
const immediateCases: ResolveImmediately[] = [true, 'client'];
const waitingCases: (ResolveImmediately | undefined)[] = [undefined, false, 'server'];

describe('resolveImmediately', () => {
	beforeEach(() => {
		initStacheCache();
	});

	describe('createStache', () => {
		it.each(immediateCases)('resolves before the fetch completes when %s', (resolveImmediately) =>
			withEffectRoot(async () => {
				const { fetch, resolve } = deferredFetch<string>();
				const { useStache } = createStache({
					id: `immediate-${resolveImmediately}`,
					fetch,
					globalCache: new StacheCache(),
					resolveImmediately
				});

				const stache = useStache(() => ({ params: 1 }));

				expect(await raceMacrotask(stache)).toBe('settled');
				const resolved = await stache;
				expect(resolved.isLoading).toBe(true);
				expect(resolved.data).toBeNull();

				resolve('done');
				await vi.waitUntil(() => stache.isSuccess);
				expect(stache.data).toBe('done');
			})()
		);

		it.each(waitingCases)('waits for the fetch when %s', (resolveImmediately) =>
			withEffectRoot(async () => {
				const { fetch, resolve } = deferredFetch<string>();
				const { useStache } = createStache({
					id: `waiting-${resolveImmediately}`,
					fetch,
					globalCache: new StacheCache(),
					resolveImmediately
				});

				const stache = useStache(() => ({ params: 1 }));

				expect(await raceMacrotask(stache)).toBe('pending');

				resolve('done');
				const resolved = await stache;
				expect(resolved.isSuccess).toBe(true);
				expect(resolved.data).toBe('done');
			})()
		);
	});
});
