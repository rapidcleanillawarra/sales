<script lang="ts">
	import { onDestroy } from 'svelte';
	import { enhance } from '$app/forms';
	import {
		BROCHURE_BRAND_MAX_LENGTH,
		BROCHURE_CATEGORY_MAX_LENGTH,
		BROCHURE_DESCRIPTION_MAX_LENGTH,
		BROCHURE_FILE_ACCEPT,
		BROCHURE_MAX_FILE_BYTES,
		BROCHURE_MAX_THUMBNAIL_BYTES,
		BROCHURE_PRESET_CATEGORIES,
		BROCHURE_SUPPORTED_FILES_LABEL,
		BROCHURE_THUMBNAIL_ACCEPT,
		BROCHURE_TITLE_MAX_LENGTH,
		getBrochureFileTypeBadge,
		isBrochurePreviewable,
		parseBrochureSkusInput,
		parseBrochureTagsInput,
		validateBrochureFile,
		validateBrochureThumbnailFile,
		type BrochureRecord
	} from '#lib/orders/brochures.ts';
	import { formatAttachmentFileSize } from '#lib/orders/quote-attachments.ts';
	import { formatSydneyDateTime } from '#lib/orders/quote-approval.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import type { PageProps } from './$types';

	const CUSTOM_CATEGORY_VALUE = '__custom__';

	interface ProductSearchMatch {
		id: number;
		sku: string;
		model: string;
	}

	let { data, form }: PageProps = $props();

	let searchQuery = $state('');
	let categoryFilter = $state<string>('all');
	let statusFilter = $state<'active' | 'archived' | 'all'>('active');
	let viewMode = $state<'grid' | 'list'>('grid');

	let editorOpen = $state(false);
	let editorMode = $state<'create' | 'edit'>('create');
	let editingBrochure = $state<BrochureRecord | null>(null);
	let saving = $state(false);
	let editorClientError = $state<string | null>(null);

	let titleInput = $state('');
	let categorySelect = $state<string>(BROCHURE_PRESET_CATEGORIES[0]);
	let customCategoryInput = $state('');
	let brandInput = $state('');
	let descriptionInput = $state('');
	let tagsInput = $state('');
	let linkedSkus = $state<string[]>([]);
	let manualSkuInput = $state('');
	let isActiveInput = $state(true);

	let skuSearchQuery = $state('');
	let skuSearchResults = $state<ProductSearchMatch[]>([]);
	let skuSearching = $state(false);
	let skuSearchTimer: ReturnType<typeof setTimeout> | null = null;

	// File upload state
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let fileUploading = $state(false);
	let fileUploadProgress = $state(0);
	let fileUploadError = $state<string | null>(null);
	let isDraggingFile = $state(false);
	let uploadedFileMeta = $state<{
		path: string;
		name: string;
		contentType: string;
		size: number;
		publicUrl: string;
	} | null>(null);

	// Thumbnail upload state
	let thumbnailInputEl = $state<HTMLInputElement | null>(null);
	let thumbnailUploading = $state(false);
	let thumbnailUploadError = $state<string | null>(null);
	let uploadedThumbnailMeta = $state<{
		path: string;
		publicUrl: string;
	} | null>(null);
	let thumbnailPreviewObjectUrl = $state<string | null>(null);
	let removeExistingThumbnail = $state(false);

	// Track newly uploaded storage paths in this modal session for cleanup if cancelled
	let sessionUploadedPaths = $state<string[]>([]);

	// Preview & delete modals
	let previewBrochure = $state<BrochureRecord | null>(null);
	let brochurePendingDelete = $state<BrochureRecord | null>(null);
	let deleting = $state(false);
	let togglingId = $state<number | null>(null);

	const activeCount = $derived(data.brochures.filter((b) => b.isActive).length);
	const archivedCount = $derived(data.brochures.filter((b) => !b.isActive).length);

	const allCategories = $derived.by(() => {
		const seen = new Set<string>(BROCHURE_PRESET_CATEGORIES);
		const result: string[] = [...BROCHURE_PRESET_CATEGORIES];
		for (const item of data.brochures) {
			const cat = item.category.trim();
			if (cat && !seen.has(cat)) {
				seen.add(cat);
				result.push(cat);
			}
		}
		return result;
	});

	const effectiveCategory = $derived(
		categorySelect === CUSTOM_CATEGORY_VALUE
			? customCategoryInput.trim() || BROCHURE_PRESET_CATEGORIES[0]
			: categorySelect
	);

	const parsedTagsPreview = $derived(parseBrochureTagsInput(tagsInput));
	const serializedLinkedSkus = $derived(linkedSkus.join(', '));

	const displayedThumbnailUrl = $derived.by(() => {
		if (thumbnailPreviewObjectUrl) return thumbnailPreviewObjectUrl;
		if (uploadedThumbnailMeta) return uploadedThumbnailMeta.publicUrl;
		if (!removeExistingThumbnail && editorMode === 'edit' && editingBrochure?.thumbnailUrl) {
			return editingBrochure.thumbnailUrl;
		}
		return null;
	});

	const filteredBrochures = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return data.brochures.filter((item) => {
			if (statusFilter === 'active' && !item.isActive) return false;
			if (statusFilter === 'archived' && item.isActive) return false;
			if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
			if (!q) return true;
			if (item.title.toLowerCase().includes(q)) return true;
			if (item.description.toLowerCase().includes(q)) return true;
			if (item.category.toLowerCase().includes(q)) return true;
			if (item.brand.toLowerCase().includes(q)) return true;
			if (item.fileName.toLowerCase().includes(q)) return true;
			if (item.tags.some((t) => t.toLowerCase().includes(q))) return true;
			if (item.linkedSkus.some((sku) => sku.toLowerCase().includes(q))) return true;
			return false;
		});
	});

	const editorServerError = $derived.by((): string | null => {
		if (
			form &&
			'error' in form &&
			typeof form.error === 'string' &&
			(form.action === 'create' || form.action === 'update')
		) {
			return form.error;
		}
		return null;
	});

	const editorFieldErrors = $derived.by((): Record<string, string> => {
		if (
			form &&
			'fieldErrors' in form &&
			form.fieldErrors &&
			(form.action === 'create' || form.action === 'update')
		) {
			return form.fieldErrors as Record<string, string>;
		}
		return {};
	});

	const pageBannerError = $derived.by((): string | null => {
		if (
			form &&
			'error' in form &&
			typeof form.error === 'string' &&
			form.action !== 'create' &&
			form.action !== 'update'
		) {
			return form.error;
		}
		return null;
	});

	function revokeThumbnailObjectUrl() {
		if (thumbnailPreviewObjectUrl) {
			URL.revokeObjectURL(thumbnailPreviewObjectUrl);
			thumbnailPreviewObjectUrl = null;
		}
	}

	function cleanupPathsFireAndForget(paths: string[]) {
		if (paths.length === 0) return;
		void fetch('/admin/brochures/api/cleanup', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ paths })
		}).catch(() => {});
	}

	onDestroy(() => {
		revokeThumbnailObjectUrl();
		if (skuSearchTimer) clearTimeout(skuSearchTimer);
		if (editorOpen && sessionUploadedPaths.length > 0) {
			cleanupPathsFireAndForget(sessionUploadedPaths);
		}
	});

	function resetEditorState() {
		revokeThumbnailObjectUrl();
		editorClientError = null;
		fileUploading = false;
		fileUploadProgress = 0;
		fileUploadError = null;
		isDraggingFile = false;
		uploadedFileMeta = null;
		thumbnailUploading = false;
		thumbnailUploadError = null;
		uploadedThumbnailMeta = null;
		removeExistingThumbnail = false;
		sessionUploadedPaths = [];
		skuSearchQuery = '';
		skuSearchResults = [];
		manualSkuInput = '';
		if (fileInputEl) fileInputEl.value = '';
		if (thumbnailInputEl) thumbnailInputEl.value = '';
	}

	function openCreateModal() {
		resetEditorState();
		editorMode = 'create';
		editingBrochure = null;
		titleInput = '';
		categorySelect = BROCHURE_PRESET_CATEGORIES[0];
		customCategoryInput = '';
		brandInput = '';
		descriptionInput = '';
		tagsInput = '';
		linkedSkus = [];
		isActiveInput = true;
		editorOpen = true;
	}

	function openEditModal(brochure: BrochureRecord) {
		resetEditorState();
		editorMode = 'edit';
		editingBrochure = brochure;
		titleInput = brochure.title;
		const isPreset = (BROCHURE_PRESET_CATEGORIES as readonly string[]).includes(brochure.category);
		if (isPreset) {
			categorySelect = brochure.category;
			customCategoryInput = '';
		} else {
			categorySelect = CUSTOM_CATEGORY_VALUE;
			customCategoryInput = brochure.category;
		}
		brandInput = brochure.brand;
		descriptionInput = brochure.description;
		tagsInput = brochure.tags.join(', ');
		linkedSkus = [...brochure.linkedSkus];
		isActiveInput = brochure.isActive;
		editorOpen = true;
	}

	function closeEditorModal() {
		if (saving || fileUploading || thumbnailUploading) return;
		if (sessionUploadedPaths.length > 0) {
			cleanupPathsFireAndForget(sessionUploadedPaths);
		}
		resetEditorState();
		editorOpen = false;
	}

	async function uploadViaSignedUrl(params: {
		kind: 'file' | 'thumbnail';
		file: File;
		onProgress?: (pct: number) => void;
	}): Promise<{
		path: string;
		publicUrl: string;
		sanitizedName: string;
		contentType: string;
		fileSize: number;
	}> {
		const { kind, file, onProgress } = params;
		const signRes = await fetch('/admin/brochures/api/upload-url', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				kind,
				fileName: file.name,
				contentType: file.type,
				fileSize: file.size
			})
		});

		const signPayload = (await signRes.json().catch(() => ({}))) as {
			ok?: boolean;
			path?: string;
			signedUrl?: string;
			publicUrl?: string;
			sanitizedName?: string;
			contentType?: string;
			fileSize?: number;
			error?: string;
		};

		if (!signRes.ok || !signPayload.ok || !signPayload.signedUrl || !signPayload.path) {
			throw new Error(signPayload.error || 'Unable to initialize file upload.');
		}

		const uploadBody = new FormData();
		uploadBody.append('cacheControl', '31536000');
		uploadBody.append(
			'',
			new File([file], signPayload.sanitizedName ?? file.name, {
				type: signPayload.contentType ?? file.type
			})
		);

		await new Promise<void>((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			xhr.open('PUT', signPayload.signedUrl!);
			xhr.upload.onprogress = (event) => {
				if (onProgress && event.lengthComputable && event.total > 0) {
					onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
				}
			};
			xhr.onload = () => {
				if (xhr.status >= 200 && xhr.status < 300) {
					if (onProgress) onProgress(100);
					resolve();
				} else {
					let errText = `Upload failed (HTTP ${xhr.status}).`;
					try {
						const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
						if (parsed.message || parsed.error) {
							errText = parsed.message || parsed.error || errText;
						}
					} catch {
						// Ignore non-JSON body
					}
					reject(new Error(errText));
				}
			};
			xhr.onerror = () => reject(new Error('Network error while uploading file to storage.'));
			xhr.send(uploadBody);
		});

		return {
			path: signPayload.path,
			publicUrl: signPayload.publicUrl ?? '',
			sanitizedName: signPayload.sanitizedName ?? file.name,
			contentType: signPayload.contentType ?? file.type,
			fileSize: signPayload.fileSize ?? file.size
		};
	}

	async function handleBrochureFileSelected(file: File) {
		if (fileUploading || saving) return;
		fileUploadError = null;
		editorClientError = null;

		const check = validateBrochureFile({
			name: file.name,
			type: file.type,
			size: file.size
		});
		if (!check.ok) {
			fileUploadError = check.error;
			return;
		}

		const previousSessionFilePath = uploadedFileMeta?.path ?? null;
		fileUploading = true;
		fileUploadProgress = 0;

		try {
			const uploaded = await uploadViaSignedUrl({
				kind: 'file',
				file,
				onProgress: (pct) => {
					fileUploadProgress = pct;
				}
			});

			if (previousSessionFilePath && previousSessionFilePath !== uploaded.path) {
				cleanupPathsFireAndForget([previousSessionFilePath]);
				sessionUploadedPaths = sessionUploadedPaths.filter((p) => p !== previousSessionFilePath);
			}

			sessionUploadedPaths = [...sessionUploadedPaths, uploaded.path];
			uploadedFileMeta = {
				path: uploaded.path,
				name: uploaded.sanitizedName,
				contentType: uploaded.contentType,
				size: uploaded.fileSize,
				publicUrl: uploaded.publicUrl
			};

			if (editorMode === 'create' && !titleInput.trim()) {
				const base = uploaded.sanitizedName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
				if (base) {
					titleInput = base.slice(0, BROCHURE_TITLE_MAX_LENGTH);
				}
			}
		} catch (err) {
			fileUploadError = err instanceof Error ? err.message : 'Failed to upload brochure file.';
		} finally {
			fileUploading = false;
		}
	}

	async function handleThumbnailSelected(file: File) {
		if (thumbnailUploading || saving) return;
		thumbnailUploadError = null;

		const check = validateBrochureThumbnailFile({
			name: file.name,
			type: file.type,
			size: file.size
		});
		if (!check.ok) {
			thumbnailUploadError = check.error;
			return;
		}

		const previousSessionThumbPath = uploadedThumbnailMeta?.path ?? null;
		thumbnailUploading = true;

		try {
			const uploaded = await uploadViaSignedUrl({
				kind: 'thumbnail',
				file
			});

			if (previousSessionThumbPath && previousSessionThumbPath !== uploaded.path) {
				cleanupPathsFireAndForget([previousSessionThumbPath]);
				sessionUploadedPaths = sessionUploadedPaths.filter((p) => p !== previousSessionThumbPath);
			}

			revokeThumbnailObjectUrl();
			thumbnailPreviewObjectUrl = URL.createObjectURL(file);
			sessionUploadedPaths = [...sessionUploadedPaths, uploaded.path];
			uploadedThumbnailMeta = {
				path: uploaded.path,
				publicUrl: uploaded.publicUrl
			};
			removeExistingThumbnail = false;
		} catch (err) {
			thumbnailUploadError =
				err instanceof Error ? err.message : 'Failed to upload cover thumbnail.';
		} finally {
			thumbnailUploading = false;
		}
	}

	function clearSelectedThumbnail() {
		if (uploadedThumbnailMeta?.path) {
			const path = uploadedThumbnailMeta.path;
			cleanupPathsFireAndForget([path]);
			sessionUploadedPaths = sessionUploadedPaths.filter((p) => p !== path);
			uploadedThumbnailMeta = null;
		}
		revokeThumbnailObjectUrl();
		removeExistingThumbnail = true;
		thumbnailUploadError = null;
		if (thumbnailInputEl) thumbnailInputEl.value = '';
	}

	function handleBrochureInputChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) {
			void handleBrochureFileSelected(file);
		}
		input.value = '';
	}

	function handleThumbnailInputChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) {
			void handleThumbnailSelected(file);
		}
		input.value = '';
	}

	function handleFileDrop(event: DragEvent) {
		event.preventDefault();
		isDraggingFile = false;
		if (fileUploading || saving) return;
		const file = event.dataTransfer?.files?.[0];
		if (file) {
			void handleBrochureFileSelected(file);
		}
	}

	function addLinkedSku(rawSku: string) {
		const parsed = parseBrochureSkusInput([...linkedSkus, rawSku]);
		linkedSkus = parsed;
	}

	function removeLinkedSku(sku: string) {
		linkedSkus = linkedSkus.filter((item) => item !== sku);
	}

	function handleAddManualSku() {
		const trimmed = manualSkuInput.trim();
		if (!trimmed) return;
		addLinkedSku(trimmed);
		manualSkuInput = '';
	}

	function handleSkuSearchInput(value: string) {
		skuSearchQuery = value;
		if (skuSearchTimer) clearTimeout(skuSearchTimer);
		const trimmed = value.trim();
		if (!trimmed) {
			skuSearchResults = [];
			skuSearching = false;
			return;
		}

		skuSearching = true;
		skuSearchTimer = setTimeout(async () => {
			try {
				const res = await fetch(`/admin/orders/api/products?q=${encodeURIComponent(trimmed)}&limit=8`);
				const payload = (await res.json().catch(() => ({}))) as {
					products?: ProductSearchMatch[];
				};
				if (res.ok && Array.isArray(payload.products)) {
					skuSearchResults = payload.products;
				}
			} catch {
				// Ignore transient search errors
			} finally {
				skuSearching = false;
			}
		}, 220);
	}

	async function copyBrochureLink(brochure: BrochureRecord) {
		try {
			await navigator.clipboard.writeText(brochure.fileUrl);
			toast.success('Brochure link copied', {
				message: `${brochure.title} link copied to clipboard.`
			});
		} catch {
			toast.error('Copy failed', {
				message: 'Could not access clipboard. Use Download or Open instead.'
			});
		}
	}
</script>

<svelte:head>
	<title>Brochures — Sales Admin</title>
</svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			if (previewBrochure) {
				previewBrochure = null;
			} else if (brochurePendingDelete && !deleting) {
				brochurePendingDelete = null;
			} else if (editorOpen && !saving && !fileUploading && !thumbnailUploading) {
				closeEditorModal();
			}
		}
	}}
/>

<div class="space-y-6">
	<!-- Page Header -->
	<div class="flex flex-wrap items-start justify-between gap-4">
		<div>
			<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Brochures</h1>
			<p class="mt-1 text-sm text-slate-600">
				Manage product catalogues, spec sheets, SDS documents, and flyers to share with customers or include in quote emails.
			</p>
			<div class="mt-2.5 flex flex-wrap items-center gap-2">
				<span class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset">
					{activeCount} Active
				</span>
				<span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300/60 ring-inset">
					{archivedCount} Archived
				</span>
			</div>
		</div>

		<button
			type="button"
			onclick={openCreateModal}
			class="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-slate-800"
		>
			<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
				<path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
			</svg>
			<span>Upload Brochure</span>
		</button>
	</div>

	{#if pageBannerError}
		<div class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
			{pageBannerError}
		</div>
	{/if}

	<!-- Toolbar -->
	<div class="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
		<div class="flex flex-1 flex-wrap items-center gap-2.5">
			<div class="relative min-w-[220px] flex-1">
				<svg
					class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
					stroke-width="2"
					aria-hidden="true"
				>
					<path stroke-linecap="round" stroke-linejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
				</svg>
				<input
					type="search"
					bind:value={searchQuery}
					placeholder="Search title, brand, tag, SKU, or filename..."
					class="block w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
				/>
			</div>

			<select
				bind:value={categoryFilter}
				aria-label="Filter by category"
				class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
			>
				<option value="all">All Categories</option>
				{#each allCategories as cat (cat)}
					<option value={cat}>{cat}</option>
				{/each}
			</select>
		</div>

		<div class="flex flex-wrap items-center justify-between gap-2.5">
			<div class="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
				<button
					type="button"
					onclick={() => (statusFilter = 'active')}
					class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors {statusFilter === 'active'
						? 'bg-white text-slate-900 shadow-2xs'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					Active ({activeCount})
				</button>
				<button
					type="button"
					onclick={() => (statusFilter = 'archived')}
					class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors {statusFilter === 'archived'
						? 'bg-white text-slate-900 shadow-2xs'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					Archived ({archivedCount})
				</button>
				<button
					type="button"
					onclick={() => (statusFilter = 'all')}
					class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors {statusFilter === 'all'
						? 'bg-white text-slate-900 shadow-2xs'
						: 'text-slate-600 hover:text-slate-900'}"
				>
					All ({data.brochures.length})
				</button>
			</div>

			<div class="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="View mode">
				<button
					type="button"
					onclick={() => (viewMode = 'grid')}
					aria-label="Grid view"
					aria-pressed={viewMode === 'grid'}
					class="rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {viewMode === 'grid'
						? 'bg-white text-slate-900 shadow-2xs'
						: 'text-slate-500 hover:text-slate-900'}"
				>
					Grid
				</button>
				<button
					type="button"
					onclick={() => (viewMode = 'list')}
					aria-label="List view"
					aria-pressed={viewMode === 'list'}
					class="rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors {viewMode === 'list'
						? 'bg-white text-slate-900 shadow-2xs'
						: 'text-slate-500 hover:text-slate-900'}"
				>
					List
				</button>
			</div>
		</div>
	</div>

	<!-- Empty State / Brochure Grid or List -->
	{#if filteredBrochures.length === 0}
		<div class="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
			<h2 class="text-base font-semibold text-slate-900">
				{data.brochures.length === 0 ? 'No brochures uploaded yet' : 'No matching brochures found'}
			</h2>
			<p class="mx-auto mt-1 max-w-md text-sm text-slate-500">
				{data.brochures.length === 0
					? 'Upload your first product catalogue, spec sheet, or promotional flyer so sales staff can preview and attach it to customer quotes.'
					: 'Try clearing your search or switching category/status filters.'}
			</p>
			{#if data.brochures.length === 0}
				<button
					type="button"
					onclick={openCreateModal}
					class="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
				>
					Upload Brochure
				</button>
			{/if}
		</div>
	{:else if viewMode === 'grid'}
		<div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
			{#each filteredBrochures as brochure (brochure.id)}
				{@const badge = getBrochureFileTypeBadge(brochure.contentType, brochure.fileName)}
				{@const previewKind = isBrochurePreviewable(brochure.contentType)}
				{@const coverImageUrl =
					brochure.thumbnailUrl || (previewKind === 'image' ? brochure.fileUrl : null)}
				<article class="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs transition-shadow hover:shadow-md {!brochure.isActive ? 'opacity-80' : ''}">
					<!-- Cover Header -->
					<div class="relative flex h-40 items-center justify-center overflow-hidden border-b border-slate-200 bg-slate-100">
						{#if coverImageUrl}
							<img
								src={coverImageUrl}
								alt={brochure.title}
								class="h-full w-full object-cover"
							/>
						{:else}
							<div class="flex flex-col items-center gap-2 text-center">
								<span class="inline-flex h-12 w-12 items-center justify-center rounded-xl border text-sm font-bold shadow-2xs {badge.colorClass}">
									{badge.label}
								</span>
								<span class="max-w-[220px] truncate px-3 text-xs font-medium text-slate-500" title={brochure.fileName}>
									{brochure.fileName}
								</span>
							</div>
						{/if}

						<div class="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
							<span class="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase shadow-2xs {badge.colorClass}">
								{badge.label}
							</span>
							<span class="inline-flex items-center rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
								{brochure.category}
							</span>
						</div>

						{#if !brochure.isActive}
							<span class="absolute top-2.5 right-2.5 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-amber-300">
								Archived
							</span>
						{/if}
					</div>

					<!-- Body -->
					<div class="flex flex-1 flex-col p-4">
						<div class="flex items-start justify-between gap-2">
							<h2 class="line-clamp-2 text-sm font-semibold text-slate-900" title={brochure.title}>
								{brochure.title}
							</h2>
							<span class="shrink-0 text-xs font-medium text-slate-500">
								{formatAttachmentFileSize(brochure.fileSize)}
							</span>
						</div>

						{#if brochure.brand}
							<p class="mt-1 text-xs font-medium text-emerald-700">{brochure.brand}</p>
						{/if}

						{#if brochure.description}
							<p class="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
								{brochure.description}
							</p>
						{/if}

						{#if brochure.linkedSkus.length > 0 || brochure.tags.length > 0}
							<div class="mt-3 flex flex-wrap gap-1.5">
								{#each brochure.linkedSkus.slice(0, 4) as sku (sku)}
									<span class="inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 ring-inset">
										SKU: {sku}
									</span>
								{/each}
								{#if brochure.linkedSkus.length > 4}
									<span class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
										+{brochure.linkedSkus.length - 4} SKUs
									</span>
								{/if}
								{#each brochure.tags.slice(0, 3) as tag (tag)}
									<span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
										#{tag}
									</span>
								{/each}
							</div>
						{/if}

						<div class="mt-auto pt-3 text-[11px] text-slate-400">
							<span>{brochure.uploadedByName || 'Staff'}</span>
							<span> · {formatSydneyDateTime(brochure.updatedAt)}</span>
						</div>
					</div>

					<!-- Footer Actions -->
					<div class="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200 bg-slate-50/70 px-3 py-2.5">
						<div class="flex flex-wrap items-center gap-1">
							{#if previewKind}
								<button
									type="button"
									onclick={() => (previewBrochure = brochure)}
									class="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-slate-900 hover:ring-1 hover:ring-slate-200"
								>
									Preview
								</button>
							{/if}
							<a
								href={brochure.fileUrl}
								download={brochure.fileName}
								target="_blank"
								rel="noopener noreferrer"
								class="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-slate-900 hover:ring-1 hover:ring-slate-200"
							>
								Download
							</a>
							<button
								type="button"
								onclick={() => void copyBrochureLink(brochure)}
								class="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white hover:text-slate-900 hover:ring-1 hover:ring-slate-200"
							>
								Copy Link
							</button>
						</div>

						<div class="flex items-center gap-1">
							<button
								type="button"
								onclick={() => openEditModal(brochure)}
								class="rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
							>
								Edit
							</button>
							<form
								method="POST"
								action="?/toggleActive"
								use:enhance={() => {
									togglingId = brochure.id;
									return async ({ result, update }) => {
										togglingId = null;
										await update();
										if (result.type === 'success') {
											toast.success(brochure.isActive ? 'Brochure archived' : 'Brochure restored');
										}
									};
								}}
							>
								<input type="hidden" name="id" value={brochure.id} />
								<input type="hidden" name="is_active" value={String(!brochure.isActive)} />
								<button
									type="submit"
									disabled={togglingId === brochure.id}
									class="rounded-md px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-50"
								>
									{brochure.isActive ? 'Archive' : 'Restore'}
								</button>
							</form>
							<button
								type="button"
								onclick={() => (brochurePendingDelete = brochure)}
								class="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
							>
								Delete
							</button>
						</div>
					</div>
				</article>
			{/each}
		</div>
	{:else}
		<div class="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
			<div class="overflow-x-auto">
				<table class="min-w-full divide-y divide-slate-200 text-left text-sm">
					<thead class="bg-slate-50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
						<tr>
							<th class="px-4 py-3">Brochure</th>
							<th class="px-4 py-3">Category / Brand</th>
							<th class="px-4 py-3">Linked SKUs &amp; Tags</th>
							<th class="px-4 py-3">Size</th>
							<th class="px-4 py-3 text-right">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-200 bg-white">
						{#each filteredBrochures as brochure (brochure.id)}
							{@const badge = getBrochureFileTypeBadge(brochure.contentType, brochure.fileName)}
							{@const previewKind = isBrochurePreviewable(brochure.contentType)}
							{@const coverImageUrl =
								brochure.thumbnailUrl || (previewKind === 'image' ? brochure.fileUrl : null)}
							<tr class={!brochure.isActive ? 'bg-slate-50/60 opacity-80' : ''}>
								<td class="px-4 py-3">
									<div class="flex items-center gap-3">
										{#if coverImageUrl}
											<img
												src={coverImageUrl}
												alt={brochure.title}
												class="h-11 w-11 shrink-0 rounded-lg border border-slate-200 object-cover"
											/>
										{:else}
											<span class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-[11px] font-bold {badge.colorClass}">
												{badge.label}
											</span>
										{/if}
										<div class="min-w-0">
											<div class="flex items-center gap-2">
												<span class="font-semibold text-slate-900">{brochure.title}</span>
												{#if !brochure.isActive}
													<span class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
														Archived
													</span>
												{/if}
											</div>
											<div class="truncate text-xs text-slate-500" title={brochure.fileName}>
												{brochure.fileName}
											</div>
										</div>
									</div>
								</td>
								<td class="px-4 py-3 text-xs">
									<div class="font-medium text-slate-800">{brochure.category}</div>
									{#if brochure.brand}
										<div class="text-emerald-700">{brochure.brand}</div>
									{/if}
								</td>
								<td class="px-4 py-3">
									<div class="flex max-w-xs flex-wrap gap-1">
										{#each brochure.linkedSkus.slice(0, 3) as sku (sku)}
											<span class="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
												{sku}
											</span>
										{/each}
										{#each brochure.tags.slice(0, 3) as tag (tag)}
											<span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
												#{tag}
											</span>
										{/each}
									</div>
								</td>
								<td class="px-4 py-3 text-xs whitespace-nowrap text-slate-600">
									{formatAttachmentFileSize(brochure.fileSize)}
								</td>
								<td class="px-4 py-3 text-right whitespace-nowrap">
									<div class="inline-flex flex-wrap items-center justify-end gap-1.5 text-xs">
										{#if previewKind}
											<button
												type="button"
												onclick={() => (previewBrochure = brochure)}
												class="font-medium text-slate-700 hover:underline"
											>
												Preview
											</button>
										{/if}
										<a
											href={brochure.fileUrl}
											download={brochure.fileName}
											target="_blank"
											rel="noopener noreferrer"
											class="font-medium text-slate-700 hover:underline"
										>
											Download
										</a>
										<button
											type="button"
											onclick={() => void copyBrochureLink(brochure)}
											class="font-medium text-slate-700 hover:underline"
										>
											Copy Link
										</button>
										<button
											type="button"
											onclick={() => openEditModal(brochure)}
											class="font-medium text-indigo-700 hover:underline"
										>
											Edit
										</button>
										<button
											type="button"
											onclick={() => (brochurePendingDelete = brochure)}
											class="font-medium text-red-700 hover:underline"
										>
											Delete
										</button>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	{/if}
</div>

<!-- Create / Edit Brochure Modal -->
{#if editorOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close brochure modal"
			onclick={closeEditorModal}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="brochure-editor-title"
			class="relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
		>
			<div class="flex items-center justify-between border-b border-slate-200 px-6 py-4">
				<div>
					<h2 id="brochure-editor-title" class="text-lg font-semibold text-slate-900">
						{editorMode === 'create' ? 'Upload New Brochure' : `Edit "${editingBrochure?.title ?? 'Brochure'}"`}
					</h2>
					<p class="mt-0.5 text-xs text-slate-500">
						{BROCHURE_SUPPORTED_FILES_LABEL} · Max {formatAttachmentFileSize(BROCHURE_MAX_FILE_BYTES)}.
					</p>
				</div>
				<button
					type="button"
					onclick={closeEditorModal}
					disabled={saving || fileUploading || thumbnailUploading}
					aria-label="Close"
					class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
				>
					&times;
				</button>
			</div>

			<form
				method="POST"
				action={editorMode === 'create' ? '?/create' : '?/update'}
				class="flex flex-1 flex-col overflow-hidden"
				use:enhance={({ cancel }) => {
					editorClientError = null;
					if (fileUploading || thumbnailUploading) {
						editorClientError = 'Please wait for file uploads to finish before saving.';
						cancel();
						return;
					}
					if (editorMode === 'create' && !uploadedFileMeta) {
						editorClientError = 'Please upload a brochure file before saving.';
						cancel();
						return;
					}
					if (!titleInput.trim()) {
						editorClientError = 'Brochure title is required.';
						cancel();
						return;
					}
					saving = true;
					return async ({ result, update }) => {
						saving = false;
						if (result.type === 'success') {
							sessionUploadedPaths = [];
							resetEditorState();
							editorOpen = false;
							await update();
							const msg =
								result.data &&
								typeof result.data === 'object' &&
								'message' in result.data &&
								typeof result.data.message === 'string'
									? result.data.message
									: 'Brochure saved.';
							toast.success(msg);
							return;
						}
						await update({ reset: false });
					};
				}}
			>
				{#if editorMode === 'edit' && editingBrochure}
					<input type="hidden" name="id" value={editingBrochure.id} />
				{/if}
				<input type="hidden" name="file_path" value={uploadedFileMeta?.path ?? ''} />
				<input type="hidden" name="file_name" value={uploadedFileMeta?.name ?? ''} />
				<input type="hidden" name="content_type" value={uploadedFileMeta?.contentType ?? ''} />
				<input type="hidden" name="file_size" value={uploadedFileMeta ? String(uploadedFileMeta.size) : ''} />
				<input type="hidden" name="thumbnail_path" value={uploadedThumbnailMeta?.path ?? ''} />
				<input type="hidden" name="remove_thumbnail" value={String(removeExistingThumbnail)} />
				<input type="hidden" name="category" value={effectiveCategory} />
				<input type="hidden" name="linked_skus" value={serializedLinkedSkus} />
				<input type="hidden" name="is_active" value={String(isActiveInput)} />

				<div class="flex-1 space-y-5 overflow-y-auto px-6 py-5">
					{#if editorClientError || editorServerError}
						<div class="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800" role="alert">
							{editorClientError ?? editorServerError}
						</div>
					{/if}

					<!-- Primary Brochure File Upload -->
					<div>
						<label for="brochure-file-input" class="block text-xs font-semibold text-slate-700">
							Brochure File {#if editorMode === 'create'}<span class="text-red-600">*</span>{:else}<span class="font-normal text-slate-400">(optional — upload to replace current file)</span>{/if}
						</label>

						<input
							id="brochure-file-input"
							bind:this={fileInputEl}
							type="file"
							accept={BROCHURE_FILE_ACCEPT}
							disabled={fileUploading || saving}
							onchange={handleBrochureInputChange}
							class="sr-only"
						/>

						<button
							type="button"
							disabled={fileUploading || saving}
							onclick={() => fileInputEl?.click()}
							ondragover={(e) => {
								e.preventDefault();
								if (!fileUploading && !saving) isDraggingFile = true;
							}}
							ondragleave={() => (isDraggingFile = false)}
							ondrop={handleFileDrop}
							class="mt-1.5 flex w-full flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60 {isDraggingFile
								? 'border-emerald-500 bg-emerald-50/70'
								: 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'}"
						>
							<span class="text-xs font-semibold text-slate-800">
								{fileUploading
									? `Uploading... ${fileUploadProgress}%`
									: uploadedFileMeta
										? `Uploaded: ${uploadedFileMeta.name} (${formatAttachmentFileSize(uploadedFileMeta.size)}) — click to replace`
										: editorMode === 'edit' && editingBrochure
											? `Current file: ${editingBrochure.fileName} (${formatAttachmentFileSize(editingBrochure.fileSize)}) — click or drop to replace`
											: 'Click to choose brochure file or drag and drop'}
							</span>
							<span class="mt-1 text-[11px] text-slate-500">
								Max {formatAttachmentFileSize(BROCHURE_MAX_FILE_BYTES)} · Direct encrypted upload
							</span>
						</button>

						{#if fileUploading}
							<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
								<div
									class="h-full rounded-full bg-emerald-600 transition-all"
									style={`width: ${fileUploadProgress}%`}
								></div>
							</div>
						{/if}

						{#if fileUploadError || editorFieldErrors.file}
							<p class="mt-1 text-xs text-red-600">
								{fileUploadError ?? editorFieldErrors.file}
							</p>
						{/if}
					</div>

					<!-- Metadata Fields -->
					<div class="grid gap-4 sm:grid-cols-2">
						<div class="sm:col-span-2">
							<label for="brochure-title" class="block text-xs font-semibold text-slate-700">
								Title <span class="text-red-600">*</span>
							</label>
							<input
								id="brochure-title"
								name="title"
								type="text"
								required
								maxlength={BROCHURE_TITLE_MAX_LENGTH}
								bind:value={titleInput}
								disabled={saving}
								placeholder="e.g. Nilfisk Scrubber Range Catalogue 2026"
								class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
							{#if editorFieldErrors.title}
								<p class="mt-1 text-xs text-red-600">{editorFieldErrors.title}</p>
							{/if}
						</div>

						<div>
							<label for="brochure-category-select" class="block text-xs font-semibold text-slate-700">
								Category
							</label>
							<select
								id="brochure-category-select"
								bind:value={categorySelect}
								disabled={saving}
								class="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							>
								{#each BROCHURE_PRESET_CATEGORIES as cat (cat)}
									<option value={cat}>{cat}</option>
								{/each}
								<option value={CUSTOM_CATEGORY_VALUE}>Custom category...</option>
							</select>
							{#if categorySelect === CUSTOM_CATEGORY_VALUE}
								<input
									type="text"
									maxlength={BROCHURE_CATEGORY_MAX_LENGTH}
									bind:value={customCategoryInput}
									disabled={saving}
									placeholder="Enter custom category"
									class="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
								/>
							{/if}
						</div>

						<div>
							<label for="brochure-brand" class="block text-xs font-semibold text-slate-700">
								Brand / Supplier <span class="font-normal text-slate-400">(optional)</span>
							</label>
							<input
								id="brochure-brand"
								name="brand"
								type="text"
								maxlength={BROCHURE_BRAND_MAX_LENGTH}
								bind:value={brandInput}
								disabled={saving}
								placeholder="e.g. Nilfisk, RapidClean, Oates"
								class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
						</div>

						<div class="sm:col-span-2">
							<label for="brochure-description" class="block text-xs font-semibold text-slate-700">
								Description <span class="font-normal text-slate-400">(optional)</span>
							</label>
							<textarea
								id="brochure-description"
								name="description"
								rows="2"
								maxlength={BROCHURE_DESCRIPTION_MAX_LENGTH}
								bind:value={descriptionInput}
								disabled={saving}
								placeholder="Brief summary of products or specifications covered..."
								class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							></textarea>
						</div>

						<div class="sm:col-span-2">
							<label for="brochure-tags" class="block text-xs font-semibold text-slate-700">
								Tags <span class="font-normal text-slate-400">(comma-separated, optional)</span>
							</label>
							<input
								id="brochure-tags"
								name="tags"
								type="text"
								bind:value={tagsInput}
								disabled={saving}
								placeholder="e.g. floor care, battery, 2026 promo"
								class="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
							/>
							{#if parsedTagsPreview.length > 0}
								<div class="mt-1.5 flex flex-wrap gap-1.5">
									{#each parsedTagsPreview as tag (tag)}
										<span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
											#{tag}
										</span>
									{/each}
								</div>
							{/if}
						</div>
					</div>

					<!-- Linked Product SKUs -->
					<div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
						<div class="text-xs font-semibold text-slate-800">
							Linked Product SKUs <span class="font-normal text-slate-500">(auto-suggests this brochure on matching quotes)</span>
						</div>

						<div class="mt-2 grid gap-2 sm:grid-cols-2">
							<div class="relative">
								<input
									type="text"
									value={skuSearchQuery}
									oninput={(e) => handleSkuSearchInput(e.currentTarget.value)}
									disabled={saving}
									placeholder="Search catalog by SKU or name..."
									class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
								/>
								{#if skuSearching}
									<div class="mt-1 text-[11px] text-slate-500">Searching products...</div>
								{:else if skuSearchResults.length > 0}
									<ul class="mt-1 max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100 shadow-sm">
										{#each skuSearchResults as prod (prod.id)}
											{@const alreadyAdded = linkedSkus.includes(prod.sku.toUpperCase())}
											<li>
												<button
													type="button"
													disabled={alreadyAdded}
													onclick={() => {
														addLinkedSku(prod.sku);
														skuSearchQuery = '';
														skuSearchResults = [];
													}}
													class="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-slate-50 disabled:opacity-50"
												>
													<span class="min-w-0 truncate">
														<span class="font-mono font-semibold text-slate-900">{prod.sku}</span>
														<span class="ml-1.5 text-slate-600">{prod.model}</span>
													</span>
													<span class="shrink-0 text-[11px] font-medium text-emerald-700">
														{alreadyAdded ? 'Added' : '+ Link'}
													</span>
												</button>
											</li>
										{/each}
									</ul>
								{/if}
							</div>

							<div class="flex gap-1.5">
								<input
									type="text"
									bind:value={manualSkuInput}
									disabled={saving}
									onkeydown={(e) => {
										if (e.key === 'Enter') {
											e.preventDefault();
											handleAddManualSku();
										}
									}}
									placeholder="Or type SKU and click Add"
									class="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
								/>
								<button
									type="button"
									disabled={saving || !manualSkuInput.trim()}
									onclick={handleAddManualSku}
									class="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
								>
									Add
								</button>
							</div>
						</div>

						{#if linkedSkus.length > 0}
							<div class="mt-2.5 flex flex-wrap gap-1.5">
								{#each linkedSkus as sku (sku)}
									<span class="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-800">
										<span>{sku}</span>
										<button
											type="button"
											aria-label={`Remove SKU ${sku}`}
											onclick={() => removeLinkedSku(sku)}
											class="text-slate-400 hover:text-red-600"
										>
											&times;
										</button>
									</span>
								{/each}
							</div>
						{/if}
					</div>

					<!-- Optional Cover Thumbnail -->
					<div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
						<div class="flex items-center gap-3">
							{#if displayedThumbnailUrl}
								<img
									src={displayedThumbnailUrl}
									alt="Cover thumbnail preview"
									class="h-12 w-12 rounded-lg border border-slate-200 object-cover"
								/>
							{:else}
								<div class="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-[10px] font-semibold text-slate-400 uppercase">
									Cover
								</div>
							{/if}
							<div>
								<div class="text-xs font-semibold text-slate-800">
									Custom Cover Thumbnail <span class="font-normal text-slate-400">(optional)</span>
								</div>
								<div class="text-[11px] text-slate-500">
									JPG, PNG, or WebP · Max {formatAttachmentFileSize(BROCHURE_MAX_THUMBNAIL_BYTES)}
								</div>
								{#if thumbnailUploadError}
									<div class="mt-0.5 text-[11px] text-red-600">{thumbnailUploadError}</div>
								{/if}
							</div>
						</div>

						<div class="flex items-center gap-2">
							<input
								bind:this={thumbnailInputEl}
								type="file"
								accept={BROCHURE_THUMBNAIL_ACCEPT}
								disabled={thumbnailUploading || saving}
								onchange={handleThumbnailInputChange}
								class="sr-only"
							/>
							<button
								type="button"
								disabled={thumbnailUploading || saving}
								onclick={() => thumbnailInputEl?.click()}
								class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
							>
								{thumbnailUploading ? 'Uploading...' : displayedThumbnailUrl ? 'Replace' : 'Upload Cover'}
							</button>
							{#if displayedThumbnailUrl}
								<button
									type="button"
									disabled={thumbnailUploading || saving}
									onclick={clearSelectedThumbnail}
									class="rounded-lg px-2 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
								>
									Remove
								</button>
							{/if}
						</div>
					</div>

					<label class="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700 select-none">
						<input
							type="checkbox"
							bind:checked={isActiveInput}
							disabled={saving}
							class="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
						/>
						<span>Active (available in Send Quote to Customer picker)</span>
					</label>
				</div>

				<div class="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-6 py-3.5">
					<button
						type="button"
						disabled={saving || fileUploading || thumbnailUploading}
						onclick={closeEditorModal}
						class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={saving || fileUploading || thumbnailUploading}
						class="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
					>
						{saving
							? 'Saving...'
							: editorMode === 'create'
								? 'Save Brochure'
								: 'Save Changes'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- In-Page Preview Modal -->
{#if previewBrochure}
	{@const previewKind = isBrochurePreviewable(previewBrochure.contentType)}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close brochure preview"
			onclick={() => (previewBrochure = null)}
			class="fixed inset-0 bg-slate-900/60 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="brochure-preview-title"
			class="relative z-10 flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
		>
			<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
				<div class="min-w-0">
					<h2 id="brochure-preview-title" class="truncate text-base font-semibold text-slate-900">
						{previewBrochure.title}
					</h2>
					<p class="truncate text-xs text-slate-500">
						{previewBrochure.fileName} · {formatAttachmentFileSize(previewBrochure.fileSize)}
					</p>
				</div>

				<div class="flex items-center gap-2">
					<a
						href={previewBrochure.fileUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
					>
						Open in New Tab
					</a>
					<a
						href={previewBrochure.fileUrl}
						download={previewBrochure.fileName}
						target="_blank"
						rel="noopener noreferrer"
						class="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
					>
						Download
					</a>
					<button
						type="button"
						onclick={() => (previewBrochure = null)}
						aria-label="Close preview"
						class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
					>
						&times;
					</button>
				</div>
			</div>

			<div class="flex-1 overflow-auto bg-slate-100 p-4">
				{#if previewKind === 'pdf'}
					<iframe
						src={previewBrochure.fileUrl}
						title={previewBrochure.title}
						class="h-[72vh] w-full rounded-lg border border-slate-200 bg-white"
					></iframe>
				{:else if previewKind === 'image'}
					<div class="flex min-h-[50vh] items-center justify-center">
						<img
							src={previewBrochure.fileUrl}
							alt={previewBrochure.title}
							class="max-h-[72vh] max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-xs"
						/>
					</div>
				{:else}
					<div class="py-12 text-center text-sm text-slate-600">
						Inline preview is not available for this file type. Use Download or Open in New Tab above.
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<!-- Delete Confirmation Modal -->
{#if brochurePendingDelete}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			aria-label="Close delete confirmation"
			onclick={() => {
				if (!deleting) brochurePendingDelete = null;
			}}
			class="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="delete-brochure-title"
			class="relative z-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="delete-brochure-title" class="text-lg font-semibold text-slate-900">
				Delete Brochure
			</h2>
			<p class="mt-2 text-sm text-slate-600">
				Are you sure you want to permanently delete{' '}
				<span class="font-semibold text-slate-900">{brochurePendingDelete.title}</span>?
				This removes the stored file and cannot be undone.
			</p>

			<form
				method="POST"
				action="?/delete"
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={() => {
					deleting = true;
					const deletedTitle = brochurePendingDelete?.title ?? 'Brochure';
					return async ({ result, update }) => {
						deleting = false;
						brochurePendingDelete = null;
						await update();
						if (result.type === 'success') {
							toast.success(`Deleted "${deletedTitle}"`);
						} else if (result.type === 'failure') {
							const errMsg =
								result.data &&
								typeof result.data === 'object' &&
								'error' in result.data &&
								typeof result.data.error === 'string'
									? result.data.error
									: 'Could not delete brochure.';
							toast.error('Delete failed', { message: errMsg });
						}
					};
				}}
			>
				<input type="hidden" name="id" value={brochurePendingDelete.id} />
				<button
					type="button"
					disabled={deleting}
					onclick={() => (brochurePendingDelete = null)}
					class="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
				>
					Cancel
				</button>
				<button
					type="submit"
					disabled={deleting}
					class="min-h-10 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
				>
					{deleting ? 'Deleting...' : 'Delete Brochure'}
				</button>
			</form>
		</div>
	</div>
{/if}
