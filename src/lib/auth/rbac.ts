import type { Database } from '#lib/database.types.ts';

export type AppRole = Database['public']['Enums']['app_role'];

export const APP_ROLES = ['superadmin', 'sales', 'customer'] as const satisfies readonly AppRole[];
export const ADMIN_ROLES = ['superadmin', 'sales'] as const satisfies readonly AppRole[];
export const CUSTOMER_HOME_PATH = '/customer';

export const ROLE_LABELS: Record<AppRole, string> = {
	superadmin: 'Superadmin',
	sales: 'Sales',
	customer: 'Customer'
};

export function isAppRole(value: unknown): value is AppRole {
	return value === 'superadmin' || value === 'sales' || value === 'customer';
}

export function hasRole(role: AppRole | null | undefined, allowed: readonly AppRole[]): boolean {
	return Boolean(role && allowed.includes(role));
}

export function isSuperAdmin(role: AppRole | null | undefined): boolean {
	return role === 'superadmin';
}

export function isCustomer(role: AppRole | null | undefined): boolean {
	return role === 'customer';
}

export function canAccessAdmin(role: AppRole | null | undefined): boolean {
	return hasRole(role, ADMIN_ROLES);
}

export function getPostLoginRedirect(
	role: AppRole | null | undefined,
	adminRedirectTo = '/admin'
): string {
	if (canAccessAdmin(role)) {
		return adminRedirectTo;
	}
	if (isCustomer(role)) {
		return CUSTOMER_HOME_PATH;
	}
	return '/admin/unauthorized';
}
