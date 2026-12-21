import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import {
	formatPdfCurrency,
	formatPdfDate,
	formatPdfPercent,
	formatPdfQty,
	sanitizePdfText,
	type OrderPdfAddress,
	type OrderPdfDocument,
	type OrderPdfStatusBadgeTone
} from './order-pdf.ts';

export interface ResolvedPdfImageAsset {
	format: 'png' | 'jpg';
	bytes: Uint8Array;
}

export interface ResolvedPdfImages {
	logo: ResolvedPdfImageAsset | null;
	lineImagesByUrl: Record<string, ResolvedPdfImageAsset>;
}

const PAGE_WIDTH = 595.28; // A4 portrait width (pt)
const PAGE_HEIGHT = 841.89; // A4 portrait height (pt)
const MARGIN_X = 40;
const MARGIN_TOP = 36;
const FOOTER_RESERVE = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const BOTTOM_LIMIT = FOOTER_RESERVE + 8;

const COLORS = {
	emerald: rgb(0.016, 0.471, 0.341), // #047857
	emeraldLight: rgb(0.925, 0.992, 0.961), // #ecfdf5
	emeraldBorder: rgb(0.655, 0.953, 0.816), // #a7f3d0
	slate900: rgb(0.059, 0.09, 0.165), // #0f172a
	slate700: rgb(0.2, 0.255, 0.333), // #334155
	slate500: rgb(0.392, 0.455, 0.545), // #64748b
	slate400: rgb(0.58, 0.639, 0.722), // #94a3b8
	slate300: rgb(0.796, 0.835, 0.882), // #cbd5e1
	slate200: rgb(0.886, 0.91, 0.941), // #e2e8f0
	slate100: rgb(0.945, 0.961, 0.976), // #f1f5f9
	slate50: rgb(0.973, 0.98, 0.988), // #f8fafc
	white: rgb(1, 1, 1),
	redText: rgb(0.725, 0.11, 0.11), // #b91c1c
	redBg: rgb(0.996, 0.949, 0.949), // #fef2f2
	redBorder: rgb(0.996, 0.792, 0.792), // #fecaca
	amberText: rgb(0.706, 0.325, 0.035), // #b45309
	amberBg: rgb(1, 0.984, 0.922), // #fffbeb
	amberBorder: rgb(0.992, 0.902, 0.541) // #fde68a
};

function badgeColors(tone: OrderPdfStatusBadgeTone) {
	switch (tone) {
		case 'emerald':
			return { bg: COLORS.emeraldLight, border: COLORS.emeraldBorder, text: COLORS.emerald };
		case 'amber':
			return { bg: COLORS.amberBg, border: COLORS.amberBorder, text: COLORS.amberText };
		case 'red':
			return { bg: COLORS.redBg, border: COLORS.redBorder, text: COLORS.redText };
		case 'slate':
		default:
			return { bg: COLORS.slate100, border: COLORS.slate300, text: COLORS.slate700 };
	}
}

function breakLongWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
	const chunks: string[] = [];
	let current = '';
	for (const char of word) {
		const candidate = current + char;
		if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
			chunks.push(current);
			current = char;
		} else {
			current = candidate;
		}
	}
	if (current) {
		chunks.push(current);
	}
	return chunks.length > 0 ? chunks : [''];
}

function wrapTextLines(
	rawText: string,
	font: PDFFont,
	size: number,
	maxWidth: number
): string[] {
	const sanitized = sanitizePdfText(rawText);
	if (!sanitized) return [];
	const safeMaxWidth = Math.max(20, maxWidth);
	const paragraphs = sanitized.split('\n');
	const lines: string[] = [];

	for (const paragraph of paragraphs) {
		const trimmed = paragraph.trim();
		if (!trimmed) {
			lines.push('');
			continue;
		}
		const words = trimmed.split(/\s+/);
		let currentLine = '';

		for (const word of words) {
			const candidate = currentLine ? `${currentLine} ${word}` : word;
			if (font.widthOfTextAtSize(candidate, size) <= safeMaxWidth) {
				currentLine = candidate;
				continue;
			}

			if (currentLine) {
				lines.push(currentLine);
				currentLine = '';
			}

			if (font.widthOfTextAtSize(word, size) <= safeMaxWidth) {
				currentLine = word;
			} else {
				const parts = breakLongWord(word, font, size, safeMaxWidth);
				for (let i = 0; i < parts.length - 1; i++) {
					lines.push(parts[i]);
				}
				currentLine = parts[parts.length - 1] ?? '';
			}
		}

		if (currentLine) {
			lines.push(currentLine);
		}
	}

	return lines;
}

function fitDimensions(
	width: number,
	height: number,
	maxWidth: number,
	maxHeight: number
): { width: number; height: number } {
	if (width <= 0 || height <= 0) {
		return { width: 0, height: 0 };
	}
	const factor = Math.min(maxWidth / width, maxHeight / height);
	if (!Number.isFinite(factor) || factor <= 0) {
		return { width: 0, height: 0 };
	}
	return {
		width: width * factor,
		height: height * factor
	};
}

function drawRightText(
	page: PDFPage,
	text: string,
	rightX: number,
	y: number,
	font: PDFFont,
	size: number,
	color = COLORS.slate900
) {
	const safeText = sanitizePdfText(text).replace(/\n/g, ' ');
	if (!safeText) return;
	const textWidth = font.widthOfTextAtSize(safeText, size);
	page.drawText(safeText, {
		x: rightX - textWidth,
		y,
		size,
		font,
		color
	});
}

function drawCenteredText(
	page: PDFPage,
	text: string,
	centerX: number,
	y: number,
	font: PDFFont,
	size: number,
	color = COLORS.slate900
) {
	const safeText = sanitizePdfText(text).replace(/\n/g, ' ');
	if (!safeText) return;
	const textWidth = font.widthOfTextAtSize(safeText, size);
	page.drawText(safeText, {
		x: centerX - textWidth / 2,
		y,
		size,
		font,
		color
	});
}

async function embedAssetSafely(
	pdfDoc: PDFDocument,
	asset: ResolvedPdfImageAsset | null | undefined
): Promise<PDFImage | null> {
	if (!asset || asset.bytes.byteLength === 0) return null;
	try {
		return asset.format === 'png'
			? await pdfDoc.embedPng(asset.bytes)
			: await pdfDoc.embedJpg(asset.bytes);
	} catch {
		return null;
	}
}

function buildAddressDisplayRows(address: OrderPdfAddress): Array<{ text: string; bold?: boolean }> {
	const rows: Array<{ text: string; bold?: boolean }> = [];
	if (address.company) {
		rows.push({ text: address.company, bold: true });
	}
	if (address.contactName) {
		rows.push({ text: address.contactName, bold: !address.company });
	}
	for (const line of address.lines) {
		rows.push({ text: line });
	}
	if (address.phone) {
		rows.push({ text: `Tel: ${address.phone}` });
	}
	if (address.email) {
		rows.push({ text: address.email });
	}
	return rows;
}

export async function renderOrderPdfBytes(
	doc: OrderPdfDocument,
	images?: ResolvedPdfImages
): Promise<Uint8Array> {
	const pdfDoc = await PDFDocument.create();
	pdfDoc.setTitle(sanitizePdfText(`${doc.headerMeta.documentTitle} ${doc.displayOrderNumber}`));
	pdfDoc.setCreator(sanitizePdfText(doc.company.companyName));
	pdfDoc.setProducer('pdf-lib');

	const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
	const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

	const logoImage = await embedAssetSafely(pdfDoc, images?.logo);
	const embeddedLineImages = new Map<string, PDFImage>();

	if (images?.lineImagesByUrl) {
		const uniqueUrls = [...new Set(doc.lines.map((line) => line.imageUrl).filter((u): u is string => Boolean(u)))];
		await Promise.all(
			uniqueUrls.map(async (url) => {
				const embedded = await embedAssetSafely(pdfDoc, images.lineImagesByUrl[url]);
				if (embedded) {
					embeddedLineImages.set(url, embedded);
				}
			})
		);
	}

	let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
	let y = PAGE_HEIGHT - MARGIN_TOP;

	// Page 1 top emerald brand accent stripe
	page.drawRectangle({
		x: 0,
		y: PAGE_HEIGHT - 5,
		width: PAGE_WIDTH,
		height: 5,
		color: COLORS.emerald
	});

	function startNewPage() {
		page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
		y = PAGE_HEIGHT - MARGIN_TOP;
	}

	// 1. Header Section (Company Info on left, Document Title + Ref + Status Badge on right)
	const headerTopY = y;
	const leftColumnMaxWidth = 310;
	let leftY = headerTopY;

	if (logoImage) {
		const logoDims = fitDimensions(logoImage.width, logoImage.height, 155, 42);
		page.drawImage(logoImage, {
			x: MARGIN_X,
			y: leftY - logoDims.height,
			width: logoDims.width,
			height: logoDims.height
		});
		leftY -= logoDims.height + 8;

		const companyNameLines = wrapTextLines(doc.company.companyName, boldFont, 9.5, leftColumnMaxWidth);
		for (const line of companyNameLines) {
			page.drawText(line, { x: MARGIN_X, y: leftY - 8, size: 9.5, font: boldFont, color: COLORS.slate900 });
			leftY -= 12;
		}
	} else {
		const companyHeadingLines = wrapTextLines(doc.company.companyName, boldFont, 15, leftColumnMaxWidth);
		for (const line of companyHeadingLines) {
			page.drawText(line, { x: MARGIN_X, y: leftY - 13, size: 15, font: boldFont, color: COLORS.slate900 });
			leftY -= 18;
		}
		leftY -= 2;
	}

	const companyDetailLines: string[] = [];
	if (doc.company.abnAcn) {
		companyDetailLines.push(`ABN / ACN: ${doc.company.abnAcn}`);
	}
	companyDetailLines.push(...doc.company.addressLines);
	const contactParts = [doc.company.phone, doc.company.email].filter(Boolean).join('  ·  ');
	if (contactParts) {
		companyDetailLines.push(contactParts);
	}
	if (doc.company.website) {
		companyDetailLines.push(doc.company.website);
	}

	for (const detailLine of companyDetailLines) {
		const wrapped = wrapTextLines(detailLine, regularFont, 8.2, leftColumnMaxWidth);
		for (const line of wrapped) {
			page.drawText(line, { x: MARGIN_X, y: leftY - 7, size: 8.2, font: regularFont, color: COLORS.slate500 });
			leftY -= 11;
		}
	}

	// Right side: Document Title, Ref, optional Status Badge
	let rightY = headerTopY;
	drawRightText(page, doc.headerMeta.documentTitle, PAGE_WIDTH - MARGIN_X, rightY - 19, boldFont, 22, COLORS.emerald);
	rightY -= 28;

	drawRightText(
		page,
		doc.displayOrderNumber,
		PAGE_WIDTH - MARGIN_X,
		rightY - 10,
		boldFont,
		11,
		COLORS.slate900
	);
	rightY -= 17;

	if (doc.headerMeta.statusBadge) {
		const badge = doc.headerMeta.statusBadge;
		const palette = badgeColors(badge.tone);
		const labelText = sanitizePdfText(badge.label);
		const badgeFontSize = 7.5;
		const badgeTextWidth = boldFont.widthOfTextAtSize(labelText, badgeFontSize);
		const badgeWidth = badgeTextWidth + 16;
		const badgeHeight = 16;
		const badgeX = PAGE_WIDTH - MARGIN_X - badgeWidth;
		const badgeY = rightY - badgeHeight;

		page.drawRectangle({
			x: badgeX,
			y: badgeY,
			width: badgeWidth,
			height: badgeHeight,
			color: palette.bg,
			borderColor: palette.border,
			borderWidth: 0.8
		});
		page.drawText(labelText, {
			x: badgeX + 8,
			y: badgeY + 5,
			size: badgeFontSize,
			font: boldFont,
			color: palette.text
		});
		rightY -= badgeHeight + 6;
	}

	y = Math.min(leftY, rightY) - 12;

	// Header divider line
	page.drawLine({
		start: { x: MARGIN_X, y },
		end: { x: PAGE_WIDTH - MARGIN_X, y },
		thickness: 1,
		color: COLORS.slate200
	});
	y -= 14;

	// 2. Cancelled Notice Banner
	if (doc.headerMeta.isCancelled) {
		const bannerHeight = 28;
		page.drawRectangle({
			x: MARGIN_X,
			y: y - bannerHeight,
			width: CONTENT_WIDTH,
			height: bannerHeight,
			color: COLORS.redBg,
			borderColor: COLORS.redBorder,
			borderWidth: 1
		});
		page.drawText(
			sanitizePdfText(`CANCELLED — This ${doc.orderType.toLowerCase()} has been cancelled.`),
			{
				x: MARGIN_X + 12,
				y: y - bannerHeight + 10,
				size: 9,
				font: boldFont,
				color: COLORS.redText
			}
		);
		y -= bannerHeight + 12;
	}

	// 3. Metadata Strip
	const issuedDate = formatPdfDate(doc.createdAt);
	const requiredDate = formatPdfDate(doc.dateRequired);
	const metadataItems: Array<{ label: string; value: string }> = [
		{ label: doc.headerMeta.referenceLabel, value: doc.displayOrderNumber }
	];
	if (issuedDate) {
		metadataItems.push({ label: doc.headerMeta.dateLabel, value: issuedDate });
	}
	if (requiredDate) {
		metadataItems.push({ label: 'Date Required', value: requiredDate });
	}
	if (doc.purchaseOrderNumber) {
		metadataItems.push({ label: 'Purchase Order #', value: doc.purchaseOrderNumber });
	}
	if (doc.shippingOption) {
		metadataItems.push({ label: 'Delivery Method', value: doc.shippingOption });
	}

	const metaGap = 10;
	const metaInnerPaddingX = 12;
	const metaInnerPaddingY = 9;
	const metaCols = Math.min(metadataItems.length, 4);
	const metaColWidth = (CONTENT_WIDTH - metaInnerPaddingX * 2 - metaGap * (metaCols - 1)) / metaCols;
	const metaRows: Array<Array<{ label: string; value: string; lines: string[] }>> = [];

	for (let i = 0; i < metadataItems.length; i += metaCols) {
		const chunk = metadataItems.slice(i, i + metaCols).map((item) => ({
			...item,
			lines: wrapTextLines(item.value, boldFont, 9, metaColWidth)
		}));
		metaRows.push(chunk);
	}

	let metaBoxHeight = metaInnerPaddingY * 2;
	const metaRowHeights = metaRows.map((row) => {
		const maxLines = Math.max(...row.map((item) => Math.max(1, item.lines.length)));
		return 10 + maxLines * 11;
	});
	metaBoxHeight += metaRowHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, metaRows.length - 1) * 8;

	page.drawRectangle({
		x: MARGIN_X,
		y: y - metaBoxHeight,
		width: CONTENT_WIDTH,
		height: metaBoxHeight,
		color: COLORS.slate50,
		borderColor: COLORS.slate200,
		borderWidth: 0.75
	});

	let metaCursorY = y - metaInnerPaddingY;
	for (let r = 0; r < metaRows.length; r++) {
		const row = metaRows[r];
		for (let c = 0; c < row.length; c++) {
			const item = row[c];
			const cellX = MARGIN_X + metaInnerPaddingX + c * (metaColWidth + metaGap);
			page.drawText(sanitizePdfText(item.label.toUpperCase()), {
				x: cellX,
				y: metaCursorY - 7,
				size: 6.8,
				font: boldFont,
				color: COLORS.slate500
			});
			let valueY = metaCursorY - 18;
			for (const line of item.lines) {
				page.drawText(line, {
					x: cellX,
					y: valueY,
					size: 9,
					font: boldFont,
					color: COLORS.slate900
				});
				valueY -= 11;
			}
		}
		metaCursorY -= metaRowHeights[r] + (r < metaRows.length - 1 ? 8 : 0);
	}

	y -= metaBoxHeight + 14;

	// 4. Billing & Delivery Address Cards
	const addressCards: Array<{ title: string; rows: Array<{ text: string; bold?: boolean }> }> = [];
	if (doc.billingAddress) {
		addressCards.push({ title: 'BILLING DETAILS', rows: buildAddressDisplayRows(doc.billingAddress) });
	}
	if (doc.shippingAddress) {
		addressCards.push({ title: 'DELIVERY ADDRESS', rows: buildAddressDisplayRows(doc.shippingAddress) });
	}

	if (addressCards.length > 0) {
		const cardGap = 12;
		const cardWidth =
			addressCards.length === 2 ? (CONTENT_WIDTH - cardGap) / 2 : CONTENT_WIDTH / 2 - cardGap / 2;
		const cardPadding = 11;
		const textMaxWidth = cardWidth - cardPadding * 2;

		const preparedCards = addressCards.map((card) => {
			const wrappedRows: Array<{ text: string; bold: boolean }> = [];
			for (const row of card.rows) {
				const font = row.bold ? boldFont : regularFont;
				const wrapped = wrapTextLines(row.text, font, 8.6, textMaxWidth);
				for (const line of wrapped) {
					wrappedRows.push({ text: line, bold: Boolean(row.bold) });
				}
			}
			const height = cardPadding * 2 + 12 + wrappedRows.length * 11.5;
			return { title: card.title, wrappedRows, height };
		});

		const maxCardHeight = Math.max(...preparedCards.map((card) => card.height));

		for (let i = 0; i < preparedCards.length; i++) {
			const card = preparedCards[i];
			const cardX = MARGIN_X + i * (cardWidth + cardGap);
			page.drawRectangle({
				x: cardX,
				y: y - maxCardHeight,
				width: cardWidth,
				height: maxCardHeight,
				color: COLORS.slate50,
				borderColor: COLORS.slate200,
				borderWidth: 0.75
			});
			page.drawText(card.title, {
				x: cardX + cardPadding,
				y: y - cardPadding - 7,
				size: 7.2,
				font: boldFont,
				color: COLORS.slate500
			});
			let rowY = y - cardPadding - 20;
			for (const line of card.wrappedRows) {
				page.drawText(line.text, {
					x: cardX + cardPadding,
					y: rowY,
					size: 8.6,
					font: line.bold ? boldFont : regularFont,
					color: line.bold ? COLORS.slate900 : COLORS.slate700
				});
				rowY -= 11.5;
			}
		}

		y -= maxCardHeight + 16;
	}

	// 5. Line Items Table
	const hasDiscounts = doc.hasDiscounts;
	const qtyWidth = 42;
	const unitPriceWidth = 68;
	const discountWidth = hasDiscounts ? 66 : 0;
	const totalWidth = 72;
	const itemWidth = CONTENT_WIDTH - qtyWidth - unitPriceWidth - discountWidth - totalWidth;

	const colX = {
		item: MARGIN_X,
		qtyRight: MARGIN_X + itemWidth + qtyWidth,
		unitPriceRight: MARGIN_X + itemWidth + qtyWidth + unitPriceWidth,
		discountRight: MARGIN_X + itemWidth + qtyWidth + unitPriceWidth + discountWidth,
		totalRight: PAGE_WIDTH - MARGIN_X
	};

	const TABLE_HEADER_HEIGHT = 24;
	const THUMB_SIZE = 32;

	function drawTableHeader() {
		page.drawRectangle({
			x: MARGIN_X,
			y: y - TABLE_HEADER_HEIGHT,
			width: CONTENT_WIDTH,
			height: TABLE_HEADER_HEIGHT,
			color: COLORS.slate100,
			borderColor: COLORS.slate200,
			borderWidth: 0.75
		});
		const textY = y - TABLE_HEADER_HEIGHT + 8.5;
		page.drawText('ITEM', { x: colX.item + 10, y: textY, size: 7.5, font: boldFont, color: COLORS.slate500 });
		drawRightText(page, 'QTY', colX.qtyRight - 8, textY, boldFont, 7.5, COLORS.slate500);
		drawRightText(page, 'UNIT PRICE', colX.unitPriceRight - 8, textY, boldFont, 7.5, COLORS.slate500);
		if (hasDiscounts) {
			drawRightText(page, 'DISCOUNT', colX.discountRight - 8, textY, boldFont, 7.5, COLORS.slate500);
		}
		drawRightText(page, 'TOTAL', colX.totalRight - 10, textY, boldFont, 7.5, COLORS.slate500);
		y -= TABLE_HEADER_HEIGHT;
	}

	if (y - TABLE_HEADER_HEIGHT - 36 < BOTTOM_LIMIT) {
		startNewPage();
	}
	drawTableHeader();

	if (doc.lines.length === 0) {
		const emptyHeight = 42;
		page.drawRectangle({
			x: MARGIN_X,
			y: y - emptyHeight,
			width: CONTENT_WIDTH,
			height: emptyHeight,
			color: COLORS.white,
			borderColor: COLORS.slate200,
			borderWidth: 0.75
		});
		drawCenteredText(
			page,
			`No line items on this ${doc.orderType.toLowerCase()}.`,
			MARGIN_X + CONTENT_WIDTH / 2,
			y - emptyHeight / 2 - 3,
			regularFont,
			9,
			COLORS.slate500
		);
		y -= emptyHeight;
	} else {
		for (const line of doc.lines) {
			const titleRaw = line.title || line.sku || 'Item';
			const textColX = colX.item + 10 + THUMB_SIZE + 9;
			const textColWidth = itemWidth - (10 + THUMB_SIZE + 9 + 8);
			const titleLines = wrapTextLines(titleRaw, boldFont, 8.8, textColWidth);
			const skuLines = line.sku
				? wrapTextLines(`SKU: ${line.sku}`, regularFont, 7.5, textColWidth)
				: [];
			const textHeight = titleLines.length * 11 + (skuLines.length > 0 ? 2 + skuLines.length * 9.5 : 0);
			const discountLines = hasDiscounts
				? wrapTextLines(line.discountLabel, regularFont, 8.2, discountWidth - 10)
				: [];
			const numericHeight = discountLines.length * 10.5;
			const contentHeight = Math.max(THUMB_SIZE, textHeight, numericHeight);
			const rowHeight = Math.max(46, contentHeight + 14);

			if (y - rowHeight < BOTTOM_LIMIT) {
				startNewPage();
				drawTableHeader();
			}

			const rowBottomY = y - rowHeight;

			// Row outer left/right/bottom border
			page.drawLine({
				start: { x: MARGIN_X, y },
				end: { x: MARGIN_X, y: rowBottomY },
				thickness: 0.75,
				color: COLORS.slate200
			});
			page.drawLine({
				start: { x: PAGE_WIDTH - MARGIN_X, y },
				end: { x: PAGE_WIDTH - MARGIN_X, y: rowBottomY },
				thickness: 0.75,
				color: COLORS.slate200
			});
			page.drawLine({
				start: { x: MARGIN_X, y: rowBottomY },
				end: { x: PAGE_WIDTH - MARGIN_X, y: rowBottomY },
				thickness: 0.75,
				color: COLORS.slate200
			});

			// Thumbnail frame
			const thumbX = colX.item + 10;
			const thumbY = y - 7 - THUMB_SIZE;
			const embeddedThumb = line.imageUrl ? embeddedLineImages.get(line.imageUrl) : null;

			if (embeddedThumb) {
				page.drawRectangle({
					x: thumbX,
					y: thumbY,
					width: THUMB_SIZE,
					height: THUMB_SIZE,
					color: COLORS.white,
					borderColor: COLORS.slate200,
					borderWidth: 0.75
				});
				const dims = fitDimensions(
					embeddedThumb.width,
					embeddedThumb.height,
					THUMB_SIZE - 4,
					THUMB_SIZE - 4
				);
				page.drawImage(embeddedThumb, {
					x: thumbX + (THUMB_SIZE - dims.width) / 2,
					y: thumbY + (THUMB_SIZE - dims.height) / 2,
					width: dims.width,
					height: dims.height
				});
			} else {
				page.drawRectangle({
					x: thumbX,
					y: thumbY,
					width: THUMB_SIZE,
					height: THUMB_SIZE,
					color: COLORS.slate50,
					borderColor: COLORS.slate300,
					borderWidth: 0.6
				});
				drawCenteredText(page, 'NO IMG', thumbX + THUMB_SIZE / 2, thumbY + 13.5, boldFont, 5.5, COLORS.slate400);
			}

			// Title + SKU
			let textY = y - 16;
			for (const tLine of titleLines) {
				page.drawText(tLine, {
					x: textColX,
					y: textY,
					size: 8.8,
					font: boldFont,
					color: COLORS.slate900
				});
				textY -= 11;
			}
			if (skuLines.length > 0) {
				textY -= 1.5;
				for (const sLine of skuLines) {
					page.drawText(sLine, {
						x: textColX,
						y: textY,
						size: 7.5,
						font: regularFont,
						color: COLORS.slate500
					});
					textY -= 9.5;
				}
			}

			// Numeric columns aligned with first text line
			const numY = y - 16;
			drawRightText(page, formatPdfQty(line.qty), colX.qtyRight - 8, numY, regularFont, 8.8, COLORS.slate900);
			drawRightText(
				page,
				formatPdfCurrency(line.unitPrice),
				colX.unitPriceRight - 8,
				numY,
				regularFont,
				8.8,
				COLORS.slate900
			);
			if (hasDiscounts) {
				let discY = numY;
				for (const dLine of discountLines) {
					drawRightText(
						page,
						dLine,
						colX.discountRight - 8,
						discY,
						regularFont,
						8.2,
						line.hasDiscount ? COLORS.emerald : COLORS.slate500
					);
					discY -= 10.5;
				}
			}
			drawRightText(
				page,
				formatPdfCurrency(line.lineTotal),
				colX.totalRight - 10,
				numY,
				boldFont,
				8.8,
				COLORS.slate900
			);

			y = rowBottomY;
		}
	}

	y -= 16;

	// 6. Totals Summary (right-aligned, kept together across page breaks)
	const totalsRows: Array<{ label: string; value: string; color?: ReturnType<typeof rgb>; bold?: boolean }> = [
		{ label: 'Product Subtotal', value: formatPdfCurrency(doc.productSubtotal) }
	];
	if (doc.discountSubtotal > 0) {
		totalsRows.push({
			label: 'Discount',
			value: `-${formatPdfCurrency(doc.discountSubtotal)}`,
			color: COLORS.emerald,
			bold: true
		});
	}
	if (doc.shippingCost > 0 || doc.shippingOption) {
		totalsRows.push({
			label: `Shipping${doc.shippingOption ? ` (${doc.shippingOption})` : ''}`,
			value: formatPdfCurrency(doc.shippingCost)
		});
	}
	if (doc.surchargeAmount > 0) {
		totalsRows.push({
			label: 'Surcharge',
			value: formatPdfCurrency(doc.surchargeAmount)
		});
	}
	totalsRows.push({
		label: `GST (${formatPdfPercent(doc.taxRate)})${doc.taxInclusive ? ' included' : ''}`,
		value: formatPdfCurrency(doc.taxAmount)
	});

	const totalsWidth = 250;
	const totalsX = PAGE_WIDTH - MARGIN_X - totalsWidth;
	const totalValueMaxWidth = 104;
	const totalLabelMaxWidth = totalsWidth - totalValueMaxWidth - 12;

	const wrappedTotalsRows = totalsRows.map((row) => ({
		...row,
		labelLines: wrapTextLines(row.label, regularFont, 8.8, totalLabelMaxWidth)
	}));

	const regularTotalsHeight = wrappedTotalsRows.reduce(
		(sum, row) => sum + Math.max(1, row.labelLines.length) * 12 + 4,
		0
	);
	const grandTotalBlockHeight = 28;
	const totalSectionHeight = regularTotalsHeight + 8 + grandTotalBlockHeight;

	if (y - totalSectionHeight < BOTTOM_LIMIT) {
		startNewPage();
	}

	for (const row of wrappedTotalsRows) {
		const rowColor = row.color ?? COLORS.slate700;
		const valColor = row.color ?? COLORS.slate900;
		for (let i = 0; i < row.labelLines.length; i++) {
			page.drawText(row.labelLines[i], {
				x: totalsX,
				y: y - 8 - i * 12,
				size: 8.8,
				font: regularFont,
				color: rowColor
			});
		}
		drawRightText(
			page,
			row.value,
			PAGE_WIDTH - MARGIN_X,
			y - 8,
			row.bold ? boldFont : regularFont,
			8.8,
			valColor
		);
		y -= Math.max(1, row.labelLines.length) * 12 + 4;
	}

	y -= 4;
	page.drawLine({
		start: { x: totalsX, y },
		end: { x: PAGE_WIDTH - MARGIN_X, y },
		thickness: 1.4,
		color: COLORS.slate300
	});
	y -= 16;

	page.drawText('Grand Total (AUD)', {
		x: totalsX,
		y,
		size: 10.5,
		font: boldFont,
		color: COLORS.slate900
	});

	const grandTotalValue = formatPdfCurrency(doc.grandTotal);
	const suffixText = doc.grandTotalTaxLabel ? ` ${doc.grandTotalTaxLabel}` : '';
	const suffixWidth = suffixText ? regularFont.widthOfTextAtSize(suffixText, 7.6) : 0;

	if (suffixText) {
		drawRightText(page, suffixText, PAGE_WIDTH - MARGIN_X, y + 0.5, regularFont, 7.6, COLORS.slate500);
	}
	drawRightText(
		page,
		grandTotalValue,
		PAGE_WIDTH - MARGIN_X - suffixWidth,
		y,
		boldFont,
		11.5,
		COLORS.emerald
	);

	y -= 24;

	// 7. Customer Instructions (paginated if long)
	if (doc.customerInstructions) {
		const instrPadX = 12;
		const instrPadY = 10;
		const instrWidth = CONTENT_WIDTH - instrPadX * 2;
		const instrLines = wrapTextLines(doc.customerInstructions, regularFont, 8.8, instrWidth);
		const lineStep = 12;
		let lineIdx = 0;
		let isFirstChunk = true;

		while (lineIdx < instrLines.length) {
			const headerSpace = isFirstChunk ? 14 : 0;
			const minChunkHeight = instrPadY * 2 + headerSpace + lineStep;
			if (y - minChunkHeight < BOTTOM_LIMIT) {
				startNewPage();
			}

			const maxLinesOnPage = Math.max(
				1,
				Math.floor((y - BOTTOM_LIMIT - instrPadY * 2 - headerSpace) / lineStep)
			);
			const chunk = instrLines.slice(lineIdx, lineIdx + maxLinesOnPage);
			const boxHeight = instrPadY * 2 + headerSpace + chunk.length * lineStep;

			page.drawRectangle({
				x: MARGIN_X,
				y: y - boxHeight,
				width: CONTENT_WIDTH,
				height: boxHeight,
				color: COLORS.slate50,
				borderColor: COLORS.slate200,
				borderWidth: 0.75
			});

			let cursorY = y - instrPadY;
			if (isFirstChunk) {
				page.drawText('CUSTOMER INSTRUCTIONS', {
					x: MARGIN_X + instrPadX,
					y: cursorY - 7,
					size: 7.2,
					font: boldFont,
					color: COLORS.slate500
				});
				cursorY -= headerSpace;
			}

			for (const line of chunk) {
				if (line) {
					page.drawText(line, {
						x: MARGIN_X + instrPadX,
						y: cursorY - 8,
						size: 8.8,
						font: regularFont,
						color: COLORS.slate700
					});
				}
				cursorY -= lineStep;
			}

			y -= boxHeight + 12;
			lineIdx += chunk.length;
			isFirstChunk = false;
		}
	}

	// 8. Stamp Footers on All Pages
	const allPages = pdfDoc.getPages();
	const footerContactRaw = [
		doc.company.companyName,
		doc.company.phone,
		doc.company.email,
		doc.company.website
	]
		.filter(Boolean)
		.join('  ·  ');
	const footerContact = sanitizePdfText(footerContactRaw);

	for (let i = 0; i < allPages.length; i++) {
		const targetPage = allPages[i];
		const ruleY = FOOTER_RESERVE - 12;
		targetPage.drawLine({
			start: { x: MARGIN_X, y: ruleY },
			end: { x: PAGE_WIDTH - MARGIN_X, y: ruleY },
			thickness: 0.6,
			color: COLORS.slate200
		});

		const pageLabel = `Page ${i + 1} of ${allPages.length}`;
		const pageLabelWidth = regularFont.widthOfTextAtSize(pageLabel, 7.6);
		const leftMaxWidth = CONTENT_WIDTH - pageLabelWidth - 16;

		let trimmedFooter = footerContact;
		if (regularFont.widthOfTextAtSize(trimmedFooter, 7.6) > leftMaxWidth) {
			while (
				trimmedFooter.length > 3 &&
				regularFont.widthOfTextAtSize(`${trimmedFooter}...`, 7.6) > leftMaxWidth
			) {
				trimmedFooter = trimmedFooter.slice(0, -1);
			}
			trimmedFooter = `${trimmedFooter.trimEnd()}...`;
		}

		targetPage.drawText(trimmedFooter, {
			x: MARGIN_X,
			y: ruleY - 12,
			size: 7.6,
			font: regularFont,
			color: COLORS.slate500
		});
		drawRightText(
			targetPage,
			pageLabel,
			PAGE_WIDTH - MARGIN_X,
			ruleY - 12,
			regularFont,
			7.6,
			COLORS.slate500
		);
	}

	return pdfDoc.save();
}

export async function mergeOrderPdfBytes(
	pdfByteList: readonly Uint8Array[],
	options?: { title?: string }
): Promise<Uint8Array> {
	if (pdfByteList.length === 0) {
		throw new Error('At least one PDF document is required to merge.');
	}
	if (pdfByteList.length === 1) {
		return pdfByteList[0];
	}

	const merged = await PDFDocument.create();
	merged.setTitle(sanitizePdfText(options?.title ?? 'Orders Export') || 'Orders Export');
	merged.setCreator('Sales Admin');
	merged.setProducer('Sales Admin');

	for (const pdfBytes of pdfByteList) {
		const source = await PDFDocument.load(pdfBytes);
		const pages = await merged.copyPages(source, source.getPageIndices());
		for (const page of pages) {
			merged.addPage(page);
		}
	}

	return merged.save();
}
