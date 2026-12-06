export type ToastVariant = 'error' | 'warning' | 'success' | 'info';

export interface ToastItem {
	id: string;
	variant: ToastVariant;
	title: string;
	message?: string;
	details?: string[];
	durationMs: number;
}

export interface PushToastOptions {
	message?: string;
	details?: string[];
	durationMs?: number;
}

const DEFAULT_DURATIONS: Record<ToastVariant, number> = {
	error: 7000,
	warning: 5500,
	success: 4500,
	info: 4500
};

const MAX_TOASTS = 4;

interface TimerEntry {
	timer: ReturnType<typeof setTimeout> | null;
	remaining: number;
	startedAt: number;
}

let items = $state<ToastItem[]>([]);
const timers = new Map<string, TimerEntry>();
let nextId = 0;

function clearTimer(id: string) {
	const entry = timers.get(id);
	if (entry?.timer) {
		clearTimeout(entry.timer);
	}
	timers.delete(id);
}

function scheduleDismiss(id: string, durationMs: number) {
	if (durationMs <= 0) return;
	const existing = timers.get(id);
	if (existing?.timer) {
		clearTimeout(existing.timer);
	}
	const timer = setTimeout(() => {
		dismiss(id);
	}, durationMs);
	timers.set(id, {
		timer,
		remaining: durationMs,
		startedAt: Date.now()
	});
}

function dismiss(id: string) {
	clearTimer(id);
	items = items.filter((item) => item.id !== id);
}

function pause(id: string) {
	const entry = timers.get(id);
	if (!entry || !entry.timer) return;
	clearTimeout(entry.timer);
	const elapsed = Date.now() - entry.startedAt;
	timers.set(id, {
		timer: null,
		remaining: Math.max(0, entry.remaining - elapsed),
		startedAt: entry.startedAt
	});
}

function resume(id: string) {
	const entry = timers.get(id);
	if (!entry || entry.timer !== null) return;
	if (entry.remaining <= 0) {
		dismiss(id);
		return;
	}
	scheduleDismiss(id, entry.remaining);
}

function clear() {
	for (const id of timers.keys()) {
		clearTimer(id);
	}
	items = [];
}

function fingerprint(
	variant: ToastVariant,
	title: string,
	message: string | undefined,
	details: string[] | undefined
): string {
	return `${variant}\0${title}\0${message ?? ''}\0${(details ?? []).join('|')}`;
}

function push(variant: ToastVariant, title: string, opts?: string | PushToastOptions): string {
	if (typeof window === 'undefined') {
		return '';
	}

	const normalizedOpts: PushToastOptions =
		typeof opts === 'string' ? { message: opts } : (opts ?? {});
	const durationMs = normalizedOpts.durationMs ?? DEFAULT_DURATIONS[variant];
	const message = normalizedOpts.message?.trim() || undefined;
	const details =
		normalizedOpts.details && normalizedOpts.details.length > 0
			? normalizedOpts.details
			: undefined;

	const targetKey = fingerprint(variant, title, message, details);
	const duplicate = items.find(
		(item) => fingerprint(item.variant, item.title, item.message, item.details) === targetKey
	);
	if (duplicate) {
		dismiss(duplicate.id);
	}

	while (items.length >= MAX_TOASTS) {
		const oldest = items[0];
		if (!oldest) break;
		dismiss(oldest.id);
	}

	const id = `toast-${++nextId}`;
	const nextItem: ToastItem = {
		id,
		variant,
		title,
		message,
		details,
		durationMs
	};

	items = [...items, nextItem];
	if (durationMs > 0) {
		scheduleDismiss(id, durationMs);
	}

	return id;
}

export const toast = {
	get items(): ToastItem[] {
		return items;
	},
	push,
	dismiss,
	pause,
	resume,
	clear,
	error(title: string, opts?: string | PushToastOptions): string {
		return push('error', title, opts);
	},
	warning(title: string, opts?: string | PushToastOptions): string {
		return push('warning', title, opts);
	},
	success(title: string, opts?: string | PushToastOptions): string {
		return push('success', title, opts);
	},
	info(title: string, opts?: string | PushToastOptions): string {
		return push('info', title, opts);
	}
};
