export interface ZipEntryInput {
	filename: string;
	data: Uint8Array;
	modifiedAt?: Date;
}

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let j = 0; j < 8; j++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

const UTF8_ENCODER = new TextEncoder();

export function computeCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeZipFilename(raw: string): string {
	const cleaned = raw
		.replace(/[\\/]+/g, '-')
		.replace(/[\u0000-\u001f\u007f]+/g, '')
		.trim()
		.replace(/^\.+|\.+$/g, '')
		.trim();
	return cleaned || 'order.pdf';
}

function splitFilenameExtension(filename: string): { stem: string; ext: string } {
	const dotIndex = filename.lastIndexOf('.');
	if (dotIndex <= 0) {
		return { stem: filename, ext: '' };
	}
	return {
		stem: filename.slice(0, dotIndex),
		ext: filename.slice(dotIndex)
	};
}

export function deduplicateZipFilenames(filenames: readonly string[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];

	for (const raw of filenames) {
		const base = sanitizeZipFilename(raw);
		const lowerBase = base.toLowerCase();
		if (!seen.has(lowerBase)) {
			seen.add(lowerBase);
			result.push(base);
			continue;
		}

		const { stem, ext } = splitFilenameExtension(base);
		let suffix = 2;
		while (true) {
			const candidate = `${stem}-(${suffix})${ext}`;
			const lowerCandidate = candidate.toLowerCase();
			if (!seen.has(lowerCandidate)) {
				seen.add(lowerCandidate);
				result.push(candidate);
				break;
			}
			suffix += 1;
		}
	}

	return result;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
	const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
	const year = Math.min(2107, Math.max(1980, safeDate.getFullYear()));
	const month = safeDate.getMonth() + 1;
	const day = safeDate.getDate();
	const hours = safeDate.getHours();
	const minutes = safeDate.getMinutes();
	const seconds = Math.floor(safeDate.getSeconds() / 2);

	const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
	const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
	return { dosTime, dosDate };
}

interface PreparedZipEntry {
	nameBytes: Uint8Array;
	data: Uint8Array;
	crc32: number;
	dosTime: number;
	dosDate: number;
	localHeaderOffset: number;
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const ZIP_VERSION_NEEDED = 20;
const ZIP_FLAG_UTF8 = 0x0800;
const ZIP_METHOD_STORE = 0;

/**
 * Builds a PKZIP-compatible STORE (uncompressed) archive from in-memory byte arrays.
 * PDF streams and embedded images are already compressed, so STORE avoids CPU overhead
 * and external dependencies while remaining universally extractable.
 */
export function buildZipArchive(entries: readonly ZipEntryInput[]): Uint8Array {
	const uniqueNames = deduplicateZipFilenames(entries.map((entry) => entry.filename));
	const prepared: PreparedZipEntry[] = [];

	let localSectionSize = 0;
	let centralDirSize = 0;

	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		const nameBytes = UTF8_ENCODER.encode(uniqueNames[i]);
		const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? new Date());
		const crc32 = computeCrc32(entry.data);

		prepared.push({
			nameBytes,
			data: entry.data,
			crc32,
			dosTime,
			dosDate,
			localHeaderOffset: localSectionSize
		});

		localSectionSize += 30 + nameBytes.byteLength + entry.data.byteLength;
		centralDirSize += 46 + nameBytes.byteLength;
	}

	const totalSize = localSectionSize + centralDirSize + 22;
	const output = new Uint8Array(totalSize);
	const view = new DataView(output.buffer, output.byteOffset, output.byteLength);

	let offset = 0;

	// Local file headers + raw payloads
	for (const entry of prepared) {
		view.setUint32(offset, LOCAL_FILE_HEADER_SIG, true);
		view.setUint16(offset + 4, ZIP_VERSION_NEEDED, true);
		view.setUint16(offset + 6, ZIP_FLAG_UTF8, true);
		view.setUint16(offset + 8, ZIP_METHOD_STORE, true);
		view.setUint16(offset + 10, entry.dosTime, true);
		view.setUint16(offset + 12, entry.dosDate, true);
		view.setUint32(offset + 14, entry.crc32, true);
		view.setUint32(offset + 18, entry.data.byteLength, true);
		view.setUint32(offset + 22, entry.data.byteLength, true);
		view.setUint16(offset + 26, entry.nameBytes.byteLength, true);
		view.setUint16(offset + 28, 0, true); // extra field length
		offset += 30;

		output.set(entry.nameBytes, offset);
		offset += entry.nameBytes.byteLength;

		output.set(entry.data, offset);
		offset += entry.data.byteLength;
	}

	const centralDirOffset = offset;

	// Central directory headers
	for (const entry of prepared) {
		view.setUint32(offset, CENTRAL_DIR_HEADER_SIG, true);
		view.setUint16(offset + 4, ZIP_VERSION_NEEDED, true); // version made by
		view.setUint16(offset + 6, ZIP_VERSION_NEEDED, true); // version needed
		view.setUint16(offset + 8, ZIP_FLAG_UTF8, true);
		view.setUint16(offset + 10, ZIP_METHOD_STORE, true);
		view.setUint16(offset + 12, entry.dosTime, true);
		view.setUint16(offset + 14, entry.dosDate, true);
		view.setUint32(offset + 16, entry.crc32, true);
		view.setUint32(offset + 20, entry.data.byteLength, true);
		view.setUint32(offset + 24, entry.data.byteLength, true);
		view.setUint16(offset + 28, entry.nameBytes.byteLength, true);
		view.setUint16(offset + 30, 0, true); // extra length
		view.setUint16(offset + 32, 0, true); // comment length
		view.setUint16(offset + 34, 0, true); // disk number start
		view.setUint16(offset + 36, 0, true); // internal file attributes
		view.setUint32(offset + 38, 0, true); // external file attributes
		view.setUint32(offset + 42, entry.localHeaderOffset, true);
		offset += 46;

		output.set(entry.nameBytes, offset);
		offset += entry.nameBytes.byteLength;
	}

	// End of central directory record
	view.setUint32(offset, END_OF_CENTRAL_DIR_SIG, true);
	view.setUint16(offset + 4, 0, true); // disk number
	view.setUint16(offset + 6, 0, true); // central dir start disk
	view.setUint16(offset + 8, prepared.length, true); // entries on this disk
	view.setUint16(offset + 10, prepared.length, true); // total entries
	view.setUint32(offset + 12, centralDirSize, true);
	view.setUint32(offset + 16, centralDirOffset, true);
	view.setUint16(offset + 20, 0, true); // comment length

	return output;
}
