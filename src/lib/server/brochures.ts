import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '#lib/database.types.ts';
import {
	BROCHURES_STORAGE_BUCKET,
	validateBrochureFile,
	validateBrochureThumbnailFile,
	type BrochureRecord,
	type ValidatedBrochureMetadata
} from '#lib/orders/brochures.ts';
import { getSupabaseAdminClient } from './supabase-admin.ts';

type BrochureRow = Database['public']['Tables']['brochures']['Row'];

const BROCHURE_SELECT =
	'id, title, description, category, brand, tags, linked_skus, file_name, file_path, file_url, content_type, file_size, thumbnail_path, thumbnail_url, is_active, uploaded_by, uploaded_by_name, created_at, updated_at';

export function isSafeBrochureStoragePath(
	path: string | null | undefined,
	expectedPrefix: 'files/' | 'thumbnails/'
): path is string {
	if (typeof path !== 'string') return false;
	const trimmed = path.trim();
	if (!trimmed || trimmed.length > 500) return false;
	if (!trimmed.startsWith(expectedPrefix)) return false;
	if (trimmed.includes('..') || trimmed.includes('\\')) return false;
	const rest = trimmed.slice(expectedPrefix.length);
	return /^[a-zA-Z0-9._-]+$/.test(rest);
}

export function mapBrochureRow(row: BrochureRow): BrochureRecord {
	return {
		id: row.id,
		title: row.title,
		description: row.description ?? '',
		category: row.category || 'Product Catalogue',
		brand: row.brand ?? '',
		tags: Array.isArray(row.tags) ? row.tags : [],
		linkedSkus: Array.isArray(row.linked_skus) ? row.linked_skus : [],
		fileName: row.file_name,
		filePath: row.file_path,
		fileUrl: row.file_url,
		contentType: row.content_type,
		fileSize: Number(row.file_size ?? 0),
		thumbnailPath: row.thumbnail_path ?? null,
		thumbnailUrl: row.thumbnail_url ?? null,
		isActive: Boolean(row.is_active),
		uploadedBy: row.uploaded_by ?? null,
		uploadedByName: row.uploaded_by_name ?? null,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}

export function getBrochurePublicUrl(
	supabase: SupabaseClient<Database>,
	path: string
): string {
	const storageClient = getSupabaseAdminClient() ?? supabase;
	const { data } = storageClient.storage.from(BROCHURES_STORAGE_BUCKET).getPublicUrl(path);
	return data.publicUrl;
}

export async function cleanupBrochureStoragePaths(
	supabase: SupabaseClient<Database>,
	paths: Array<string | null | undefined>
): Promise<void> {
	const validPaths = [
		...new Set(
			paths.filter(
				(p): p is string =>
					isSafeBrochureStoragePath(p, 'files/') || isSafeBrochureStoragePath(p, 'thumbnails/')
			)
		)
	];
	if (validPaths.length === 0) return;

	const storageClient = getSupabaseAdminClient() ?? supabase;
	try {
		await storageClient.storage.from(BROCHURES_STORAGE_BUCKET).remove(validPaths);
	} catch {
		// Best-effort storage cleanup
	}
}

export async function listBrochures(
	supabase: SupabaseClient<Database>,
	options: { activeOnly?: boolean; query?: string } = {}
): Promise<BrochureRecord[]> {
	let queryBuilder = supabase
		.from('brochures')
		.select(BROCHURE_SELECT)
		.order('is_active', { ascending: false })
		.order('created_at', { ascending: false })
		.order('id', { ascending: false });

	if (options.activeOnly) {
		queryBuilder = queryBuilder.eq('is_active', true);
	}

	const { data, error } = await queryBuilder;
	if (error) {
		throw new Error(`Failed to load brochures: ${error.message}`);
	}

	const mapped = (data ?? []).map((row) => mapBrochureRow(row as BrochureRow));
	const q = options.query?.trim().toLowerCase() ?? '';
	if (!q) {
		return mapped;
	}

	return mapped.filter((item) => {
		if (item.title.toLowerCase().includes(q)) return true;
		if (item.description.toLowerCase().includes(q)) return true;
		if (item.category.toLowerCase().includes(q)) return true;
		if (item.brand.toLowerCase().includes(q)) return true;
		if (item.fileName.toLowerCase().includes(q)) return true;
		if (item.tags.some((tag) => tag.toLowerCase().includes(q))) return true;
		if (item.linkedSkus.some((sku) => sku.toLowerCase().includes(q))) return true;
		return false;
	});
}

export async function getBrochureById(
	supabase: SupabaseClient<Database>,
	id: number
): Promise<BrochureRecord | null> {
	if (!Number.isSafeInteger(id) || id <= 0) return null;
	const { data, error } = await supabase
		.from('brochures')
		.select(BROCHURE_SELECT)
		.eq('id', id)
		.maybeSingle();

	if (error) {
		throw new Error(`Failed to load brochure: ${error.message}`);
	}
	return data ? mapBrochureRow(data as BrochureRow) : null;
}

export async function getBrochuresByIds(
	supabase: SupabaseClient<Database>,
	ids: readonly number[],
	options: { activeOnly?: boolean } = {}
): Promise<BrochureRecord[]> {
	const uniqueIds = [
		...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))
	];
	if (uniqueIds.length === 0) return [];

	let queryBuilder = supabase
		.from('brochures')
		.select(BROCHURE_SELECT)
		.in('id', uniqueIds);

	if (options.activeOnly) {
		queryBuilder = queryBuilder.eq('is_active', true);
	}

	const { data, error } = await queryBuilder;
	if (error) {
		throw new Error(`Failed to load selected brochures: ${error.message}`);
	}

	const byId = new Map<number, BrochureRecord>();
	for (const row of data ?? []) {
		const mapped = mapBrochureRow(row as BrochureRow);
		byId.set(mapped.id, mapped);
	}

	return uniqueIds
		.map((id) => byId.get(id))
		.filter((item): item is BrochureRecord => Boolean(item));
}

export async function createBrochureSignedUpload(
	supabase: SupabaseClient<Database>,
	params: {
		kind: 'file' | 'thumbnail';
		fileName: string;
		contentType: string;
		fileSize: number;
	}
): Promise<
	| {
			ok: true;
			path: string;
			token: string;
			signedUrl: string;
			publicUrl: string;
			sanitizedName: string;
			contentType: string;
			extension: string;
			fileSize: number;
	  }
	| { ok: false; status: 400 | 500; error: string }
> {
	const validation =
		params.kind === 'thumbnail'
			? validateBrochureThumbnailFile({
					name: params.fileName,
					type: params.contentType,
					size: params.fileSize
				})
			: validateBrochureFile({
					name: params.fileName,
					type: params.contentType,
					size: params.fileSize
				});

	if (!validation.ok) {
		return { ok: false, status: 400, error: validation.error };
	}

	const prefix = params.kind === 'thumbnail' ? 'thumbnails' : 'files';
	const objectPath = `${prefix}/${crypto.randomUUID()}.${validation.meta.extension}`;
	const storageClient = getSupabaseAdminClient() ?? supabase;

	const { data, error } = await storageClient.storage
		.from(BROCHURES_STORAGE_BUCKET)
		.createSignedUploadUrl(objectPath);

	if (error || !data) {
		return {
			ok: false,
			status: 500,
			error: `Failed to prepare upload URL: ${error?.message ?? 'Unknown storage error'}`
		};
	}

	const { data: publicUrlData } = storageClient.storage
		.from(BROCHURES_STORAGE_BUCKET)
		.getPublicUrl(objectPath);

	return {
		ok: true,
		path: objectPath,
		token: data.token,
		signedUrl: data.signedUrl,
		publicUrl: publicUrlData.publicUrl,
		sanitizedName: validation.meta.sanitizedName,
		contentType: validation.meta.contentType,
		extension: validation.meta.extension,
		fileSize: validation.meta.size
	};
}

export async function createBrochureRecord(
	supabase: SupabaseClient<Database>,
	params: {
		metadata: ValidatedBrochureMetadata;
		fileName: string;
		filePath: string;
		contentType: string;
		fileSize: number;
		thumbnailPath: string | null;
		uploadedBy: string;
		uploadedByName: string | null;
	}
): Promise<{ ok: true; brochure: BrochureRecord } | { ok: false; error: string }> {
	if (!isSafeBrochureStoragePath(params.filePath, 'files/')) {
		return { ok: false, error: 'Invalid uploaded brochure file path.' };
	}
	if (
		params.thumbnailPath !== null &&
		!isSafeBrochureStoragePath(params.thumbnailPath, 'thumbnails/')
	) {
		return { ok: false, error: 'Invalid uploaded cover thumbnail path.' };
	}

	const fileUrl = getBrochurePublicUrl(supabase, params.filePath);
	const thumbnailUrl = params.thumbnailPath
		? getBrochurePublicUrl(supabase, params.thumbnailPath)
		: null;

	const { data, error } = await supabase
		.from('brochures')
		.insert({
			title: params.metadata.title,
			description: params.metadata.description,
			category: params.metadata.category,
			brand: params.metadata.brand,
			tags: params.metadata.tags,
			linked_skus: params.metadata.linkedSkus,
			file_name: params.fileName,
			file_path: params.filePath,
			file_url: fileUrl,
			content_type: params.contentType,
			file_size: params.fileSize,
			thumbnail_path: params.thumbnailPath,
			thumbnail_url: thumbnailUrl,
			is_active: params.metadata.isActive,
			uploaded_by: params.uploadedBy,
			uploaded_by_name: params.uploadedByName,
			updated_by: params.uploadedBy
		})
		.select(BROCHURE_SELECT)
		.single();

	if (error || !data) {
		await cleanupBrochureStoragePaths(supabase, [params.filePath, params.thumbnailPath]);
		return {
			ok: false,
			error: `Failed to save brochure: ${error?.message ?? 'Unknown database error'}`
		};
	}

	return {
		ok: true,
		brochure: mapBrochureRow(data as BrochureRow)
	};
}

export async function updateBrochureRecord(
	supabase: SupabaseClient<Database>,
	params: {
		id: number;
		metadata: ValidatedBrochureMetadata;
		updatedBy: string;
		replacementFile?: {
			fileName: string;
			filePath: string;
			contentType: string;
			fileSize: number;
		} | null;
		replacementThumbnailPath?: string | null;
		removeThumbnail?: boolean;
	}
): Promise<{ ok: true; brochure: BrochureRecord } | { ok: false; status: 400 | 404 | 500; error: string }> {
	const existing = await getBrochureById(supabase, params.id);
	if (!existing) {
		return { ok: false, status: 404, error: 'Brochure not found.' };
	}

	if (
		params.replacementFile &&
		!isSafeBrochureStoragePath(params.replacementFile.filePath, 'files/')
	) {
		return { ok: false, status: 400, error: 'Invalid replacement brochure file path.' };
	}

	if (
		params.replacementThumbnailPath &&
		!isSafeBrochureStoragePath(params.replacementThumbnailPath, 'thumbnails/')
	) {
		return { ok: false, status: 400, error: 'Invalid replacement cover thumbnail path.' };
	}

	const nextFilePath = params.replacementFile
		? params.replacementFile.filePath
		: existing.filePath;
	const nextFileName = params.replacementFile
		? params.replacementFile.fileName
		: existing.fileName;
	const nextContentType = params.replacementFile
		? params.replacementFile.contentType
		: existing.contentType;
	const nextFileSize = params.replacementFile
		? params.replacementFile.fileSize
		: existing.fileSize;
	const nextFileUrl = params.replacementFile
		? getBrochurePublicUrl(supabase, params.replacementFile.filePath)
		: existing.fileUrl;

	let nextThumbnailPath = existing.thumbnailPath;
	let nextThumbnailUrl = existing.thumbnailUrl;
	if (params.replacementThumbnailPath) {
		nextThumbnailPath = params.replacementThumbnailPath;
		nextThumbnailUrl = getBrochurePublicUrl(supabase, params.replacementThumbnailPath);
	} else if (params.removeThumbnail) {
		nextThumbnailPath = null;
		nextThumbnailUrl = null;
	}

	const { data, error } = await supabase
		.from('brochures')
		.update({
			title: params.metadata.title,
			description: params.metadata.description,
			category: params.metadata.category,
			brand: params.metadata.brand,
			tags: params.metadata.tags,
			linked_skus: params.metadata.linkedSkus,
			file_name: nextFileName,
			file_path: nextFilePath,
			file_url: nextFileUrl,
			content_type: nextContentType,
			file_size: nextFileSize,
			thumbnail_path: nextThumbnailPath,
			thumbnail_url: nextThumbnailUrl,
			is_active: params.metadata.isActive,
			updated_by: params.updatedBy
		})
		.eq('id', params.id)
		.select(BROCHURE_SELECT)
		.single();

	if (error || !data) {
		await cleanupBrochureStoragePaths(supabase, [
			params.replacementFile?.filePath,
			params.replacementThumbnailPath
		]);
		return {
			ok: false,
			status: 500,
			error: `Failed to update brochure: ${error?.message ?? 'Unknown database error'}`
		};
	}

	const pathsToDelete: Array<string | null> = [];
	if (params.replacementFile && existing.filePath !== nextFilePath) {
		pathsToDelete.push(existing.filePath);
	}
	if (
		(params.replacementThumbnailPath || params.removeThumbnail) &&
		existing.thumbnailPath &&
		existing.thumbnailPath !== nextThumbnailPath
	) {
		pathsToDelete.push(existing.thumbnailPath);
	}
	await cleanupBrochureStoragePaths(supabase, pathsToDelete);

	return {
		ok: true,
		brochure: mapBrochureRow(data as BrochureRow)
	};
}

export async function setBrochureActive(
	supabase: SupabaseClient<Database>,
	id: number,
	isActive: boolean,
	updatedBy: string
): Promise<{ ok: true; brochure: BrochureRecord } | { ok: false; status: 404 | 500; error: string }> {
	const { data, error } = await supabase
		.from('brochures')
		.update({
			is_active: isActive,
			updated_by: updatedBy
		})
		.eq('id', id)
		.select(BROCHURE_SELECT)
		.maybeSingle();

	if (error) {
		return { ok: false, status: 500, error: `Failed to update brochure status: ${error.message}` };
	}
	if (!data) {
		return { ok: false, status: 404, error: 'Brochure not found.' };
	}

	return {
		ok: true,
		brochure: mapBrochureRow(data as BrochureRow)
	};
}

export async function deleteBrochureRecord(
	supabase: SupabaseClient<Database>,
	id: number
): Promise<{ ok: true; deletedTitle: string } | { ok: false; status: 404 | 500; error: string }> {
	const existing = await getBrochureById(supabase, id);
	if (!existing) {
		return { ok: false, status: 404, error: 'Brochure not found.' };
	}

	const { error } = await supabase.from('brochures').delete().eq('id', id);
	if (error) {
		return { ok: false, status: 500, error: `Failed to delete brochure: ${error.message}` };
	}

	await cleanupBrochureStoragePaths(supabase, [existing.filePath, existing.thumbnailPath]);
	return { ok: true, deletedTitle: existing.title };
}
