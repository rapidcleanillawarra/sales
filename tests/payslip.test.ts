import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	DEFAULT_APRIL_SIGNATURE_URL,
	DEFAULT_CERTIFICATION_TEXT,
	DEFAULT_COMPANY_LOGO_URL,
	DEFAULT_CURRENCY_PREFIX,
	DEFAULT_FOOTER_LOGO_URL,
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
	getLocalIsoDate,
	parseExchangeRateInput,
	parseHoursInput,
	parseMoneyInput
} from '../src/lib/payslip.ts';

describe('payslip helpers', () => {
	describe('getLocalIsoDate and createDefaultPayslipState', () => {
		it('formats local calendar date without UTC shift', () => {
			const localDate = new Date(2026, 11, 10, 23, 45, 0);
			assert.equal(getLocalIsoDate(localDate), '2026-12-10');
		});

		it('initializes defaults matching RapidClean Illawarra payslip specification', () => {
			const now = new Date(2026, 11, 10, 10, 0, 0);
			const state = createDefaultPayslipState(now);

			assert.equal(state.companyName, 'RapidClean Illawarra');
			assert.equal(state.logoUrl, DEFAULT_COMPANY_LOGO_URL);
			assert.equal(state.footerLogoUrl, DEFAULT_FOOTER_LOGO_URL);
			assert.equal(state.companyAddress, '112a Industrial Road, Oak Flats NSW 2529');
			assert.equal(state.companyEmail, 'orders@rapidcleanillawarra.com.au');
			assert.equal(state.companyPhone, '(02) 4227 2833');
			assert.equal(state.employeeName, 'Joeven Cerveza');
			assert.equal(state.position, 'Marketing & IT Manager');
			assert.equal(state.payPeriod, '');
			assert.equal(state.paymentDate, '');
			assert.equal(state.hourlyRate, '');
			assert.equal(state.hoursWorked, '');
			assert.equal(state.overtimeHours, '');
			assert.equal(state.basicSalary, '');
			assert.equal(state.overtime, '');
			assert.equal(state.totalDeductions, '');
			assert.equal(state.currencyPrefix, DEFAULT_CURRENCY_PREFIX);
			assert.equal(state.exchangeRate, '');
			assert.equal(state.exchangeRateDate, '');
			assert.equal(state.certificationText, DEFAULT_CERTIFICATION_TEXT);
			assert.equal(state.dateIssued, '2026-12-10');
			assert.deepEqual(state.certifier, {
				name: 'April De Fiesta',
				title: 'Accounts Officer',
				contact: 'accounts@rapidcleanillawarra.com.au',
				signatureUrl: DEFAULT_APRIL_SIGNATURE_URL
			});
		});
	});

	describe('parseMoneyInput', () => {
		it('parses formatted currency strings and rounds to 2 decimals', () => {
			assert.equal(parseMoneyInput('12,345.67'), 12345.67);
			assert.equal(parseMoneyInput(' $ 4,500.5 '), 4500.5);
			assert.equal(parseMoneyInput('AUD 1,200.129'), 1200.13);
			assert.equal(parseMoneyInput('PHP ₱980.00'), 980);
		});

		it('returns 0 for blank, invalid, or negative inputs', () => {
			assert.equal(parseMoneyInput(''), 0);
			assert.equal(parseMoneyInput('   '), 0);
			assert.equal(parseMoneyInput('abc'), 0);
			assert.equal(parseMoneyInput('-500'), 0);
		});
	});

	describe('calculatePayslipTotals', () => {
		it('computes Gross Pay and Net Pay accurately avoiding floating-point drift', () => {
			const totals = calculatePayslipTotals({
				basicSalary: '0.1',
				overtime: '0.2',
				totalDeductions: '0.05'
			});

			assert.equal(totals.basicSalary, 0.1);
			assert.equal(totals.overtime, 0.2);
			assert.equal(totals.grossPay, 0.3);
			assert.equal(totals.totalDeductions, 0.05);
			assert.equal(totals.netPay, 0.25);
		});

		it('allows Net Pay to go negative when deductions exceed gross pay', () => {
			const totals = calculatePayslipTotals({
				basicSalary: '1,000.00',
				overtime: '200.00',
				totalDeductions: '1,500.50'
			});

			assert.equal(totals.grossPay, 1200);
			assert.equal(totals.netPay, -300.5);
		});
	});

	describe('formatMoney', () => {
		it('formats amounts with comma separators, 2 decimals, and optional prefix', () => {
			assert.equal(formatMoney(12345.6), '12,345.60');
			assert.equal(formatMoney(12345.67, '$'), '$12,345.67');
			assert.equal(formatMoney(1234.5, 'AUD $'), 'AUD $1,234.50');
			assert.equal(formatMoney(-450.25, '$'), '-$450.25');
			assert.equal(formatMoney(-450.25, ''), '-450.25');
		});
	});

	describe('formatLongDate', () => {
		it('formats ISO YYYY-MM-DD dates into D MMMM YYYY without leading zero', () => {
			assert.equal(formatLongDate('2026-12-10'), '10 December 2026');
			assert.equal(formatLongDate('2026-01-05'), '5 January 2026');
		});

		it('handles empty and non-ISO fallback values safely', () => {
			assert.equal(formatLongDate(''), '');
			assert.equal(formatLongDate('   '), '');
			assert.equal(formatLongDate('2026-02-31'), '2026-02-31');
			assert.equal(formatLongDate('10 Dec 2026'), '10 Dec 2026');
		});
	});

	describe('buildPayslipDocumentTitle', () => {
		it('builds descriptive titles based on available employee and pay period', () => {
			const state = createDefaultPayslipState(new Date(2026, 11, 10));
			assert.equal(buildPayslipDocumentTitle(state), 'Payslip - Joeven Cerveza');

			state.payPeriod = '1-15 Dec 2026';
			assert.equal(buildPayslipDocumentTitle(state), 'Payslip - Joeven Cerveza - 1-15 Dec 2026');

			state.employeeName = '';
			assert.equal(buildPayslipDocumentTitle(state), 'RapidClean Illawarra - Payslip');
		});
	});

	describe('buildPayslipPlainText', () => {
		it('renders all sections, calculated amounts, and certification details in order', () => {
			const state = createDefaultPayslipState(new Date(2026, 11, 10));
			state.payPeriod = '1 December 2026 - 15 December 2026';
			state.paymentDate = '2026-12-15';
			state.basicSalary = '5000';
			state.overtime = '500';
			state.totalDeductions = '750.25';

			const output = buildPayslipPlainText(state);
			const expectedTokens = [
				'RAPIDCLEAN ILLAWARRA',
				'PAYSLIP',
				'Employee Name: Joeven Cerveza',
				'Position:      Marketing & IT Manager',
				'Pay Period:    1 December 2026 - 15 December 2026',
				'Payment Date:  15 December 2026',
				'EARNINGS',
				'Basic Salary:',
				'₱5,000.00',
				'Overtime:',
				'₱500.00',
				'Gross Pay:',
				'₱5,500.00',
				'DEDUCTIONS',
				'Total Deductions:',
				'₱750.25',
				'NET PAY:',
				'₱4,749.75',
				'CERTIFIED TRUE COPY',
				DEFAULT_CERTIFICATION_TEXT,
				'Certified by: ___________________________',
				'Printed Name: April De Fiesta',
				'Title / Position: Accounts Officer',
				'Date: 10 December 2026',
				'Company Contact: accounts@rapidcleanillawarra.com.au',
				'112a Industrial Road, Oak Flats NSW 2529',
				'orders@rapidcleanillawarra.com.au',
				'(02) 4227 2833'
			];

			let cursor = -1;
			for (const token of expectedTokens) {
				const idx = output.indexOf(token, cursor + 1);
				assert.notEqual(idx, -1, `Expected token not found in order: ${token}`);
				cursor = idx;
			}
			assert.equal(output.includes('Luke John Richardson'), false);
			assert.equal(output.includes('General Manager'), false);
			assert.equal(output.includes('GST'), false);
		});

		it('renders optional Hourly Rate, Total Hours, and PAYROLL SUMMARY (AUD) lines when provided', () => {
			const state = applyPayslipPreset(
				createDefaultPayslipState(new Date(2026, 11, 10)),
				PAYSLIP_PRESETS[1]
			);
			const output = buildPayslipPlainText(state);
			assert.match(output, /Hourly Rate:\s+₱346\.15/);
			assert.match(output, /Total Hours:\s+90\.45/);
			assert.match(output, /PAYROLL SUMMARY \(AUD\)/);
			assert.match(output, /Exchange Rate \(1 AUD\):\s+₱43\.438 PHP/);
			assert.match(output, /Total Pay \(AUD\):\s+AUD \$720\.78/);
			assert.match(output, /CERTIFIED TRUE COPY/);
			assert.match(output, /Date: 1 October 2026/);
			assert.equal(output.includes('Luke John Richardson'), false);
			assert.equal(output.includes('GST'), false);
		});
	});

	describe('parseExchangeRateInput and calculateAudSummary', () => {
		it('parses exchange rates and computes cent-accurate AUD totals', () => {
			assert.equal(parseExchangeRateInput('44.616'), 44.616);
			assert.equal(parseExchangeRateInput(' 44.32049 '), 44.3205);
			assert.equal(parseExchangeRateInput('0'), 0);
			assert.equal(parseExchangeRateInput('-42'), 0);
			assert.equal(formatExchangeRate(44.32), '44.320');
			assert.equal(formatExchangeRate(44.616), '44.616');

			assert.equal(
				calculateAudSummary({ phpAmount: 29613.13, exchangeRate: '' }),
				null
			);

			assert.deepEqual(
				calculateAudSummary({ phpAmount: 29613.13, exchangeRate: '44.616' }),
				{
					exchangeRate: 44.616,
					audTotal: 663.73
				}
			);
		});
	});

	describe('parseHoursInput, formatHours, and calculateAmountFromHours', () => {
		it('parses hours safely and computes cent-accurate amounts from hours and rate', () => {
			assert.equal(parseHoursInput('85.55'), 85.55);
			assert.equal(parseHoursInput(' 1,000.5 '), 1000.5);
			assert.equal(parseHoursInput(''), 0);
			assert.equal(parseHoursInput('-5'), 0);
			assert.equal(formatHours(88), '88.00');
			assert.equal(formatHours(90.45), '90.45');

			assert.equal(calculateAmountFromHours('85.55', '346.15'), 29613.13);
			assert.equal(calculateAmountFromHours('2.45', '346.15'), 848.07);
			assert.equal(calculateAmountFromHours('0', '346.15'), 0);
			assert.equal(calculateAmountFromHours('80', ''), 0);
		});
	});

	describe('PAYSLIP_PRESETS, applyPayslipPreset, and findMatchingPayslipPresetId', () => {
		it('defines all 6 Remote Staff RCTI presets with exact hours, rates, and net totals', () => {
			assert.equal(PAYSLIP_PRESETS.length, 6);
			const totals = PAYSLIP_PRESETS.map((preset) => calculatePayslipTotals(preset).netPay);
			assert.deepEqual(totals, [29613.13, 31309.27, 27692, 33230.4, 27692, 30461.2]);

			const totalHours = PAYSLIP_PRESETS.map((preset) => calculatePayslipTotals(preset).totalHours);
			assert.deepEqual(totalHours, [85.55, 90.45, 80, 96, 80, 88]);

			for (const preset of PAYSLIP_PRESETS) {
				assert.equal(preset.hourlyRate, '346.15');
				assert.equal(
					calculateAmountFromHours(preset.hoursWorked, preset.hourlyRate),
					parseMoneyInput(preset.basicSalary)
				);
				assert.equal(
					calculateAmountFromHours(preset.overtimeHours, preset.hourlyRate),
					parseMoneyInput(preset.overtime)
				);
			}

			const audSummaries = PAYSLIP_PRESETS.map((preset) =>
				calculateAudSummary({
					phpAmount: calculatePayslipTotals(preset).netPay,
					exchangeRate: preset.exchangeRate
				})
			);
			assert.deepEqual(
				audSummaries.map((s) => s?.audTotal),
				[663.73, 720.78, 627.96, 749.78, 645.7, 718.53]
			);
			assert.deepEqual(
				PAYSLIP_PRESETS.map((preset) => preset.dateIssued),
				['2026-09-17', '2026-10-01', '2026-10-16', '2026-11-02', '2026-11-17', '2026-12-01']
			);
		});

		it('applies a preset while preserving company, currency, certification, and certifier', () => {
			const base = createDefaultPayslipState(new Date(2026, 11, 10));
			base.companyName = 'RapidClean Illawarra Pty Ltd';
			base.logoUrl = 'https://example.com/custom-logo.png';
			base.footerLogoUrl = 'https://example.com/custom-footer-logo.png';
			base.companyAddress = '123 Custom Street';
			base.companyEmail = 'payroll@example.com';
			base.companyPhone = '(02) 9999 0000';
			base.currencyPrefix = 'PHP ';
			base.dateIssued = '2026-12-10';
			base.certifier.name = 'Custom Officer';
			base.certifier.contact = 'custom-accounts@example.com';
			base.certifier.signatureUrl = 'https://example.com/custom-sig.png';

			const preset = PAYSLIP_PRESETS[3]; // Oct 16-31, 2026
			const updated = applyPayslipPreset(base, preset);

			assert.equal(updated.employeeName, 'Joeven Cerveza');
			assert.equal(updated.position, 'Marketing & IT Manager');
			assert.equal(updated.payPeriod, 'October 16 to 31, 2026');
			assert.equal(updated.paymentDate, '2026-11-03');
			assert.equal(updated.hourlyRate, '346.15');
			assert.equal(updated.hoursWorked, '88.00');
			assert.equal(updated.overtimeHours, '8.00');
			assert.equal(updated.basicSalary, '30461.20');
			assert.equal(updated.overtime, '2769.20');
			assert.equal(updated.totalDeductions, '0.00');
			assert.equal(updated.exchangeRate, '44.320');
			assert.equal(updated.exchangeRateDate, '2026-11-03');
			assert.equal(updated.dateIssued, '2026-11-02');

			assert.equal(updated.companyName, 'RapidClean Illawarra Pty Ltd');
			assert.equal(updated.logoUrl, 'https://example.com/custom-logo.png');
			assert.equal(updated.footerLogoUrl, 'https://example.com/custom-footer-logo.png');
			assert.equal(updated.companyAddress, '123 Custom Street');
			assert.equal(updated.companyEmail, 'payroll@example.com');
			assert.equal(updated.companyPhone, '(02) 9999 0000');
			assert.equal(updated.currencyPrefix, 'PHP ');
			assert.equal(updated.certifier.name, 'Custom Officer');
			assert.equal(updated.certifier.contact, 'custom-accounts@example.com');
			assert.equal(updated.certifier.signatureUrl, 'https://example.com/custom-sig.png');
			assert.notEqual(updated.certifier, base.certifier);
		});

		it('detects matching preset even with formatted money strings and returns null on edits', () => {
			const base = createDefaultPayslipState(new Date(2026, 11, 10));
			assert.equal(findMatchingPayslipPresetId(base), null);

			const applied = applyPayslipPreset(base, PAYSLIP_PRESETS[1]); // Sep 16-30, 2026
			assert.equal(findMatchingPayslipPresetId(applied), 'sep-16-30-2026');

			applied.basicSalary = '30,461.20';
			applied.overtime = '848.07';
			applied.totalDeductions = '';
			assert.equal(findMatchingPayslipPresetId(applied), 'sep-16-30-2026');

			applied.overtime = '900.00';
			assert.equal(findMatchingPayslipPresetId(applied), null);

			const resetApplied = applyPayslipPreset(base, PAYSLIP_PRESETS[1]);
			resetApplied.hoursWorked = '89.00';
			assert.equal(findMatchingPayslipPresetId(resetApplied), null);

			const rateEdited = applyPayslipPreset(base, PAYSLIP_PRESETS[1]);
			rateEdited.hourlyRate = '350.00';
			assert.equal(findMatchingPayslipPresetId(rateEdited), null);

			const fxEdited = applyPayslipPreset(base, PAYSLIP_PRESETS[1]);
			fxEdited.exchangeRate = '45.000';
			assert.equal(findMatchingPayslipPresetId(fxEdited), null);

			const issuedEdited = applyPayslipPreset(base, PAYSLIP_PRESETS[1]);
			issuedEdited.dateIssued = '2026-12-10';
			assert.equal(findMatchingPayslipPresetId(issuedEdited), null);
		});
	});
});
