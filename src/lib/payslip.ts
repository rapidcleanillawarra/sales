export interface PayslipCertifier {
	name: string;
	title: string;
	contact: string;
	signatureUrl: string;
}

export interface PayslipFormState {
	companyName: string;
	logoUrl: string;
	footerLogoUrl: string;
	companyAddress: string;
	companyEmail: string;
	companyPhone: string;
	employeeName: string;
	position: string;
	payPeriod: string;
	paymentDate: string;
	hourlyRate: string;
	hoursWorked: string;
	overtimeHours: string;
	basicSalary: string;
	overtime: string;
	totalDeductions: string;
	currencyPrefix: string;
	exchangeRate: string;
	exchangeRateDate: string;
	certificationText: string;
	certifier: PayslipCertifier;
	dateIssued: string;
}

export interface PayslipAudSummary {
	exchangeRate: number;
	audTotal: number;
}

export interface PayslipTotals {
	hourlyRate: number;
	hoursWorked: number;
	overtimeHours: number;
	totalHours: number;
	basicSalary: number;
	overtime: number;
	grossPay: number;
	totalDeductions: number;
	netPay: number;
}

export interface CurrencyPrefixOption {
	label: string;
	value: string;
}

export const CURRENCY_PREFIX_OPTIONS: readonly CurrencyPrefixOption[] = [
	{ label: '₱ (PHP)', value: '₱' },
	{ label: 'None (XX,XXX.XX)', value: '' },
	{ label: '$', value: '$' },
	{ label: 'AUD $', value: 'AUD $' },
	{ label: 'PHP', value: 'PHP ' },
	{ label: 'PHP ₱', value: 'PHP ₱' }
] as const;

export interface PayslipPreset {
	id: string;
	label: string;
	employeeName: string;
	position: string;
	payPeriod: string;
	paymentDate: string;
	hourlyRate: string;
	hoursWorked: string;
	overtimeHours: string;
	basicSalary: string;
	overtime: string;
	totalDeductions: string;
	exchangeRate: string;
	exchangeRateDate: string;
	dateIssued: string;
	note?: string;
}

export const PAYSLIP_PRESETS: readonly PayslipPreset[] = [
	{
		id: 'sep-1-15-2026',
		label: 'Sep 1–15, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'September 1 to 15, 2026',
		paymentDate: '2026-09-17',
		hourlyRate: '346.15',
		hoursWorked: '85.55',
		overtimeHours: '0.00',
		basicSalary: '29613.13',
		overtime: '0.00',
		totalDeductions: '0.00',
		exchangeRate: '44.616',
		exchangeRateDate: '2026-09-17',
		dateIssued: '2026-09-17'
	},
	{
		id: 'sep-16-30-2026',
		label: 'Sep 16–30, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'September 16 to 30, 2026',
		paymentDate: '2026-10-02',
		hourlyRate: '346.15',
		hoursWorked: '88.00',
		overtimeHours: '2.45',
		basicSalary: '30461.20',
		overtime: '848.07',
		totalDeductions: '0.00',
		exchangeRate: '43.438',
		exchangeRateDate: '2026-10-02',
		dateIssued: '2026-10-01',
		note: 'Incl. Ticket #271438'
	},
	{
		id: 'oct-1-15-2026',
		label: 'Oct 1–15, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'October 1 to 15, 2026',
		paymentDate: '2026-10-20',
		hourlyRate: '346.15',
		hoursWorked: '80.00',
		overtimeHours: '0.00',
		basicSalary: '27692.00',
		overtime: '0.00',
		totalDeductions: '0.00',
		exchangeRate: '44.098',
		exchangeRateDate: '2026-10-20',
		dateIssued: '2026-10-16'
	},
	{
		id: 'oct-16-31-2026',
		label: 'Oct 16–31, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'October 16 to 31, 2026',
		paymentDate: '2026-11-03',
		hourlyRate: '346.15',
		hoursWorked: '88.00',
		overtimeHours: '8.00',
		basicSalary: '30461.20',
		overtime: '2769.20',
		totalDeductions: '0.00',
		exchangeRate: '44.320',
		exchangeRateDate: '2026-11-03',
		dateIssued: '2026-11-02',
		note: 'Incl. Ticket #277713'
	},
	{
		id: 'nov-1-15-2026',
		label: 'Nov 1–15, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'November 1 to 15, 2026',
		paymentDate: '2026-11-17',
		hourlyRate: '346.15',
		hoursWorked: '80.00',
		overtimeHours: '0.00',
		basicSalary: '27692.00',
		overtime: '0.00',
		totalDeductions: '0.00',
		exchangeRate: '42.887',
		exchangeRateDate: '2026-11-17',
		dateIssued: '2026-11-17'
	},
	{
		id: 'nov-16-30-2026',
		label: 'Nov 16–30, 2026',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: 'November 16 to 30, 2026',
		paymentDate: '2026-12-02',
		hourlyRate: '346.15',
		hoursWorked: '88.00',
		overtimeHours: '0.00',
		basicSalary: '30461.20',
		overtime: '0.00',
		totalDeductions: '0.00',
		exchangeRate: '42.394',
		exchangeRateDate: '2026-12-02',
		dateIssued: '2026-12-01'
	}
] as const;

export const DEFAULT_COMPANY_LOGO_URL = '/images/rapidclean-logo-black.png';
export const DEFAULT_FOOTER_LOGO_URL = '/images/rapidclean-logo-white.png';
export const DEFAULT_APRIL_SIGNATURE_URL = '/images/april-signature.png';
export const DEFAULT_CURRENCY_PREFIX = '₱';

export const DEFAULT_CERTIFICATION_TEXT =
	'I hereby certify that this document is a true, complete, and accurate reproduction of the original payroll record on file with RapidClean Illawarra.';

const MONTH_NAMES = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
] as const;

const PLAIN_TEXT_WIDTH = 49;
const PLAIN_TEXT_DIVIDER = '─'.repeat(PLAIN_TEXT_WIDTH);
const SIGNATURE_UNDERLINE = '___________________________';

/**
 * Returns local calendar date formatted as YYYY-MM-DD without UTC timezone shift.
 */
export function getLocalIsoDate(now: Date = new Date()): string {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, '0');
	const day = String(now.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

/**
 * Creates the initial payslip form state with company and certifier defaults.
 */
export function createDefaultPayslipState(now: Date = new Date()): PayslipFormState {
	return {
		companyName: 'RapidClean Illawarra',
		logoUrl: DEFAULT_COMPANY_LOGO_URL,
		footerLogoUrl: DEFAULT_FOOTER_LOGO_URL,
		companyAddress: '112a Industrial Road, Oak Flats NSW 2529',
		companyEmail: 'orders@rapidcleanillawarra.com.au',
		companyPhone: '(02) 4227 2833',
		employeeName: 'Joeven Cerveza',
		position: 'Marketing & IT Manager',
		payPeriod: '',
		paymentDate: '',
		hourlyRate: '',
		hoursWorked: '',
		overtimeHours: '',
		basicSalary: '',
		overtime: '',
		totalDeductions: '',
		currencyPrefix: DEFAULT_CURRENCY_PREFIX,
		exchangeRate: '',
		exchangeRateDate: '',
		certificationText: DEFAULT_CERTIFICATION_TEXT,
		certifier: {
			name: 'April De Fiesta',
			title: 'Accounts Officer',
			contact: 'accounts@rapidcleanillawarra.com.au',
			signatureUrl: DEFAULT_APRIL_SIGNATURE_URL
		},
		dateIssued: getLocalIsoDate(now)
	};
}

function roundCents(value: number): number {
	return Math.round(value * 100) / 100;
}

/**
 * Parses a numeric money input string into a non-negative amount rounded to 2 decimal places.
 */
export function parseMoneyInput(raw: string): number {
	if (typeof raw !== 'string') return 0;
	const stripped = raw.replace(/[\s,$₱A-Za-z]/g, '');
	if (!stripped || stripped.startsWith('-')) return 0;
	const parsed = Number(stripped);
	if (!Number.isFinite(parsed) || parsed < 0) return 0;
	return roundCents(parsed);
}

/**
 * Parses a numeric hours input string into a non-negative quantity rounded to 2 decimal places.
 */
export function parseHoursInput(raw: string): number {
	if (typeof raw !== 'string') return 0;
	const stripped = raw.replace(/[\s,]/g, '');
	if (!stripped || stripped.startsWith('-')) return 0;
	const parsed = Number(stripped);
	if (!Number.isFinite(parsed) || parsed < 0) return 0;
	return roundCents(parsed);
}

/**
 * Formats an hours quantity with 2 decimal places (e.g. `88.00`).
 */
export function formatHours(hours: number): string {
	const safe = Number.isFinite(hours) ? roundCents(hours) : 0;
	return safe.toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
}

/**
 * Computes cent-rounded monetary amount from hours and hourly rate inputs.
 */
export function calculateAmountFromHours(hoursRaw: string, rateRaw: string): number {
	const hours = parseHoursInput(hoursRaw);
	const rate = parseMoneyInput(rateRaw);
	if (hours <= 0 || rate <= 0) return 0;
	return roundCents(hours * rate);
}

/**
 * Computes cent-accurate Gross Pay, Net Pay, and hours totals from raw form inputs.
 */
export function calculatePayslipTotals(input: {
	hourlyRate?: string;
	hoursWorked?: string;
	overtimeHours?: string;
	basicSalary: string;
	overtime: string;
	totalDeductions: string;
}): PayslipTotals {
	const hourlyRate = parseMoneyInput(input.hourlyRate ?? '');
	const hoursWorkedCents = Math.round(parseHoursInput(input.hoursWorked ?? '') * 100);
	const overtimeHoursCents = Math.round(parseHoursInput(input.overtimeHours ?? '') * 100);
	const totalHoursCents = hoursWorkedCents + overtimeHoursCents;

	const basicCents = Math.round(parseMoneyInput(input.basicSalary) * 100);
	const overtimeCents = Math.round(parseMoneyInput(input.overtime) * 100);
	const grossCents = basicCents + overtimeCents;
	const deductionsCents = Math.round(parseMoneyInput(input.totalDeductions) * 100);
	const netCents = grossCents - deductionsCents;

	return {
		hourlyRate,
		hoursWorked: hoursWorkedCents / 100,
		overtimeHours: overtimeHoursCents / 100,
		totalHours: totalHoursCents / 100,
		basicSalary: basicCents / 100,
		overtime: overtimeCents / 100,
		grossPay: grossCents / 100,
		totalDeductions: deductionsCents / 100,
		netPay: netCents / 100
	};
}

/**
 * Parses an exchange rate input (PHP per 1 AUD) rounded to 4 decimal places; 0 if non-positive/invalid.
 */
export function parseExchangeRateInput(raw: string): number {
	if (typeof raw !== 'string') return 0;
	const stripped = raw.replace(/[\s,$₱A-Za-z]/g, '');
	if (!stripped || stripped.startsWith('-')) return 0;
	const parsed = Number(stripped);
	if (!Number.isFinite(parsed) || parsed <= 0) return 0;
	return Math.round(parsed * 10000) / 10000;
}

/**
 * Formats an exchange rate with 3 to 4 decimal places (e.g. `44.616`, `44.320`).
 */
export function formatExchangeRate(rate: number): string {
	const safe = Number.isFinite(rate) && rate > 0 ? Math.round(rate * 10000) / 10000 : 0;
	return safe.toLocaleString('en-US', {
		minimumFractionDigits: 3,
		maximumFractionDigits: 4
	});
}

/**
 * Converts a PHP net amount to AUD, returning null if no valid exchange rate is set.
 */
export function calculateAudSummary(input: {
	phpAmount: number;
	exchangeRate: string;
}): PayslipAudSummary | null {
	if (!Number.isFinite(input.phpAmount)) return null;
	const exchangeRate = parseExchangeRateInput(input.exchangeRate);
	if (exchangeRate <= 0) return null;

	const audTotalCents = Math.round((input.phpAmount / exchangeRate) * 100);

	return {
		exchangeRate,
		audTotal: audTotalCents / 100
	};
}

/**
 * Formats a numeric amount with thousands separators and 2 decimals, with optional prefix.
 */
export function formatMoney(amount: number, currencyPrefix = ''): string {
	const safe = Number.isFinite(amount) ? roundCents(amount) : 0;
	const isNegative = safe < 0;
	const abs = Math.abs(safe);
	const formatted = abs.toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return `${isNegative ? '-' : ''}${currencyPrefix}${formatted}`;
}

/**
 * Formats an ISO YYYY-MM-DD date string into `D MMMM YYYY` without UTC shift.
 */
export function formatLongDate(value: string): string {
	const trimmed = typeof value === 'string' ? value.trim() : '';
	if (!trimmed) return '';

	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (!match) return trimmed;

	const year = Number(match[1]);
	const monthIndex = Number(match[2]) - 1;
	const day = Number(match[3]);

	if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) {
		return trimmed;
	}

	// Verify calendar validity (e.g., reject 2026-02-31)
	const check = new Date(year, monthIndex, day);
	if (
		check.getFullYear() !== year ||
		check.getMonth() !== monthIndex ||
		check.getDate() !== day
	) {
		return trimmed;
	}

	return `${day} ${MONTH_NAMES[monthIndex]} ${year}`;
}

/**
 * Builds a clean document title used for the browser tab and suggested PDF filename.
 */
export function buildPayslipDocumentTitle(state: PayslipFormState): string {
	const employee = state.employeeName.trim();
	const period = state.payPeriod.trim();
	const company = state.companyName.trim() || 'RapidClean Illawarra';

	if (employee && period) {
		return `Payslip - ${employee} - ${period}`;
	}
	if (employee) {
		return `Payslip - ${employee}`;
	}
	return `${company} - Payslip`;
}

function centerText(text: string, width = PLAIN_TEXT_WIDTH): string {
	const trimmed = text.trim();
	if (!trimmed || trimmed.length >= width) return trimmed;
	const leftPad = Math.floor((width - trimmed.length) / 2);
	return `${' '.repeat(leftPad)}${trimmed}`;
}

function formatAmountLine(label: string, formattedAmount: string, width = PLAIN_TEXT_WIDTH): string {
	const gap = Math.max(1, width - label.length - formattedAmount.length);
	return `${label}${' '.repeat(gap)}${formattedAmount}`;
}

/**
 * Builds a formatted plain-text copy of the payslip.
 */
export function buildPayslipPlainText(state: PayslipFormState): string {
	const totals = calculatePayslipTotals(state);
	const companyHeading = (state.companyName.trim() || 'RapidClean Illawarra').toUpperCase();
	const payPeriodText = state.payPeriod.trim() || '[Pay period]';
	const paymentDateText = formatLongDate(state.paymentDate) || '[Payment date]';
	const dateIssuedText = formatLongDate(state.dateIssued);
	const certificationBody = state.certificationText.trim() || DEFAULT_CERTIFICATION_TEXT;
	const audSummary = calculateAudSummary({
		phpAmount: totals.netPay,
		exchangeRate: state.exchangeRate
	});

	const lines: string[] = [
		centerText(companyHeading),
		centerText('PAYSLIP'),
		PLAIN_TEXT_DIVIDER,
		`Employee Name: ${state.employeeName.trim()}`,
		`Position:      ${state.position.trim()}`,
		`Pay Period:    ${payPeriodText}`,
		`Payment Date:  ${paymentDateText}`,
		'',
		'EARNINGS',
		...(totals.hourlyRate > 0
			? [
					formatAmountLine(
						'Hourly Rate:',
						formatMoney(totals.hourlyRate, state.currencyPrefix)
					)
				]
			: []),
		...(totals.totalHours > 0
			? [formatAmountLine('Total Hours:', formatHours(totals.totalHours))]
			: []),
		formatAmountLine('Basic Salary:', formatMoney(totals.basicSalary, state.currencyPrefix)),
		formatAmountLine('Overtime:', formatMoney(totals.overtime, state.currencyPrefix)),
		formatAmountLine('Gross Pay:', formatMoney(totals.grossPay, state.currencyPrefix)),
		'',
		'DEDUCTIONS',
		formatAmountLine(
			'Total Deductions:',
			formatMoney(totals.totalDeductions, state.currencyPrefix)
		),
		'',
		formatAmountLine('NET PAY:', formatMoney(totals.netPay, state.currencyPrefix)),
		...(audSummary
			? [
					'',
					'PAYROLL SUMMARY (AUD)',
					formatAmountLine(
						'Exchange Rate (1 AUD):',
						`₱${formatExchangeRate(audSummary.exchangeRate)} PHP`
					),
					formatAmountLine(
						'Total Pay (AUD):',
						formatMoney(audSummary.audTotal, 'AUD $')
					)
				]
			: []),
		PLAIN_TEXT_DIVIDER,
		'',
		'CERTIFIED TRUE COPY',
		certificationBody,
		`Certified by: ${SIGNATURE_UNDERLINE}`
	];

	if (state.certifier.name.trim()) lines.push(`Printed Name: ${state.certifier.name.trim()}`);
	if (state.certifier.title.trim()) lines.push(`Title / Position: ${state.certifier.title.trim()}`);
	lines.push(`Date: ${dateIssuedText}`);
	if (state.certifier.contact.trim()) {
		lines.push(`Company Contact: ${state.certifier.contact.trim()}`);
	}

	const footerLines = [
		state.companyAddress.trim(),
		state.companyEmail.trim(),
		state.companyPhone.trim()
	].filter(Boolean);
	if (footerLines.length > 0) {
		lines.push('', ...footerLines);
	}

	return lines.join('\n');
}

/**
 * Applies a payslip preset while preserving company, currency, certification, and certifier fields.
 */
export function applyPayslipPreset(
	state: PayslipFormState,
	preset: PayslipPreset
): PayslipFormState {
	return {
		...state,
		employeeName: preset.employeeName,
		position: preset.position,
		payPeriod: preset.payPeriod,
		paymentDate: preset.paymentDate,
		hourlyRate: preset.hourlyRate,
		hoursWorked: preset.hoursWorked,
		overtimeHours: preset.overtimeHours,
		basicSalary: preset.basicSalary,
		overtime: preset.overtime,
		totalDeductions: preset.totalDeductions,
		exchangeRate: preset.exchangeRate,
		exchangeRateDate: preset.exchangeRateDate,
		dateIssued: preset.dateIssued,
		certifier: { ...state.certifier }
	};
}

/**
 * Returns the ID of the preset matching the current form values, or null if customized.
 */
export function findMatchingPayslipPresetId(
	state: PayslipFormState,
	presets: readonly PayslipPreset[] = PAYSLIP_PRESETS
): string | null {
	const employee = state.employeeName.trim();
	const position = state.position.trim();
	const payPeriod = state.payPeriod.trim();
	const paymentDate = state.paymentDate.trim();
	const dateIssued = state.dateIssued.trim();
	const stateTotals = calculatePayslipTotals(state);
	const stateExchangeRate = parseExchangeRateInput(state.exchangeRate);

	for (const preset of presets) {
		if (
			employee !== preset.employeeName ||
			position !== preset.position ||
			payPeriod !== preset.payPeriod ||
			paymentDate !== preset.paymentDate ||
			dateIssued !== preset.dateIssued
		) {
			continue;
		}

		const presetTotals = calculatePayslipTotals(preset);
		const presetExchangeRate = parseExchangeRateInput(preset.exchangeRate);
		if (
			stateTotals.hourlyRate === presetTotals.hourlyRate &&
			stateTotals.hoursWorked === presetTotals.hoursWorked &&
			stateTotals.overtimeHours === presetTotals.overtimeHours &&
			stateTotals.basicSalary === presetTotals.basicSalary &&
			stateTotals.overtime === presetTotals.overtime &&
			stateTotals.totalDeductions === presetTotals.totalDeductions &&
			stateExchangeRate === presetExchangeRate
		) {
			return preset.id;
		}
	}

	return null;
}
