import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import {
	ORDER_LINE_IMAGE_BUCKET,
	extractAndValidateLineImageUploads,
	type ValidatedLineImageUpload
} from '#lib/orders/line-images.ts';
import { getSupabaseAdminClient } from './supabase-admin.ts';

export { extractAndValidateLineImageUploads, type ValidatedLineImageUpload };

export async function cleanupUploadedOrderLineImages(
	supabase: SupabaseClient<Database>,
	paths: string[]
): Promise<void> {
	if (paths.length === 0) return;
	const storageClient = getSupabaseAdminClient() ?? supabase;
	try {
		await storageClient.storage.from(ORDER_LINE_IMAGE_BUCKET).remove(paths);
	} catch {
		// Best-effort cleanup
	}
}

export async function uploadOrderLineImages(
	supabase: SupabaseClient<Database>,
	filesByClientKey: Map<string, ValidatedLineImageUpload>
): Promise<
	| { ok: true; urlsByClientKey: Map<string, string>; uploadedPaths: string[] }
	| { ok: false; error: string }
> {
	if (filesByClientKey.size === 0) {
		return { ok: true, urlsByClientKey: new Map(), uploadedPaths: [] };
	}

	const storageClient = getSupabaseAdminClient() ?? supabase;
	const urlsByClientKey = new Map<string, string>();
	const uploadedPaths: string[] = [];

	for (const [clientKey, item] of filesByClientKey.entries()) {
		const objectPath = `requested-products/${crypto.randomUUID()}.${item.ext}`;
		const bytes = await item.file.arrayBuffer();

		const { error: uploadError } = await storageClient.storage
			.from(ORDER_LINE_IMAGE_BUCKET)
			.upload(objectPath, bytes, {
				contentType: item.mimeType,
				cacheControl: '31536000',
				upsert: false
			});

		if (uploadError) {
			await cleanupUploadedOrderLineImages(supabase, uploadedPaths);
			return {
				ok: false,
				error: `Failed to upload product image: ${uploadError.message}`
			};
		}

		uploadedPaths.push(objectPath);
		const { data: publicUrlData } = storageClient.storage
			.from(ORDER_LINE_IMAGE_BUCKET)
			.getPublicUrl(objectPath);

		urlsByClientKey.set(clientKey, publicUrlData.publicUrl);
	}

	return { ok: true, urlsByClientKey, uploadedPaths };
}
