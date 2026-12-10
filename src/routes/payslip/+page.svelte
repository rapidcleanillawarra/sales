<script lang="ts">
	import {
		CURRENCY_PREFIX_OPTIONS,
		PAYSLIP_PRESETS,
		applyPayslipPreset,
		buildPayslipDocumentTitle,
		buildPayslipPlainText,
		calculateAmountFromHours,
		calculateAudSummary,
		calculatePayslipTotals,
		createDefaultPayslipState,
		findMatchingPayslipPresetId,
		formatExchangeRate,
		formatHours,
		formatLongDate,
		formatMoney,
		parseHoursInput,
		parseMoneyInput,
		type PayslipFormState,
		type PayslipPreset
	} from '#lib/payslip.ts';
	import { toast } from '#lib/toast.svelte.ts';

	let form = $state<PayslipFormState>(createDefaultPayslipState());
	let logoLoadFailed = $state(false);
	let footerLogoLoadFailed = $state(false);
	let signatureLoadFailed = $state(false);
	let fetchingRate = $state(false);

	$effect(() => {
		void form.logoUrl;
		logoLoadFailed = false;
	});

	$effect(() => {
		void form.footerLogoUrl;
		footerLogoLoadFailed = false;
	});

	$effect(() => {
		void form.certifier.signatureUrl;
		signatureLoadFailed = false;
	});

	const totals = $derived(calculatePayslipTotals(form));
	const audSummary = $derived(
		calculateAudSummary({
			phpAmount: totals.netPay,
			exchangeRate: form.exchangeRate
		})
	);
	const activePresetId = $derived(findMatchingPayslipPresetId(form));
	const documentTitle = $derived(buildPayslipDocumentTitle(form));
	const formattedPaymentDate = $derived(formatLongDate(form.paymentDate));
	const formattedDateIssued = $derived(formatLongDate(form.dateIssued));
	const companyHeading = $derived(
		(form.companyName.trim() || 'RapidClean Illawarra').toUpperCase()
	);
	const logoUrl = $derived(form.logoUrl.trim());
	const footerLogoUrl = $derived(form.footerLogoUrl.trim());
	const certifierSignatureUrl = $derived(form.certifier.signatureUrl.trim());
	const hasFooterContent = $derived(
		Boolean(
			(footerLogoUrl && !footerLogoLoadFailed) ||
				form.companyAddress.trim() ||
				form.companyEmail.trim() ||
				form.companyPhone.trim()
		)
	);
	const hasNegativeNetPay = $derived(totals.netPay < 0);

	function handlePrint() {
		if (typeof window !== 'undefined') {
			window.print();
		}
	}

	async function handleCopyPlainText() {
		const text = buildPayslipPlainText(form);
		try {
			if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text);
			} else {
				const textarea = document.createElement('textarea');
				textarea.value = text;
				textarea.setAttribute('readonly', '');
				textarea.style.position = 'fixed';
				textarea.style.opacity = '0';
				document.body.appendChild(textarea);
				textarea.select();
				document.execCommand('copy');
				document.body.removeChild(textarea);
			}
			toast.success('Copied to clipboard', 'Plain-text payslip copied.');
		} catch {
			toast.error('Copy failed', 'Unable to access clipboard in this browser.');
		}
	}

	function handleReset() {
		form = createDefaultPayslipState();
		toast.info('Reset complete', 'Restored default payslip values.');
	}

	function handleSelectPreset(preset: PayslipPreset) {
		form = applyPayslipPreset(form, preset);
	}

	function handleHourlyRateInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		form.hourlyRate = value;
		if (parseMoneyInput(value) > 0) {
			if (parseHoursInput(form.hoursWorked) > 0) {
				form.basicSalary = calculateAmountFromHours(form.hoursWorked, value).toFixed(2);
			}
			if (parseHoursInput(form.overtimeHours) > 0) {
				form.overtime = calculateAmountFromHours(form.overtimeHours, value).toFixed(2);
			}
		}
	}

	function handleHoursWorkedInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		form.hoursWorked = value;
		if (parseMoneyInput(form.hourlyRate) > 0) {
			form.basicSalary = calculateAmountFromHours(value, form.hourlyRate).toFixed(2);
		}
	}

	function handleOvertimeHoursInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		form.overtimeHours = value;
		if (parseMoneyInput(form.hourlyRate) > 0) {
			form.overtime = calculateAmountFromHours(value, form.hourlyRate).toFixed(2);
		}
	}

	async function handleFetchExchangeRate() {
		if (fetchingRate) return;
		const trimmedPaymentDate = form.paymentDate.trim();
		const dateSegment = /^\d{4}-\d{2}-\d{2}$/.test(trimmedPaymentDate)
			? trimmedPaymentDate
			: 'latest';
		fetchingRate = true;
		try {
			const response = await fetch(
				`https://api.frankfurter.dev/v1/${dateSegment}?base=AUD&symbols=PHP`
			);
			if (!response.ok) {
				throw new Error(`HTTP ${response.status}`);
			}
			const data = (await response.json()) as {
				date?: string;
				rates?: { PHP?: number };
			};
			const phpRate = data.rates?.PHP;
			if (typeof phpRate !== 'number' || !Number.isFinite(phpRate) || phpRate <= 0) {
				throw new Error('Missing PHP rate');
			}
			form.exchangeRate = formatExchangeRate(phpRate);
			form.exchangeRateDate = typeof data.date === 'string' ? data.date : trimmedPaymentDate;
			toast.success(
				'Exchange rate updated',
				`1 AUD = ₱${form.exchangeRate} PHP${form.exchangeRateDate ? ` (${formatLongDate(form.exchangeRateDate)})` : ''}`
			);
		} catch {
			toast.error('Failed to fetch rate', 'Could not load historical AUD/PHP rate.');
		} finally {
			fetchingRate = false;
		}
	}
</script>

<svelte:head>
	<title>{documentTitle}</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="min-h-dvh bg-neutral-100 text-neutral-900 print:min-h-0 print:bg-white">
	<header class="border-b-2 border-[#16a34a] bg-neutral-950 text-white print:hidden">
		<div
			class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8"
		>
			<div class="flex items-center gap-3">
				{#if footerLogoUrl && !footerLogoLoadFailed}
					<img
						src={footerLogoUrl}
						alt={form.companyName.trim() || 'RapidClean'}
						referrerpolicy="no-referrer"
						onerror={() => (footerLogoLoadFailed = true)}
						class="h-8 w-auto shrink-0 object-contain"
					/>
				{:else if logoUrl && !logoLoadFailed}
					<div class="flex shrink-0 items-center rounded-lg bg-white px-2.5 py-1.5 shadow-xs">
						<img
							src={logoUrl}
							alt={form.companyName.trim() || 'RapidClean'}
							referrerpolicy="no-referrer"
							onerror={() => (logoLoadFailed = true)}
							class="h-7 w-auto object-contain"
						/>
					</div>
				{/if}
				<div>
					<h1 class="text-base font-semibold tracking-tight text-white sm:text-lg">
						Payslip Generator
					</h1>
					<p class="text-xs text-neutral-400">
						Generate, print, or save a payslip PDF.
					</p>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<button
					type="button"
					onclick={handleReset}
					class="inline-flex min-h-9 items-center rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-800 hover:text-white focus:ring-2 focus:ring-[#22c55e] focus:outline-none sm:text-sm"
				>
					Reset Defaults
				</button>
				<button
					type="button"
					onclick={handleCopyPlainText}
					class="inline-flex min-h-9 items-center rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-600 hover:bg-neutral-800 hover:text-white focus:ring-2 focus:ring-[#22c55e] focus:outline-none sm:text-sm"
				>
					Copy Plain Text
				</button>
				<button
					type="button"
					onclick={handlePrint}
					class="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#16a34a] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#15803d] focus:ring-2 focus:ring-[#4ade80] focus:ring-offset-1 focus:ring-offset-neutral-950 focus:outline-none sm:text-sm"
				>
					<svg
						class="h-4 w-4"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						aria-hidden="true"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6v-8z"
						/>
					</svg>
					Print / Save as PDF
				</button>
			</div>
		</div>
	</header>

	<main
		class="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start lg:px-8 print:block print:max-w-none print:p-0"
	>
		<!-- Left Editor Column -->
		<section
			aria-label="Payslip details"
			class="space-y-4 rounded-xl border border-neutral-200 border-t-4 border-t-neutral-950 bg-white p-4 shadow-sm sm:p-5 print:hidden"
		>
			<div class="space-y-2.5 border-b border-neutral-200 pb-4">
				<div class="flex items-center justify-between gap-2">
					<h2 class="flex items-center gap-2 text-xs font-semibold tracking-wider text-neutral-700 uppercase">
						<span aria-hidden="true" class="inline-block h-3 w-1 rounded-full bg-[#16a34a]"></span>
						Pay Period Presets
					</h2>
					<span class="text-[11px] text-neutral-400">Click to auto-fill</span>
				</div>

				<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{#each PAYSLIP_PRESETS as preset (preset.id)}
						{@const isActive = activePresetId === preset.id}
						{@const presetTotals = calculatePayslipTotals(preset)}
						{@const presetAud = calculateAudSummary({
							phpAmount: presetTotals.netPay,
							exchangeRate: preset.exchangeRate
						})}
						<button
							type="button"
							aria-pressed={isActive}
							onclick={() => handleSelectPreset(preset)}
							class="flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors focus:ring-2 focus:ring-[#16a34a] focus:ring-offset-1 focus:outline-none {isActive
								? 'border-neutral-950 bg-neutral-950 text-white ring-1 ring-[#16a34a]'
								: 'border-neutral-200 bg-white text-neutral-900 hover:border-[#16a34a] hover:bg-[#f0fdf4]/60'}"
						>
							<span class="text-xs font-semibold leading-tight">{preset.label}</span>
							<span
								class="mt-0.5 text-xs font-semibold tabular-nums {isActive
									? 'text-[#4ade80]'
									: 'text-[#15803d]'}"
							>
								{formatMoney(presetTotals.netPay, form.currencyPrefix)}
							</span>
							{#if presetAud}
								<span
									class="mt-0.5 text-[11px] font-medium tabular-nums {isActive
										? 'text-neutral-200'
										: 'text-neutral-700'}"
								>
									{formatMoney(presetAud.audTotal, 'AUD $')}
								</span>
							{/if}
							<span
								class="mt-0.5 text-[11px] leading-tight {isActive
									? 'text-neutral-300'
									: 'text-neutral-500'}"
							>
								{formatHours(presetTotals.totalHours)} hrs · Paid {formatLongDate(preset.paymentDate)}
							</span>
							{#if preset.note}
								<span
									class="mt-0.5 text-[10px] leading-tight {isActive
										? 'text-neutral-400'
										: 'text-neutral-400'}"
								>
									{preset.note}
								</span>
							{/if}
						</button>
					{/each}
				</div>
			</div>

			<div class="space-y-3">
				<h2 class="flex items-center gap-2 text-xs font-semibold tracking-wider text-neutral-700 uppercase">
					<span aria-hidden="true" class="inline-block h-3 w-1 rounded-full bg-[#16a34a]"></span>
					Employee &amp; Pay Period
				</h2>

				<div>
					<label for="employee-name" class="block text-xs font-medium text-neutral-700">
						Employee Name
					</label>
					<input
						id="employee-name"
						type="text"
						bind:value={form.employeeName}
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>

				<div>
					<label for="employee-position" class="block text-xs font-medium text-neutral-700">
						Position
					</label>
					<input
						id="employee-position"
						type="text"
						bind:value={form.position}
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>

				<div>
					<label for="pay-period" class="block text-xs font-medium text-neutral-700">
						Pay Period
					</label>
					<input
						id="pay-period"
						type="text"
						bind:value={form.payPeriod}
						placeholder="e.g. 1 December 2026 - 15 December 2026"
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>

				<div>
					<label for="payment-date" class="block text-xs font-medium text-neutral-700">
						Payment Date
					</label>
					<input
						id="payment-date"
						type="date"
						bind:value={form.paymentDate}
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>
			</div>

			<div class="space-y-3 border-t border-neutral-200 pt-4">
				<div class="flex items-center justify-between gap-2">
					<h2 class="flex items-center gap-2 text-xs font-semibold tracking-wider text-neutral-700 uppercase">
						<span aria-hidden="true" class="inline-block h-3 w-1 rounded-full bg-[#16a34a]"></span>
						Earnings &amp; Deductions
					</h2>
					<label class="flex items-center gap-1.5 text-xs text-neutral-600">
						<span>Prefix</span>
						<select
							aria-label="Currency prefix"
							bind:value={form.currencyPrefix}
							class="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						>
							{#each CURRENCY_PREFIX_OPTIONS as option (option.label)}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
					</label>
				</div>

				<div>
					<label for="hourly-rate" class="block text-xs font-medium text-neutral-700">
						Hourly Rate (Unit Price)
					</label>
					<input
						id="hourly-rate"
						type="text"
						inputmode="decimal"
						value={form.hourlyRate}
						oninput={handleHourlyRateInput}
						placeholder="346.15"
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>

				<div class="grid grid-cols-[110px_minmax(0,1fr)] gap-2">
					<div>
						<label for="hours-worked" class="block text-xs font-medium text-neutral-700">
							Hours (Qty)
						</label>
						<input
							id="hours-worked"
							type="text"
							inputmode="decimal"
							value={form.hoursWorked}
							oninput={handleHoursWorkedInput}
							placeholder="0.00"
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>
					<div>
						<label for="basic-salary" class="block text-xs font-medium text-neutral-700">
							Basic Salary
						</label>
						<input
							id="basic-salary"
							type="text"
							inputmode="decimal"
							bind:value={form.basicSalary}
							placeholder="0.00"
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>
				</div>

				<div class="grid grid-cols-[110px_minmax(0,1fr)] gap-2">
					<div>
						<label for="overtime-hours" class="block text-xs font-medium text-neutral-700">
							OT Hours
						</label>
						<input
							id="overtime-hours"
							type="text"
							inputmode="decimal"
							value={form.overtimeHours}
							oninput={handleOvertimeHoursInput}
							placeholder="0.00"
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>
					<div>
						<label for="overtime" class="block text-xs font-medium text-neutral-700">
							Overtime
						</label>
						<input
							id="overtime"
							type="text"
							inputmode="decimal"
							bind:value={form.overtime}
							placeholder="0.00"
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>
				</div>

				<div>
					<label for="total-deductions" class="block text-xs font-medium text-neutral-700">
						Total Deductions
					</label>
					<input
						id="total-deductions"
						type="text"
						inputmode="decimal"
						bind:value={form.totalDeductions}
						placeholder="0.00"
						class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
					/>
				</div>

				<div class="rounded-lg border border-[#bbf7d0] bg-[#f0fdf4]/70 px-3 py-2.5 text-xs">
					<div class="flex items-center justify-between text-neutral-600">
						<span>Calculated Gross Pay</span>
						<span class="font-medium text-neutral-900 tabular-nums">
							{formatMoney(totals.grossPay, form.currencyPrefix)}
						</span>
					</div>
					<div class="mt-1 flex items-center justify-between font-semibold text-neutral-950">
						<span>Calculated Net Pay</span>
						<span class="tabular-nums {hasNegativeNetPay ? 'text-red-600' : 'text-[#15803d]'}">
							{formatMoney(totals.netPay, form.currencyPrefix)}
						</span>
					</div>
					{#if hasNegativeNetPay}
						<p class="mt-1.5 text-[11px] font-medium text-amber-700">
							Deductions exceed Gross Pay, resulting in a negative Net Pay.
						</p>
					{/if}
				</div>

				<div class="space-y-2.5 border-t border-neutral-200 pt-3">
					<div class="flex items-center justify-between gap-2">
						<h3 class="text-xs font-semibold tracking-wider text-neutral-600 uppercase">
							AUD Conversion
						</h3>
						<button
							type="button"
							disabled={fetchingRate}
							onclick={handleFetchExchangeRate}
							class="inline-flex items-center rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:border-[#16a34a] hover:text-[#15803d] focus:ring-1 focus:ring-[#16a34a] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
						>
							{fetchingRate ? 'Fetching...' : 'Fetch Rate'}
						</button>
					</div>

					<div>
						<label for="exchange-rate" class="block text-xs font-medium text-neutral-700">
							PHP per 1 AUD
						</label>
						<input
							id="exchange-rate"
							type="text"
							inputmode="decimal"
							bind:value={form.exchangeRate}
							placeholder="e.g. 44.616"
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 tabular-nums placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					{#if audSummary}
						<div class="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs">
							<div class="flex items-center justify-between font-semibold text-neutral-950">
								<span>Total Pay (AUD)</span>
								<span class="text-[#15803d] tabular-nums">
									{formatMoney(audSummary.audTotal, 'AUD $')}
								</span>
							</div>
						</div>
					{/if}
				</div>
			</div>

			<details class="border-t border-neutral-200 pt-4">
				<summary
					class="flex cursor-pointer items-center gap-2 text-xs font-semibold tracking-wider text-neutral-700 uppercase select-none hover:text-neutral-950"
				>
					<span aria-hidden="true" class="inline-block h-3 w-1 rounded-full bg-[#16a34a]"></span>
					Certification &amp; Company
				</summary>

				<div class="mt-3 space-y-3">
					<div>
						<label for="company-name" class="block text-xs font-medium text-neutral-700">
							Company Name
						</label>
						<input
							id="company-name"
							type="text"
							bind:value={form.companyName}
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					<div>
						<label for="company-logo-url" class="block text-xs font-medium text-neutral-700">
							Company Logo URL
						</label>
						<input
							id="company-logo-url"
							type="text"
							bind:value={form.logoUrl}
							placeholder="/images/rapidclean-logo-black.png or https://..."
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					<div>
						<label for="footer-logo-url" class="block text-xs font-medium text-neutral-700">
							Footer Logo URL (White)
						</label>
						<input
							id="footer-logo-url"
							type="text"
							bind:value={form.footerLogoUrl}
							placeholder="/images/rapidclean-logo-white.png or https://..."
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					<div>
						<label for="company-address" class="block text-xs font-medium text-neutral-700">
							Company Address
						</label>
						<input
							id="company-address"
							type="text"
							bind:value={form.companyAddress}
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div>
							<label for="company-email" class="block text-xs font-medium text-neutral-700">
								Company Email
							</label>
							<input
								id="company-email"
								type="email"
								bind:value={form.companyEmail}
								class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
						<div>
							<label for="company-phone" class="block text-xs font-medium text-neutral-700">
								Company Phone
							</label>
							<input
								id="company-phone"
								type="tel"
								bind:value={form.companyPhone}
								class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
					</div>

					<div>
						<label for="date-issued" class="block text-xs font-medium text-neutral-700">
							Date
						</label>
						<input
							id="date-issued"
							type="date"
							bind:value={form.dateIssued}
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						/>
					</div>

					<div>
						<label for="certification-text" class="block text-xs font-medium text-neutral-700">
							Certification Statement
						</label>
						<textarea
							id="certification-text"
							rows="3"
							bind:value={form.certificationText}
							class="mt-1 block w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
						></textarea>
					</div>

					<div class="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3">
						<p class="text-[11px] font-semibold tracking-wide text-neutral-600 uppercase">
							Certifier
						</p>
						<div>
							<label for="certifier-name" class="block text-xs font-medium text-neutral-700">
								Printed Name
							</label>
							<input
								id="certifier-name"
								type="text"
								bind:value={form.certifier.name}
								class="mt-0.5 block w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
						<div>
							<label for="certifier-title" class="block text-xs font-medium text-neutral-700">
								Title / Position
							</label>
							<input
								id="certifier-title"
								type="text"
								bind:value={form.certifier.title}
								class="mt-0.5 block w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
						<div>
							<label for="certifier-contact" class="block text-xs font-medium text-neutral-700">
								Company Contact
							</label>
							<input
								id="certifier-contact"
								type="text"
								bind:value={form.certifier.contact}
								class="mt-0.5 block w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
						<div>
							<label for="certifier-sig-url" class="block text-xs font-medium text-neutral-700">
								Signature Image URL
							</label>
							<input
								id="certifier-sig-url"
								type="text"
								bind:value={form.certifier.signatureUrl}
								placeholder="/images/april-signature.png or https://..."
								class="mt-0.5 block w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#16a34a] focus:ring-1 focus:ring-[#16a34a] focus:outline-none"
							/>
						</div>
					</div>
				</div>
			</details>
		</section>

		<!-- Right Document Sheet -->
		<section aria-label="Payslip preview" class="flex justify-center print:block">
			<article
				class="payslip-sheet w-full max-w-[210mm] overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-950 shadow-md print:max-w-none print:rounded-none print:border-0 print:shadow-none"
			>
				<!-- Top Black & Green Brand Accent Bar -->
				<div aria-hidden="true">
					<div class="h-2 bg-neutral-950"></div>
					<div class="h-1 bg-[#16a34a]"></div>
				</div>

				<div class="px-6 py-7 sm:px-12 sm:py-10 print:px-6 print:py-3.5">
					<div class="mx-auto max-w-[650px] text-[13.5px] leading-[1.45] print:text-[13px] print:leading-[1.4]">
						<!-- Top Row: Employee Info, Pay Period, and Company Logo (Right) -->
						<header
							class="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start print:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] print:items-start"
						>
							<dl class="space-y-2">
								<div>
									<dt class="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
										Employee Name
									</dt>
									<dd class="mt-0.5 font-semibold text-neutral-950 break-words">
										{form.employeeName.trim()}
									</dd>
								</div>
								<div>
									<dt class="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
										Position
									</dt>
									<dd class="mt-0.5 font-medium text-neutral-900 break-words">
										{form.position.trim()}
									</dd>
								</div>
							</dl>

							<dl class="space-y-2">
								<div>
									<dt class="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
										Pay Period
									</dt>
									<dd class="mt-0.5 font-medium text-neutral-900 break-words">
										{#if form.payPeriod.trim()}
											{form.payPeriod.trim()}
										{:else}
											<span class="font-normal text-neutral-400 print:hidden">[Pay period]</span>
										{/if}
									</dd>
								</div>
								<div>
									<dt class="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">
										Payment Date
									</dt>
									<dd class="mt-0.5 font-medium text-neutral-900 break-words">
										{#if formattedPaymentDate}
											{formattedPaymentDate}
										{:else}
											<span class="font-normal text-neutral-400 print:hidden">[Payment date]</span>
										{/if}
									</dd>
								</div>
							</dl>

							<div
								class="flex flex-col items-start sm:items-end sm:text-right print:items-end print:text-right"
							>
								{#if logoUrl && !logoLoadFailed}
									<img
										src={logoUrl}
										alt={form.companyName.trim() || 'RapidClean'}
										referrerpolicy="no-referrer"
										onerror={() => (logoLoadFailed = true)}
										class="h-11 w-auto object-contain sm:h-12 print:h-11"
									/>
								{:else}
									<p class="text-[15px] font-bold tracking-[0.14em] text-neutral-950 uppercase">
										{companyHeading}
									</p>
								{/if}
								<p class="mt-1 text-xs font-bold tracking-[0.22em] text-[#15803d] uppercase">
									PAYSLIP
								</p>
							</div>
						</header>

						<hr class="my-4 border-0 border-t-2 border-neutral-950 print:my-3" />

						{#if audSummary}
							<div
								class="mb-4 rounded-lg border border-neutral-200 border-l-[3px] border-l-[#16a34a] bg-neutral-50/80 px-4 py-2.5 print:mb-3.5 print:py-2"
							>
								<div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[11px]">
									<span class="font-bold tracking-[0.12em] text-neutral-900 uppercase">
										PAYROLL SUMMARY (AUD)
									</span>
									<span class="text-neutral-600 tabular-nums">
										FX Ref: 1 AUD = ₱{formatExchangeRate(audSummary.exchangeRate)} PHP{#if form.exchangeRateDate.trim()} ({formatLongDate(form.exchangeRateDate)}){/if}
									</span>
								</div>
								<div class="mt-2 flex items-baseline justify-between border-t border-neutral-200 pt-2">
									<span class="text-xs font-semibold tracking-wider text-neutral-600 uppercase">
										Total Pay (AUD)
									</span>
									<span class="text-sm font-bold text-[#15803d] tabular-nums">
										{formatMoney(audSummary.audTotal, 'AUD $')}
									</span>
								</div>
							</div>
						{/if}

						<!-- Earnings -->
						<div>
							<h3
								class="grid grid-cols-[minmax(0,1fr)_4rem_5.5rem_6.75rem] items-baseline gap-x-2 border-b border-neutral-900 px-2 pb-1 text-xs font-bold tracking-[0.12em] text-neutral-950 uppercase sm:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] sm:gap-x-3 print:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] print:gap-x-3"
							>
								<span>EARNINGS</span>
								<span class="text-right text-[11px] font-semibold tracking-wider text-neutral-600">
									HOURS
								</span>
								<span class="text-right text-[11px] font-semibold tracking-wider text-neutral-600">
									RATE
								</span>
								<span class="text-right text-[11px] font-semibold tracking-wider text-[#15803d]">
									AMOUNT
								</span>
							</h3>
							<div class="mt-1.5 space-y-1">
								<div
									class="grid grid-cols-[minmax(0,1fr)_4rem_5.5rem_6.75rem] items-baseline gap-x-2 px-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] sm:gap-x-3 print:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] print:gap-x-3"
								>
									<span class="text-neutral-700">Basic Salary</span>
									<span class="text-right whitespace-nowrap text-neutral-600 tabular-nums">
										{totals.hoursWorked > 0 ? formatHours(totals.hoursWorked) : '—'}
									</span>
									<span class="text-right whitespace-nowrap text-neutral-600 tabular-nums">
										{totals.hoursWorked > 0 && totals.hourlyRate > 0
											? formatMoney(totals.hourlyRate, form.currencyPrefix)
											: '—'}
									</span>
									<span class="text-right font-medium whitespace-nowrap text-neutral-950 tabular-nums">
										{formatMoney(totals.basicSalary, form.currencyPrefix)}
									</span>
								</div>
								<div
									class="grid grid-cols-[minmax(0,1fr)_4rem_5.5rem_6.75rem] items-baseline gap-x-2 px-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] sm:gap-x-3 print:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] print:gap-x-3"
								>
									<span class="text-neutral-700">Overtime</span>
									<span class="text-right whitespace-nowrap text-neutral-600 tabular-nums">
										{totals.overtimeHours > 0 ? formatHours(totals.overtimeHours) : '—'}
									</span>
									<span class="text-right whitespace-nowrap text-neutral-600 tabular-nums">
										{totals.overtimeHours > 0 && totals.hourlyRate > 0
											? formatMoney(totals.hourlyRate, form.currencyPrefix)
											: '—'}
									</span>
									<span class="text-right font-medium whitespace-nowrap text-neutral-950 tabular-nums">
										{formatMoney(totals.overtime, form.currencyPrefix)}
									</span>
								</div>
								<div
									class="mt-1 grid grid-cols-[minmax(0,1fr)_4rem_5.5rem_6.75rem] items-baseline gap-x-2 border-t border-neutral-300 bg-neutral-50 px-2 py-1.5 font-semibold text-neutral-950 sm:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] sm:gap-x-3 print:grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_8rem] print:gap-x-3"
								>
									<span>Gross Pay</span>
									<span class="text-right whitespace-nowrap tabular-nums">
										{totals.totalHours > 0 ? formatHours(totals.totalHours) : '—'}
									</span>
									<span class="text-right font-medium whitespace-nowrap text-neutral-600 tabular-nums">
										{totals.totalHours > 0 && totals.hourlyRate > 0
											? formatMoney(totals.hourlyRate, form.currencyPrefix)
											: '—'}
									</span>
									<span class="text-right whitespace-nowrap tabular-nums">
										{formatMoney(totals.grossPay, form.currencyPrefix)}
									</span>
								</div>
							</div>
						</div>

						<!-- Deductions -->
						<div class="mt-4 print:mt-3.5">
							<h3
								class="border-b border-neutral-900 pb-1 text-xs font-bold tracking-[0.12em] text-neutral-950 uppercase"
							>
								DEDUCTIONS
							</h3>
							<div class="mt-1.5 space-y-1">
								<div class="flex items-baseline justify-between gap-4 px-1">
									<span class="text-neutral-700">Total Deductions</span>
									<span class="font-medium text-neutral-950 tabular-nums">
										{formatMoney(totals.totalDeductions, form.currencyPrefix)}
									</span>
								</div>
							</div>
						</div>

						<!-- Net Pay Banner -->
						<div
							class="mt-4 flex items-baseline justify-between gap-4 rounded-lg border-l-4 px-4 py-2.5 text-white print:mt-3.5 {hasNegativeNetPay
								? 'border-l-red-500 bg-neutral-950'
								: 'border-l-[#22c55e] bg-neutral-950'}"
						>
							<span class="text-xs font-bold tracking-[0.14em] uppercase">NET PAY</span>
							<span
								class="text-base font-bold tabular-nums {hasNegativeNetPay
									? 'text-red-400'
									: 'text-[#4ade80]'}"
							>
								{formatMoney(totals.netPay, form.currencyPrefix)}
							</span>
						</div>

						<!-- Certification -->
						<div class="mt-6 border-t-2 border-neutral-900 pt-4 print:mt-4 print:pt-3.5">
							<p
								class="inline-block rounded-full border border-[#16a34a]/40 bg-[#f0fdf4] px-3 py-0.5 text-[11px] font-bold tracking-[0.14em] text-[#15803d] uppercase"
							>
								CERTIFIED TRUE COPY
							</p>
							<p class="mt-2.5 text-left text-[13px] leading-relaxed whitespace-pre-line text-neutral-700 print:mt-2">
								{form.certificationText.trim()}
							</p>

							<div class="mt-4 max-w-md pt-11 print:mt-3 print:pt-10">
								<div class="flex items-end gap-2">
									<span class="shrink-0 text-xs font-semibold text-neutral-700">
										Certified by:
									</span>
									<span class="relative inline-block flex-1 border-b border-neutral-900">
										{#if certifierSignatureUrl && !signatureLoadFailed}
											<img
												src={certifierSignatureUrl}
												alt="{form.certifier.name.trim() || 'Certifier'} signature"
												referrerpolicy="no-referrer"
												onerror={() => (signatureLoadFailed = true)}
												class="pointer-events-none absolute -bottom-3.5 left-1/2 h-20 w-auto max-w-full -translate-x-1/2 object-contain select-none"
											/>
										{/if}
									</span>
								</div>

								<dl class="mt-3 space-y-1 text-xs leading-relaxed text-neutral-700">
									{#if form.certifier.name.trim()}
										<div class="flex flex-wrap gap-x-2">
											<dt class="font-semibold text-neutral-800">Printed Name:</dt>
											<dd class="font-bold text-neutral-950">{form.certifier.name.trim()}</dd>
										</div>
									{/if}
									{#if form.certifier.title.trim()}
										<div class="flex flex-wrap gap-x-2">
											<dt class="font-semibold text-neutral-800">Title / Position:</dt>
											<dd class="font-medium text-[#15803d]">{form.certifier.title.trim()}</dd>
										</div>
									{/if}
									<div class="flex flex-wrap gap-x-2">
										<dt class="font-semibold text-neutral-800">Date:</dt>
										<dd class="font-medium text-neutral-950">{formattedDateIssued}</dd>
									</div>
									{#if form.certifier.contact.trim()}
										<div class="flex flex-wrap gap-x-2">
											<dt class="font-semibold text-neutral-800">Company Contact:</dt>
											<dd class="font-medium text-neutral-900">{form.certifier.contact.trim()}</dd>
										</div>
									{/if}
								</dl>
							</div>
						</div>
					</div>
				</div>

				{#if hasFooterContent}
					<footer
						class="border-t-2 border-[#16a34a] bg-neutral-950 px-6 py-4 text-center text-xs leading-relaxed text-neutral-100 print:px-6 print:py-2.5 print:text-[11px]"
					>
						{#if footerLogoUrl && !footerLogoLoadFailed}
							<img
								src={footerLogoUrl}
								alt={form.companyName.trim() || 'RapidClean'}
								referrerpolicy="no-referrer"
								onerror={() => (footerLogoLoadFailed = true)}
								class="mx-auto mb-2.5 h-8 w-auto object-contain print:mb-1.5 print:h-7"
							/>
						{/if}
						{#if form.companyAddress.trim()}
							<p>{form.companyAddress.trim()}</p>
						{/if}
						{#if form.companyEmail.trim()}
							<p>{form.companyEmail.trim()}</p>
						{/if}
						{#if form.companyPhone.trim()}
							<p>{form.companyPhone.trim()}</p>
						{/if}
					</footer>
				{/if}
			</article>
		</section>
	</main>
</div>

<style>
	@page {
		size: A4 portrait;
		margin: 10mm 12mm;
	}

	.payslip-sheet {
		print-color-adjust: exact;
		-webkit-print-color-adjust: exact;
	}

	@media print {
		:global(html),
		:global(body) {
			background: #ffffff !important;
		}
	}
</style>
