import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPagedStache } from '../paged.svelte';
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

	describe('createPagedStache', () => {
		it.each(immediateCases)('resolves before the pages load when %s', (resolveImmediately) =>
			withEffectRoot(async () => {
				const { fetch, resolve } = deferredFetch<{ data: number[]; totalCount: number }>();
				const { useStache } = createPagedStache({
					id: `paged-immediate-${resolveImmediately}`,
					fetch,
					pageSize: 10,
					getData: (response) => response.data,
					getTotalCount: (response) => response.totalCount,
					globalCache: new StacheCache(),
					resolveImmediately
				});

				const paged = useStache(() => ({ params: { query: 'test' } }));

				expect(await raceMacrotask(paged)).toBe('settled');
				expect(paged.isLoading).toBe(true);

				resolve({ data: [1, 2, 3], totalCount: 3 });
				await vi.waitUntil(() => paged.isSuccess);
			})()
		);

		it.each(waitingCases)('waits for the pages when %s', (resolveImmediately) =>
			withEffectRoot(async () => {
				const { fetch, resolve } = deferredFetch<{ data: number[]; totalCount: number }>();
				const { useStache } = createPagedStache({
					id: `paged-waiting-${resolveImmediately}`,
					fetch,
					pageSize: 10,
					getData: (response) => response.data,
					getTotalCount: (response) => response.totalCount,
					globalCache: new StacheCache(),
					resolveImmediately
				});

				const paged = useStache(() => ({ params: { query: 'test' } }));

				expect(await raceMacrotask(paged)).toBe('pending');

				resolve({ data: [1, 2, 3], totalCount: 3 });
				await paged;
				expect(paged.isSuccess).toBe(true);
			})()
		);
	});
});
