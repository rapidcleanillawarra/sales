<script lang="ts">
	import { enhance } from '$app/forms';
	import {
		COMPANY_LOGO_ACCEPT,
		COMPANY_PROFILE_FIELD_LIMITS,
		getCompanyInitials,
		isShortCompanyName,
		validateCompanyLogoFile
	} from '#lib/company-profile.ts';
	import { AU_STATE_OPTIONS, COUNTRY_OPTIONS } from '#lib/customers/constants.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let uploadingLogo = $state(false);
	let removingLogo = $state(false);
	let savingDetails = $state(false);
	let isDragging = $state(false);
	let selectedFile = $state<File | null>(null);
	let localPreviewUrl = $state<string | null>(null);
	let clientLogoError = $state<string | null>(null);
	let fileInputEl = $state<HTMLInputElement | null>(null);

	$effect(() => {
		const file = selectedFile;
		if (!file) {
			localPreviewUrl = null;
			return;
		}
		const url = URL.createObjectURL(file);
		localPreviewUrl = url;
		return () => {
			URL.revokeObjectURL(url);
		};
	});

	const detailValues = $derived(
		form?.action === 'saveDetails' && 'values' in form && form.values
			? form.values
			: data.profile
	);

	const fieldErrors = $derived<Record<string, string>>(
		form?.action === 'saveDetails' && 'fieldErrors' in form && form.fieldErrors
			? form.fieldErrors
			: {}
	);

	const countryOptions = $derived(
		COUNTRY_OPTIONS.includes(detailValues.country as (typeof COUNTRY_OPTIONS)[number])
			? [...COUNTRY_OPTIONS]
			: [detailValues.country, ...COUNTRY_OPTIONS]
	);

	const activeLogoUrl = $derived(localPreviewUrl ?? data.profile.logoUrl);
	const displayCompanyName = $derived(detailValues.companyName.trim() || 'Sales Admin');
	const displayInitials = $derived(getCompanyInitials(detailValues.companyName, 'SA'));
	const showShortNamePreview = $derived(isShortCompanyName(detailValues.companyName));

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function clearSelectedLogo() {
		selectedFile = null;
		clientLogoError = null;
		if (fileInputEl) {
			fileInputEl.value = '';
		}
	}

	function applySelectedFile(file: File | null, syncInput: boolean) {
		if (!file) {
			clearSelectedLogo();
			return;
		}

		const validation = validateCompanyLogoFile({
			type: file.type,
			size: file.size,
			name: file.name
		});

		if (!validation.ok) {
			selectedFile = null;
			clientLogoError = validation.error;
			if (fileInputEl) {
				fileInputEl.value = '';
			}
			return;
		}

		clientLogoError = null;
		selectedFile = file;

		if (syncInput && fileInputEl && typeof DataTransfer !== 'undefined') {
			try {
				const transfer = new DataTransfer();
				transfer.items.add(file);
				fileInputEl.files = transfer.files;
			} catch {
				// Ignore browsers that block programmatic FileList assignment
			}
		}
	}

	function handleFileInputChange(event: Event) {
		const target = event.currentTarget as HTMLInputElement;
		const file = target.files?.[0] ?? null;
		applySelectedFile(file, false);
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		isDragging = false;
		const file = event.dataTransfer?.files?.[0] ?? null;
		applySelectedFile(file, true);
	}
</script>

<svelte:head>
	<title>Company Profile — Settings — Sales Admin</title>
</svelte:head>

<div class="space-y-6">
	<div>
		<p class="text-xs font-semibold tracking-wider text-slate-500 uppercase">Settings</p>
		<h1 class="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
			Company Profile
		</h1>
		<p class="mt-1 text-sm text-slate-600">
			Upload your company logo for the admin sidebar and header, and maintain your business identity
			and contact details.
		</p>
	</div>

	{#if data.loadError}
		<div class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700" role="alert">
			<p class="font-semibold">Failed to load company profile</p>
			<p class="mt-1">{data.loadError}</p>
		</div>
	{/if}

	<!-- Card 1: Company Logo -->
	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
			<div>
				<h2 class="text-base font-semibold text-slate-900">Company Logo</h2>
				<p class="mt-0.5 text-xs text-slate-500">
					PNG, JPG, WebP, or SVG up to 2 MB. Displayed in the admin sidebar and mobile header.
				</p>
			</div>

			{#if data.profile.logoUrl}
				<span
					class="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
				>
					Uploaded
				</span>
			{:else}
				<span
					class="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-700 ring-1 ring-amber-600/20 ring-inset"
				>
					Not set
				</span>
			{/if}
		</div>

		{#if form?.action === 'uploadLogo' && form.uploadSuccess}
			<div
				class="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
				role="status"
			>
				<p class="font-semibold">Company logo updated</p>
				<p class="mt-0.5 text-emerald-800">
					Your new logo is now active across the admin workspace.
				</p>
			</div>
		{:else if form?.action === 'uploadLogo' && form.uploadError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Logo upload failed</p>
				<p class="mt-0.5">{form.uploadError}</p>
			</div>
		{:else if form?.action === 'removeLogo' && form.removeSuccess}
			<div
				class="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
				role="status"
			>
				<p class="font-semibold">Company logo removed</p>
				<p class="mt-0.5 text-emerald-800">
					The admin header now shows your company initials until a new logo is uploaded.
				</p>
			</div>
		{:else if form?.action === 'removeLogo' && form.removeError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Could not remove logo</p>
				<p class="mt-0.5">{form.removeError}</p>
			</div>
		{/if}

		{#if clientLogoError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Invalid logo file</p>
				<p class="mt-0.5">{clientLogoError}</p>
			</div>
		{/if}

		<div class="mt-5 grid gap-5 lg:grid-cols-12">
			<!-- Current / Staged Logo Preview -->
			<div class="space-y-3 lg:col-span-5">
				<p class="text-xs font-semibold tracking-wide text-slate-500 uppercase">
					{localPreviewUrl ? 'Staged Preview' : 'Current Logo'}
				</p>

				<div
					class="flex min-h-32 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-4"
				>
					{#if activeLogoUrl}
						<img
							src={activeLogoUrl}
							alt={displayCompanyName}
							class="max-h-16 max-w-full object-contain"
						/>
					{:else}
						<div class="flex flex-col items-center gap-2 text-center">
							<span
								class="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white"
							>
								{displayInitials}
							</span>
							<span class="text-xs text-slate-500">No logo uploaded yet</span>
						</div>
					{/if}
				</div>

				<div class="rounded-lg border border-slate-200 bg-white p-3">
					<p class="text-[11px] font-medium tracking-wide text-slate-400 uppercase">
						Sidebar Header Preview
					</p>
					<div class="mt-2 flex items-center justify-between gap-3">
						<!-- Expanded sidebar mock -->
						<div
							class="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900"
						>
							{#if activeLogoUrl}
								<img
									src={activeLogoUrl}
									alt={showShortNamePreview ? '' : displayCompanyName}
									class={showShortNamePreview
										? 'max-h-7 max-w-[76px] shrink-0 object-contain'
										: 'max-h-7 max-w-full object-contain'}
								/>
								{#if showShortNamePreview}
									<span class="truncate">{displayCompanyName}</span>
								{/if}
							{:else}
								<span
									class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
								>
									{displayInitials}
								</span>
								<span class="truncate">{displayCompanyName}</span>
							{/if}
						</div>

						<!-- Collapsed sidebar mock -->
						<div
							class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5"
							title="Collapsed sidebar preview"
						>
							{#if activeLogoUrl}
								<img
									src={activeLogoUrl}
									alt={displayCompanyName}
									class="h-full w-full object-contain"
								/>
							{:else}
								<span
									class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white"
								>
									{displayInitials}
								</span>
							{/if}
						</div>
					</div>
				</div>
			</div>

			<!-- Upload Dropzone & Actions -->
			<div class="flex flex-col justify-between gap-4 lg:col-span-7">
				<form
					method="POST"
					action="?/uploadLogo"
					enctype="multipart/form-data"
					class="flex flex-1 flex-col justify-between gap-4"
					use:enhance={() => {
						uploadingLogo = true;
						return async ({ result, update }) => {
							uploadingLogo = false;
							if (result.type === 'success') {
								clearSelectedLogo();
							}
							await update();
						};
					}}
				>
					<div>
						<label for="company_logo" class="block text-sm font-medium text-slate-700">
							{data.profile.logoUrl ? 'Replace Logo' : 'Upload Logo'}
						</label>

						<div
							role="region"
							aria-label="Company logo file dropzone"
							ondragover={(e) => {
								e.preventDefault();
								isDragging = true;
							}}
							ondragleave={() => (isDragging = false)}
							ondrop={handleDrop}
							class="mt-1.5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors {isDragging
								? 'border-slate-900 bg-slate-100'
								: 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'}"
						>
							<svg
								class="h-8 w-8 text-slate-400"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.6"
								aria-hidden="true"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
								/>
							</svg>

							<p class="mt-2 text-sm text-slate-700">
								<label
									for="company_logo"
									class="cursor-pointer font-semibold text-slate-900 underline decoration-slate-400 underline-offset-2 hover:decoration-slate-900"
								>
									Choose a file
								</label>
								{' '}or drag and drop it here
							</p>
							<p class="mt-1 text-xs text-slate-500">
								PNG, JPG, WebP, or SVG — max 2 MB
							</p>

							<input
								bind:this={fileInputEl}
								id="company_logo"
								name="company_logo"
								type="file"
								accept={COMPANY_LOGO_ACCEPT}
								onchange={handleFileInputChange}
								class="sr-only"
							/>

							{#if selectedFile}
								<div
									class="mt-3 inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-2xs"
								>
									<span class="truncate font-medium">{selectedFile.name}</span>
									<span class="shrink-0 text-slate-400">({formatBytes(selectedFile.size)})</span>
								</div>
							{/if}
						</div>
					</div>

					<div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
						<div class="flex flex-wrap items-center gap-2">
							{#if selectedFile}
								<button
									type="button"
									onclick={clearSelectedLogo}
									disabled={uploadingLogo}
									class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
								>
									Clear Selection
								</button>
							{/if}
						</div>

						<button
							type="submit"
							disabled={!selectedFile || uploadingLogo}
							class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
						>
							{uploadingLogo
								? 'Uploading...'
								: data.profile.logoUrl
									? 'Replace Logo'
									: 'Upload Logo'}
						</button>
					</div>
				</form>

				{#if data.profile.logoUrl}
					<form
						method="POST"
						action="?/removeLogo"
						class="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5"
						use:enhance={() => {
							removingLogo = true;
							return async ({ result, update }) => {
								removingLogo = false;
								if (result.type === 'success') {
									clearSelectedLogo();
								}
								await update();
							};
						}}
					>
						<p class="text-xs text-slate-600">
							Remove the current logo and revert to company initials.
						</p>
						<button
							type="submit"
							disabled={removingLogo || uploadingLogo}
							class="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
						>
							{removingLogo ? 'Removing...' : 'Remove Logo'}
						</button>
					</form>
				{/if}
			</div>
		</div>
	</div>

	<!-- Card 2: Company Details -->
	<div class="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
		<div class="border-b border-slate-200 pb-4">
			<h2 class="text-base font-semibold text-slate-900">Company Details</h2>
			<p class="mt-0.5 text-xs text-slate-500">
				Business name, registration, contact details, and registered address.
			</p>
		</div>

		{#if form?.action === 'saveDetails' && form.saveSuccess}
			<div
				class="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900"
				role="status"
			>
				<p class="font-semibold">Company details saved</p>
				<p class="mt-0.5 text-emerald-800">
					Your company profile has been updated.
				</p>
			</div>
		{:else if form?.action === 'saveDetails' && form.saveError}
			<div
				class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700"
				role="alert"
			>
				<p class="font-semibold">Could not save company details</p>
				<p class="mt-0.5">{form.saveError}</p>
			</div>
		{/if}

		<form
			method="POST"
			action="?/saveDetails"
			class="mt-5 space-y-6"
			use:enhance={() => {
				savingDetails = true;
				return async ({ update }) => {
					savingDetails = false;
					await update();
				};
			}}
		>
			<div class="grid gap-4 sm:grid-cols-2">
				<div>
					<label for="company_name" class="block text-sm font-medium text-slate-700">
						Company Name
					</label>
					<input
						id="company_name"
						name="company_name"
						type="text"
						maxlength={COMPANY_PROFILE_FIELD_LIMITS.companyName}
						value={detailValues.companyName}
						placeholder="Rapid Clean Illawarra"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if fieldErrors.companyName}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.companyName}</p>
					{/if}
				</div>

				<div>
					<label for="abn_acn" class="block text-sm font-medium text-slate-700">
						ABN / ACN
					</label>
					<input
						id="abn_acn"
						name="abn_acn"
						type="text"
						maxlength={COMPANY_PROFILE_FIELD_LIMITS.abnAcn}
						value={detailValues.abnAcn}
						placeholder="12 345 678 901"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if fieldErrors.abnAcn}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.abnAcn}</p>
					{/if}
				</div>

				<div>
					<label for="phone" class="block text-sm font-medium text-slate-700">
						Phone
					</label>
					<input
						id="phone"
						name="phone"
						type="tel"
						maxlength={COMPANY_PROFILE_FIELD_LIMITS.phone}
						value={detailValues.phone}
						placeholder="(02) 4200 0000"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if fieldErrors.phone}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.phone}</p>
					{/if}
				</div>

				<div>
					<label for="email" class="block text-sm font-medium text-slate-700">
						Email
					</label>
					<input
						id="email"
						name="email"
						type="email"
						maxlength={COMPANY_PROFILE_FIELD_LIMITS.email}
						value={detailValues.email}
						placeholder="sales@company.com.au"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if fieldErrors.email}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.email}</p>
					{/if}
				</div>

				<div class="sm:col-span-2">
					<label for="website" class="block text-sm font-medium text-slate-700">
						Website
					</label>
					<input
						id="website"
						name="website"
						type="text"
						inputmode="url"
						maxlength={COMPANY_PROFILE_FIELD_LIMITS.website}
						value={detailValues.website}
						placeholder="https://www.company.com.au"
						class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
					/>
					{#if fieldErrors.website}
						<p class="mt-1 text-xs text-red-600">{fieldErrors.website}</p>
					{/if}
				</div>
			</div>

			<div class="border-t border-slate-200 pt-5">
				<h3 class="text-sm font-semibold text-slate-900">Business Address</h3>
				<div class="mt-4 grid gap-4 sm:grid-cols-2">
					<div class="sm:col-span-2">
						<label for="street_address" class="block text-sm font-medium text-slate-700">
							Street Address
						</label>
						<input
							id="street_address"
							name="street_address"
							type="text"
							maxlength={COMPANY_PROFILE_FIELD_LIMITS.streetAddress}
							value={detailValues.streetAddress}
							placeholder="123 Princes Highway"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						{#if fieldErrors.streetAddress}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.streetAddress}</p>
						{/if}
					</div>

					<div class="sm:col-span-2">
						<label for="street_address_2" class="block text-sm font-medium text-slate-700">
							Street Address 2 <span class="font-normal text-slate-400">(optional)</span>
						</label>
						<input
							id="street_address_2"
							name="street_address_2"
							type="text"
							maxlength={COMPANY_PROFILE_FIELD_LIMITS.streetAddress2}
							value={detailValues.streetAddress2}
							placeholder="Suite, unit, building, etc."
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						{#if fieldErrors.streetAddress2}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.streetAddress2}</p>
						{/if}
					</div>

					<div>
						<label for="suburb_city" class="block text-sm font-medium text-slate-700">
							Suburb / City
						</label>
						<input
							id="suburb_city"
							name="suburb_city"
							type="text"
							maxlength={COMPANY_PROFILE_FIELD_LIMITS.suburbCity}
							value={detailValues.suburbCity}
							placeholder="Wollongong"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						{#if fieldErrors.suburbCity}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.suburbCity}</p>
						{/if}
					</div>

					<div>
						<label for="state" class="block text-sm font-medium text-slate-700">
							State
						</label>
						<input
							id="state"
							name="state"
							type="text"
							list="company-au-states"
							maxlength={COMPANY_PROFILE_FIELD_LIMITS.state}
							value={detailValues.state}
							placeholder="NSW"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						<datalist id="company-au-states">
							{#each AU_STATE_OPTIONS as stateCode (stateCode)}
								<option value={stateCode}></option>
							{/each}
						</datalist>
						{#if fieldErrors.state}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.state}</p>
						{/if}
					</div>

					<div>
						<label for="postal_code" class="block text-sm font-medium text-slate-700">
							Postcode
						</label>
						<input
							id="postal_code"
							name="postal_code"
							type="text"
							maxlength={COMPANY_PROFILE_FIELD_LIMITS.postalCode}
							value={detailValues.postalCode}
							placeholder="2500"
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						/>
						{#if fieldErrors.postalCode}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.postalCode}</p>
						{/if}
					</div>

					<div>
						<label for="country" class="block text-sm font-medium text-slate-700">
							Country
						</label>
						<select
							id="country"
							name="country"
							value={detailValues.country}
							class="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs focus:border-slate-500 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
						>
							{#each countryOptions as countryOption (countryOption)}
								<option value={countryOption}>{countryOption}</option>
							{/each}
						</select>
						{#if fieldErrors.country}
							<p class="mt-1 text-xs text-red-600">{fieldErrors.country}</p>
						{/if}
					</div>
				</div>
			</div>

			<div class="flex items-center justify-end border-t border-slate-200 pt-4">
				<button
					type="submit"
					disabled={savingDetails}
					class="inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0"
				>
					{savingDetails ? 'Saving details...' : 'Save Details'}
				</button>
			</div>
		</form>
	</div>
</div>
