import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	BROCHURE_MAX_FILE_BYTES,
	validateBrochureFile,
	validateBrochureMetadata
} from '#lib/orders/brochures.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import {
	cleanupBrochureStoragePaths,
	createBrochureRecord,
	deleteBrochureRecord,
	isSafeBrochureStoragePath,
	listBrochures,
	setBrochureActive,
	updateBrochureRecord
} from '#lib/server/brochures.ts';
import { loadOrderCreatorSummary } from '#lib/server/order-notifications.ts';

function readString(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function readBoolean(formData: FormData, key: string, defaultValue = false): boolean {
	if (!formData.has(key)) return defaultValue;
	const values = formData.getAll(key).map((v) => String(v).trim().toLowerCase());
	return values.includes('true') || values.includes('1') || values.includes('on');
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { role } = await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	const brochures = await listBrochures(supabase);
	return {
		brochures,
		role
	};
};

export const actions: Actions = {
	create: async ({ locals, request, url }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;
		const formData = await request.formData();

		const filePath = readString(formData, 'file_path').trim();
		const rawFileName = readString(formData, 'file_name').trim();
		const contentType = readString(formData, 'content_type').trim();
		const fileSize = Number(readString(formData, 'file_size'));
		const rawThumbnailPath = readString(formData, 'thumbnail_path').trim();
		const thumbnailPath = rawThumbnailPath || null;

		const metadataResult = validateBrochureMetadata({
			title: readString(formData, 'title'),
			description: readString(formData, 'description'),
			category: readString(formData, 'category'),
			brand: readString(formData, 'brand'),
			tags: readString(formData, 'tags'),
			linkedSkus: readString(formData, 'linked_skus'),
			isActive: readBoolean(formData, 'is_active', true)
		});

		if (!metadataResult.ok) {
			return fail(400, {
				action: 'create' as const,
				error: metadataResult.error,
				fieldErrors: metadataResult.fieldErrors
			});
		}

		if (!isSafeBrochureStoragePath(filePath, 'files/')) {
			return fail(400, {
				action: 'create' as const,
				error: 'Please upload a brochure file before saving.',
				fieldErrors: { file: 'Please upload a brochure file before saving.' }
			});
		}

		const fileCheck = validateBrochureFile({
			name: rawFileName,
			type: contentType,
			size: fileSize
		});
		if (!fileCheck.ok) {
			await cleanupBrochureStoragePaths(supabase, [filePath, thumbnailPath]);
			return fail(400, {
				action: 'create' as const,
				error: fileCheck.error,
				fieldErrors: { file: fileCheck.error }
			});
		}

		if (fileCheck.meta.size > BROCHURE_MAX_FILE_BYTES) {
			await cleanupBrochureStoragePaths(supabase, [filePath, thumbnailPath]);
			return fail(400, {
				action: 'create' as const,
				error: 'Brochure file exceeds the 25 MB limit.',
				fieldErrors: { file: 'Brochure file exceeds the 25 MB limit.' }
			});
		}

		if (thumbnailPath !== null && !isSafeBrochureStoragePath(thumbnailPath, 'thumbnails/')) {
			await cleanupBrochureStoragePaths(supabase, [filePath]);
			return fail(400, {
				action: 'create' as const,
				error: 'Invalid cover thumbnail path.'
			});
		}

		const uploaderSummary = await loadOrderCreatorSummary(supabase, user.id).catch(() => null);
		const uploadedByName =
			uploaderSummary?.name?.trim() || uploaderSummary?.email?.trim() || user.email || null;

		const created = await createBrochureRecord(supabase, {
			metadata: metadataResult.values,
			fileName: fileCheck.meta.sanitizedName,
			filePath,
			contentType: fileCheck.meta.contentType,
			fileSize: fileCheck.meta.size,
			thumbnailPath,
			uploadedBy: user.id,
			uploadedByName
		});

		if (!created.ok) {
			return fail(500, {
				action: 'create' as const,
				error: created.error
			});
		}

		return {
			action: 'create' as const,
			success: true,
			message: `Uploaded "${created.brochure.title}".`,
			brochure: created.brochure
		};
	},

	update: async ({ locals, request, url }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;
		const formData = await request.formData();

		const id = Number(readString(formData, 'id'));
		if (!Number.isSafeInteger(id) || id <= 0) {
			return fail(400, { action: 'update' as const, error: 'Invalid brochure ID.' });
		}

		const metadataResult = validateBrochureMetadata({
			title: readString(formData, 'title'),
			description: readString(formData, 'description'),
			category: readString(formData, 'category'),
			brand: readString(formData, 'brand'),
			tags: readString(formData, 'tags'),
			linkedSkus: readString(formData, 'linked_skus'),
			isActive: readBoolean(formData, 'is_active', true)
		});

		if (!metadataResult.ok) {
			return fail(400, {
				action: 'update' as const,
				error: metadataResult.error,
				fieldErrors: metadataResult.fieldErrors
			});
		}

		const replacementFilePath = readString(formData, 'file_path').trim();
		const replacementFileName = readString(formData, 'file_name').trim();
		const replacementContentType = readString(formData, 'content_type').trim();
		const replacementFileSize = Number(readString(formData, 'file_size'));
		const replacementThumbnailPath = readString(formData, 'thumbnail_path').trim() || null;
		const removeThumbnail = readBoolean(formData, 'remove_thumbnail', false);

		let replacementFile: {
			fileName: string;
			filePath: string;
			contentType: string;
			fileSize: number;
		} | null = null;

		if (replacementFilePath) {
			if (!isSafeBrochureStoragePath(replacementFilePath, 'files/')) {
				return fail(400, {
					action: 'update' as const,
					error: 'Invalid replacement brochure file path.'
				});
			}

			const fileCheck = validateBrochureFile({
				name: replacementFileName,
				type: replacementContentType,
				size: replacementFileSize
			});
			if (!fileCheck.ok) {
				await cleanupBrochureStoragePaths(supabase, [
					replacementFilePath,
					replacementThumbnailPath
				]);
				return fail(400, {
					action: 'update' as const,
					error: fileCheck.error,
					fieldErrors: { file: fileCheck.error }
				});
			}

			replacementFile = {
				fileName: fileCheck.meta.sanitizedName,
				filePath: replacementFilePath,
				contentType: fileCheck.meta.contentType,
				fileSize: fileCheck.meta.size
			};
		}

		if (
			replacementThumbnailPath !== null &&
			!isSafeBrochureStoragePath(replacementThumbnailPath, 'thumbnails/')
		) {
			await cleanupBrochureStoragePaths(supabase, [replacementFilePath]);
			return fail(400, {
				action: 'update' as const,
				error: 'Invalid replacement cover thumbnail path.'
			});
		}

		const updated = await updateBrochureRecord(supabase, {
			id,
			metadata: metadataResult.values,
			updatedBy: user.id,
			replacementFile,
			replacementThumbnailPath,
			removeThumbnail
		});

		if (!updated.ok) {
			return fail(updated.status, {
				action: 'update' as const,
				error: updated.error
			});
		}

		return {
			action: 'update' as const,
			success: true,
			message: `Updated "${updated.brochure.title}".`,
			brochure: updated.brochure
		};
	},

	toggleActive: async ({ locals, request, url }) => {
		const { user } = await requireAdmin(locals, url);
		const supabase = locals.supabase!;
		const formData = await request.formData();

		const id = Number(readString(formData, 'id'));
		if (!Number.isSafeInteger(id) || id <= 0) {
			return fail(400, { action: 'toggleActive' as const, error: 'Invalid brochure ID.' });
		}

		const nextActive = readBoolean(formData, 'is_active', true);
		const result = await setBrochureActive(supabase, id, nextActive, user.id);

		if (!result.ok) {
			return fail(result.status, {
				action: 'toggleActive' as const,
				error: result.error
			});
		}

		return {
			action: 'toggleActive' as const,
			success: true,
			message: nextActive
				? `Restored "${result.brochure.title}" to active brochures.`
				: `Archived "${result.brochure.title}".`
		};
	},

	delete: async ({ locals, request, url }) => {
		await requireAdmin(locals, url);
		const supabase = locals.supabase!;
		const formData = await request.formData();

		const id = Number(readString(formData, 'id'));
		if (!Number.isSafeInteger(id) || id <= 0) {
			return fail(400, { action: 'delete' as const, error: 'Invalid brochure ID.' });
		}

		const result = await deleteBrochureRecord(supabase, id);
		if (!result.ok) {
			return fail(result.status, {
				action: 'delete' as const,
				error: result.error
			});
		}

		return {
			action: 'delete' as const,
			success: true,
			message: `Deleted "${result.deletedTitle}".`
		};
	}
};
