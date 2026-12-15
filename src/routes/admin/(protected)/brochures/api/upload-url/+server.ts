import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/auth.ts';
import { createBrochureSignedUpload } from '#lib/server/brochures.ts';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	await requireAdmin(locals, url);
	const supabase = locals.supabase!;

	let body: {
		kind?: unknown;
		fileName?: unknown;
		contentType?: unknown;
		fileSize?: unknown;
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: 'Invalid JSON request body.' }, { status: 400 });
	}

	const kind = body.kind === 'thumbnail' ? 'thumbnail' : body.kind === 'file' ? 'file' : null;
	if (!kind) {
		return json({ error: 'Invalid upload kind.' }, { status: 400 });
	}

	const fileName = typeof body.fileName === 'string' ? body.fileName : '';
	const contentType = typeof body.contentType === 'string' ? body.contentType : '';
	const fileSize = Number(body.fileSize);

	const result = await createBrochureSignedUpload(supabase, {
		kind,
		fileName,
		contentType,
		fileSize
	});

	if (!result.ok) {
		return json({ error: result.error }, { status: result.status });
	}

	return json({
		ok: true,
		path: result.path,
		token: result.token,
		signedUrl: result.signedUrl,
		publicUrl: result.publicUrl,
		sanitizedName: result.sanitizedName,
		contentType: result.contentType,
		extension: result.extension,
		fileSize: result.fileSize
	});
};
