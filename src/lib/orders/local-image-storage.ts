const DB_NAME = 'sales-admin:order-line-images';
const DB_VERSION = 1;
const STORE_NAME = 'images';

interface StoredLocalLineImage {
	id: string;
	scopeKey: string;
	clientKey: string;
	fileName: string;
	mimeType: string;
	blob: Blob;
	updatedAt: number;
}

function buildRecordId(scopeKey: string, clientKey: string): string {
	return `${scopeKey}::${clientKey}`;
}

function openImageDb(): Promise<IDBDatabase | null> {
	if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
		return Promise.resolve(null);
	}

	return new Promise((resolve) => {
		try {
			const request = window.indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				const db = request.result;
				const store = db.objectStoreNames.contains(STORE_NAME)
					? request.transaction?.objectStore(STORE_NAME)
					: db.createObjectStore(STORE_NAME, { keyPath: 'id' });
				if (store && !store.indexNames.contains('scopeKey')) {
					store.createIndex('scopeKey', 'scopeKey', { unique: false });
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve(null);
			request.onblocked = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}

export async function saveLocalLineImage(
	scopeKey: string,
	clientKey: string,
	file: File
): Promise<boolean> {
	if (!scopeKey || !clientKey) return false;
	const db = await openImageDb();
	if (!db) return false;

	return new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, 'readwrite');
			const store = tx.objectStore(STORE_NAME);
			const record: StoredLocalLineImage = {
				id: buildRecordId(scopeKey, clientKey),
				scopeKey,
				clientKey,
				fileName: file.name || 'product-image',
				mimeType: file.type || 'image/png',
				blob: file,
				updatedAt: Date.now()
			};
			store.put(record);
			tx.oncomplete = () => {
				db.close();
				resolve(true);
			};
			tx.onerror = () => {
				db.close();
				resolve(false);
			};
			tx.onabort = () => {
				db.close();
				resolve(false);
			};
		} catch {
			db.close();
			resolve(false);
		}
	});
}

export async function loadLocalLineImagesForScope(scopeKey: string): Promise<Map<string, File>> {
	const result = new Map<string, File>();
	if (!scopeKey) return result;
	const db = await openImageDb();
	if (!db) return result;

	return new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, 'readonly');
			const store = tx.objectStore(STORE_NAME);
			const index = store.index('scopeKey');
			const request = index.getAll(IDBKeyRange.only(scopeKey));

			request.onsuccess = () => {
				const rows = Array.isArray(request.result)
					? (request.result as StoredLocalLineImage[])
					: [];
				for (const row of rows) {
					if (!row?.clientKey || !(row.blob instanceof Blob)) continue;
					try {
						const file = new File([row.blob], row.fileName || 'product-image', {
							type: row.mimeType || row.blob.type || 'image/png',
							lastModified: row.updatedAt || Date.now()
						});
						result.set(row.clientKey, file);
					} catch {
						// Ignore corrupted entries
					}
				}
			};

			tx.oncomplete = () => {
				db.close();
				resolve(result);
			};
			tx.onerror = () => {
				db.close();
				resolve(result);
			};
			tx.onabort = () => {
				db.close();
				resolve(result);
			};
		} catch {
			db.close();
			resolve(result);
		}
	});
}

export async function deleteLocalLineImage(scopeKey: string, clientKey: string): Promise<void> {
	if (!scopeKey || !clientKey) return;
	const db = await openImageDb();
	if (!db) return;

	return new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, 'readwrite');
			tx.objectStore(STORE_NAME).delete(buildRecordId(scopeKey, clientKey));
			tx.oncomplete = () => {
				db.close();
				resolve();
			};
			tx.onerror = () => {
				db.close();
				resolve();
			};
			tx.onabort = () => {
				db.close();
				resolve();
			};
		} catch {
			db.close();
			resolve();
		}
	});
}

export async function clearLocalLineImagesForScope(scopeKey: string): Promise<void> {
	if (!scopeKey) return;
	const db = await openImageDb();
	if (!db) return;

	return new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, 'readwrite');
			const store = tx.objectStore(STORE_NAME);
			const index = store.index('scopeKey');
			const keyRequest = index.getAllKeys(IDBKeyRange.only(scopeKey));

			keyRequest.onsuccess = () => {
				const keys = Array.isArray(keyRequest.result) ? keyRequest.result : [];
				for (const key of keys) {
					store.delete(key);
				}
			};

			tx.oncomplete = () => {
				db.close();
				resolve();
			};
			tx.onerror = () => {
				db.close();
				resolve();
			};
			tx.onabort = () => {
				db.close();
				resolve();
			};
		} catch {
			db.close();
			resolve();
		}
	});
}
