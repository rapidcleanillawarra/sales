import { getMaropostConfig } from '#lib/server/maropost.ts';
import {
	handleProductImageProxyRequest,
	resolveExtraAllowedProductImageHosts,
	type ProductImageCacheLike
} from '#lib/server/product-image-proxy.ts';
import type { RequestHandler } from './$types';

function resolveDefaultEdgeCache(): ProductImageCacheLike | null {
	if (typeof caches === 'undefined') return null;
	const candidate = (caches as { default?: unknown }).default;
	if (
		candidate &&
		typeof candidate === 'object' &&
		'match' in candidate &&
		typeof candidate.match === 'function' &&
		'put' in candidate &&
		typeof candidate.put === 'function'
	) {
		return candidate as ProductImageCacheLike;
	}
	return null;
}

export const GET: RequestHandler = async ({ request, url }) => {
	const maropostConfig = getMaropostConfig();
	const extraAllowedHosts = resolveExtraAllowedProductImageHosts(maropostConfig.url);
	const cache = resolveDefaultEdgeCache();

	return handleProductImageProxyRequest({
		requestUrl: url,
		requestHeaders: request.headers,
		cache,
		extraAllowedHosts
	});
};
