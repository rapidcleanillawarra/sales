import type { Database } from '#lib/database.types.ts';

export type AppRole = Database['public']['Enums']['app_role'];

export const APP_ROLES = ['superadmin', 'sales'] as const satisfies readonly AppRole[];

export const ROLE_LABELS: Record<AppRole, string> = {
	superadmin: 'Superadmin',
	sales: 'Sales'
};

export function isAppRole(value: unknown): value is AppRole {
	return value === 'superadmin' || value === 'sales';
}

export function hasRole(role: AppRole | null | undefined, allowed: readonly AppRole[]): boolean {
	return Boolean(role && allowed.includes(role));
}

export function isSuperAdmin(role: AppRole | null | undefined): boolean {
	return role === 'superadmin';
}

export function canAccessAdmin(role: AppRole | null | undefined): boolean {
	return hasRole(role, APP_ROLES);
}
