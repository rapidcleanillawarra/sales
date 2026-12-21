import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	MAX_PRODUCT_IMAGE_URL_LENGTH,
	PRODUCT_IMAGE_PROXY_PATH,
	normalizeAllowedProductImageUrl,
	normalizeProductImageMimeType,
	resolveDisplayProductImageUrl
} from '../src/lib/orders/product-image-proxy.ts';
import {
	PRODUCT_IMAGE_CACHE_CONTROL,
	PRODUCT_IMAGE_CDN_CACHE_CONTROL,
	handleProductImageProxyRequest,
	resolveExtraAllowedProductImageHosts,
	type ProductImageCacheLike
} from '../src/lib/server/product-image-proxy.ts';

function createMemoryCache() {
	const store = new Map<string, Response>();
	let matchCount = 0;
	let putCount = 0;

	const cache: ProductImageCacheLike = {
		async match(request: Request) {
			matchCount += 1;
			const entry = store.get(request.url);
			return entry ? entry.clone() : undefined;
		},
		async put(request: Request, response: Response) {
			putCount += 1;
			store.set(request.url, response.clone());
		}
	};

	return {
		cache,
		store,
		get matchCount() {
			return matchCount;
		},
		get putCount() {
			return putCount;
		}
	};
}

function makeProxyRequestUrl(targetUrl?: string): URL {
	const url = new URL(`https://sales.rapidcleanillawarra.com.au${PRODUCT_IMAGE_PROXY_PATH}`);
	if (targetUrl !== undefined) {
		url.searchParams.set('url', targetUrl);
	}
	return url;
}

const SAMPLE_PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

describe('product-image-proxy shared helpers', () => {
	describe('normalizeAllowedProductImageUrl', () => {
		it('accepts valid rapidsupplies asset URLs and canonicalizes scheme, host, and hash', () => {
			assert.equal(
				normalizeAllowedProductImageUrl('https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png'),
				'https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png'
			);
			assert.equal(
				normalizeAllowedProductImageUrl(
					'https://www.rapidsupplies.com.au/assets/alt_1_thumb/foo.jpg#frag'
				),
				'https://www.rapidsupplies.com.au/assets/alt_1_thumb/foo.jpg'
			);
			assert.equal(
				normalizeAllowedProductImageUrl('http://rapidsupplies.com.au/assets/thumb/RS2001M.png'),
				'https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png'
			);
		});

		it('accepts configured extra Maropost host under /assets/', () => {
			const extraHosts = resolveExtraAllowedProductImageHosts(
				'https://store.example.com.au/do/WS/NetoAPI'
			);
			assert.deepEqual(extraHosts, ['store.example.com.au']);
			assert.equal(
				normalizeAllowedProductImageUrl(
					'https://store.example.com.au/assets/thumb/ITEM-1.png',
					extraHosts
				),
				'https://store.example.com.au/assets/thumb/ITEM-1.png'
			);
			assert.equal(
				normalizeAllowedProductImageUrl('https://store.example.com.au/admin/secret', extraHosts),
				null
			);
		});

		it('rejects disallowed hosts, paths, traversal, credentials, ports, schemes, and oversized URLs', () => {
			const rejected = [
				null,
				undefined,
				'',
				'   ',
				'https://evil.example.com/assets/thumb/RS2001M.png',
				'https://www.rapidsupplies.com.au/not-assets/thumb/RS2001M.png',
				'https://www.rapidsupplies.com.au/assets/',
				'https://www.rapidsupplies.com.au/assets/../secret.png',
				'https://www.rapidsupplies.com.au/assets/%2e%2e/secret.png',
				'https://www.rapidsupplies.com.au/assets/thumb%2fRS2001M.png',
				'https://www.rapidsupplies.com.au/assets/thumb\\RS2001M.png',
				'https://user:pass@www.rapidsupplies.com.au/assets/thumb/RS2001M.png',
				'https://www.rapidsupplies.com.au:8443/assets/thumb/RS2001M.png',
				'javascript:alert(1)',
				'data:image/png;base64,AAAA',
				'file:///etc/passwd',
				`https://www.rapidsupplies.com.au/assets/thumb/${'a'.repeat(MAX_PRODUCT_IMAGE_URL_LENGTH)}.png`
			];

			for (const candidate of rejected) {
				assert.equal(
					normalizeAllowedProductImageUrl(candidate),
					null,
					`Expected rejection for: ${String(candidate)}`
				);
			}
		});
	});

	describe('normalizeProductImageMimeType', () => {
		it('allows raster image types and normalizes image/jpg', () => {
			assert.equal(normalizeProductImageMimeType('image/png'), 'image/png');
			assert.equal(normalizeProductImageMimeType('image/webp; charset=utf-8'), 'image/webp');
			assert.equal(normalizeProductImageMimeType('image/jpg'), 'image/jpeg');
			assert.equal(normalizeProductImageMimeType('image/jpeg'), 'image/jpeg');
			assert.equal(normalizeProductImageMimeType('image/gif'), 'image/gif');
			assert.equal(normalizeProductImageMimeType('image/avif'), 'image/avif');
		});

		it('rejects non-raster and non-image content types', () => {
			assert.equal(normalizeProductImageMimeType('image/svg+xml'), null);
			assert.equal(normalizeProductImageMimeType('text/html; charset=utf-8'), null);
			assert.equal(normalizeProductImageMimeType('application/json'), null);
			assert.equal(normalizeProductImageMimeType(null), null);
		});
	});

	describe('resolveDisplayProductImageUrl', () => {
		it('rewrites allowlisted rapidsupplies URLs to relative or absolute proxy URLs', () => {
			const raw = 'https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png';
			assert.equal(
				resolveDisplayProductImageUrl(raw),
				'/api/product-image?url=https%3A%2F%2Fwww.rapidsupplies.com.au%2Fassets%2Fthumb%2FRS2001M.png'
			);
			assert.equal(
				resolveDisplayProductImageUrl('http://rapidsupplies.com.au/assets/thumb/RS2001M.png', {
					origin: 'https://sales.rapidcleanillawarra.com.au/'
				}),
				'https://sales.rapidcleanillawarra.com.au/api/product-image?url=https%3A%2F%2Fwww.rapidsupplies.com.au%2Fassets%2Fthumb%2FRS2001M.png'
			);
		});

		it('leaves Supabase Storage, blob, data, and already-proxied URLs unchanged', () => {
			const supabaseUrl =
				'https://lmgjcmcjteekbacivizz.supabase.co/storage/v1/object/public/order-line-images/requested-products/abc.png';
			assert.equal(resolveDisplayProductImageUrl(supabaseUrl), supabaseUrl);

			const blobUrl = 'blob:https://sales.rapidcleanillawarra.com.au/1234';
			assert.equal(resolveDisplayProductImageUrl(blobUrl), blobUrl);

			const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
			assert.equal(resolveDisplayProductImageUrl(dataUrl), dataUrl);

			const proxiedUrl =
				'/api/product-image?url=https%3A%2F%2Fwww.rapidsupplies.com.au%2Fassets%2Fthumb%2FRS2001M.png';
			assert.equal(resolveDisplayProductImageUrl(proxiedUrl), proxiedUrl);

			assert.equal(resolveDisplayProductImageUrl('javascript:alert(1)'), null);
			assert.equal(resolveDisplayProductImageUrl(''), null);
		});
	});
});

describe('handleProductImageProxyRequest', () => {
	it('returns 400 with no-store on missing or disallowed URLs', async () => {
		let fetchCalled = false;
		const fetchImpl: typeof fetch = async () => {
			fetchCalled = true;
			return new Response(SAMPLE_PNG_BYTES, { status: 200 });
		};

		for (const url of [
			makeProxyRequestUrl(undefined),
			makeProxyRequestUrl('https://evil.example.com/assets/thumb/RS2001M.png'),
			makeProxyRequestUrl('https://www.rapidsupplies.com.au/not-assets/RS2001M.png')
		]) {
			const res = await handleProductImageProxyRequest({
				requestUrl: url,
				requestHeaders: new Headers(),
				fetchImpl
			});
			assert.equal(res.status, 400);
			assert.equal(res.headers.get('cache-control'), 'no-store');
			assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
		}
		assert.equal(fetchCalled, false);
	});

	it('proxies valid images with CORP/cache headers, strips Set-Cookie, and writes to cache', async () => {
		const mem = createMemoryCache();
		let upstreamHeaders: Headers | null = null;
		let fetchCalls = 0;

		const fetchImpl: typeof fetch = async (_input, init) => {
			fetchCalls += 1;
			upstreamHeaders = new Headers(init?.headers);
			return new Response(SAMPLE_PNG_BYTES, {
				status: 200,
				headers: {
					'Content-Type': 'image/png',
					'Content-Length': String(SAMPLE_PNG_BYTES.byteLength),
					ETag: '"abc123"',
					'Last-Modified': 'Mon, 28 Oct 2024 06:21:38 GMT',
					'Set-Cookie': '_cfuvid=secret; HttpOnly',
					Vary: 'accept, accept-encoding',
					'Cross-Origin-Resource-Policy': 'same-origin'
				}
			});
		};

		const requestUrl = makeProxyRequestUrl(
			'https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png'
		);
		const res = await handleProductImageProxyRequest({
			requestUrl,
			requestHeaders: new Headers({
				Cookie: 'sb-session=should-not-leak',
				Referer: 'https://sales.rapidcleanillawarra.com.au/admin/orders/1'
			}),
			fetchImpl,
			cache: mem.cache
		});

		assert.equal(res.status, 200);
		assert.equal(res.headers.get('content-type'), 'image/png');
		assert.equal(res.headers.get('content-length'), String(SAMPLE_PNG_BYTES.byteLength));
		assert.equal(res.headers.get('cache-control'), PRODUCT_IMAGE_CACHE_CONTROL);
		assert.equal(res.headers.get('cdn-cache-control'), PRODUCT_IMAGE_CDN_CACHE_CONTROL);
		assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(res.headers.get('content-disposition'), 'inline');
		assert.equal(res.headers.get('etag'), '"abc123"');
		assert.equal(res.headers.get('last-modified'), 'Mon, 28 Oct 2024 06:21:38 GMT');
		assert.equal(res.headers.get('set-cookie'), null);
		assert.equal(res.headers.get('vary'), null);
		assert.deepEqual(new Uint8Array(await res.arrayBuffer()), SAMPLE_PNG_BYTES);

		assert.equal(upstreamHeaders?.get('cookie'), null);
		assert.equal(upstreamHeaders?.get('referer'), null);
		assert.equal(fetchCalls, 1);
		assert.equal(mem.putCount, 1);

		const hitRes = await handleProductImageProxyRequest({
			requestUrl,
			requestHeaders: new Headers(),
			fetchImpl,
			cache: mem.cache
		});
		assert.equal(hitRes.status, 200);
		assert.equal(fetchCalls, 1);
		assert.deepEqual(new Uint8Array(await hitRes.arrayBuffer()), SAMPLE_PNG_BYTES);

		const notModRes = await handleProductImageProxyRequest({
			requestUrl,
			requestHeaders: new Headers({ 'If-None-Match': 'W/"abc123"' }),
			fetchImpl,
			cache: mem.cache
		});
		assert.equal(notModRes.status, 304);
		assert.equal(notModRes.headers.get('etag'), '"abc123"');
		assert.equal(notModRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
		assert.equal(fetchCalls, 1);
	});

	it('follows allowlisted redirects up to max hops and blocks disallowed redirects', async () => {
		const mem = createMemoryCache();
		let calls = 0;

		const allowedRedirectFetch: typeof fetch = async (input) => {
			calls += 1;
			const target = String(input);
			if (calls === 1) {
				assert.equal(target, 'https://www.rapidsupplies.com.au/assets/thumb/old.png');
				return new Response(null, {
					status: 301,
					headers: { Location: '/assets/thumb/new.png' }
				});
			}
			assert.equal(target, 'https://www.rapidsupplies.com.au/assets/thumb/new.png');
			return new Response(SAMPLE_PNG_BYTES, {
				status: 200,
				headers: { 'Content-Type': 'image/png' }
			});
		};

		const okRes = await handleProductImageProxyRequest({
			requestUrl: makeProxyRequestUrl('https://www.rapidsupplies.com.au/assets/thumb/old.png'),
			requestHeaders: new Headers(),
			fetchImpl: allowedRedirectFetch,
			cache: mem.cache
		});
		assert.equal(okRes.status, 200);
		assert.equal(calls, 2);

		const evilRedirectFetch: typeof fetch = async () =>
			new Response(null, {
				status: 302,
				headers: { Location: 'https://evil.example.com/assets/thumb/pwn.png' }
			});

		const blockedRes = await handleProductImageProxyRequest({
			requestUrl: makeProxyRequestUrl('https://www.rapidsupplies.com.au/assets/thumb/evil.png'),
			requestHeaders: new Headers(),
			fetchImpl: evilRedirectFetch,
			cache: mem.cache
		});
		assert.equal(blockedRes.status, 502);
		assert.equal(blockedRes.headers.get('cache-control'), 'no-store');
		assert.equal(mem.putCount, 1);
	});

	it('returns 404/502 with no-store and never caches HTML, SVG, 404, 403, empty, or oversized responses', async () => {
		const mem = createMemoryCache();

		const cases: Array<{ name: string; response: () => Response; expectedStatus: number; maxBytes?: number }> = [
			{
				name: 'upstream 404',
				response: () => new Response('not found', { status: 404, headers: { 'Content-Type': 'image/png' } }),
				expectedStatus: 404
			},
			{
				name: 'upstream 410',
				response: () => new Response('gone', { status: 410 }),
				expectedStatus: 404
			},
			{
				name: 'upstream 403 challenge',
				response: () =>
					new Response('<html>challenge</html>', {
						status: 403,
						headers: { 'Content-Type': 'text/html' }
					}),
				expectedStatus: 502
			},
			{
				name: 'upstream 200 html',
				response: () =>
					new Response('<html>challenge</html>', {
						status: 200,
						headers: { 'Content-Type': 'text/html; charset=utf-8' }
					}),
				expectedStatus: 502
			},
			{
				name: 'upstream svg',
				response: () =>
					new Response('<svg></svg>', {
						status: 200,
						headers: { 'Content-Type': 'image/svg+xml' }
					}),
				expectedStatus: 502
			},
			{
				name: 'empty body',
				response: () =>
					new Response(new Uint8Array(0), {
						status: 200,
						headers: { 'Content-Type': 'image/png' }
					}),
				expectedStatus: 502
			},
			{
				name: 'streaming overflow',
				response: () => {
					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(new Uint8Array(64));
							controller.enqueue(new Uint8Array(64));
							controller.close();
						}
					});
					return new Response(stream, {
						status: 200,
						headers: { 'Content-Type': 'image/png' }
					});
				},
				expectedStatus: 502,
				maxBytes: 100
			},
			{
				name: 'declared content-length overflow',
				response: () =>
					new Response(SAMPLE_PNG_BYTES, {
						status: 200,
						headers: { 'Content-Type': 'image/png', 'Content-Length': '9999999' }
					}),
				expectedStatus: 502
			}
		];

		for (const testCase of cases) {
			const res = await handleProductImageProxyRequest({
				requestUrl: makeProxyRequestUrl('https://www.rapidsupplies.com.au/assets/thumb/RS2001M.png'),
				requestHeaders: new Headers(),
				fetchImpl: async () => testCase.response(),
				cache: mem.cache,
				maxBytes: testCase.maxBytes
			});
			assert.equal(res.status, testCase.expectedStatus, `Failed case: ${testCase.name}`);
			assert.equal(res.headers.get('cache-control'), 'no-store', `Expected no-store: ${testCase.name}`);
			assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
		}

		assert.equal(mem.putCount, 0);
	});
});
