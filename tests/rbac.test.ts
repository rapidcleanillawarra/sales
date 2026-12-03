import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	ADMIN_ROLES,
	APP_ROLES,
	CUSTOMER_HOME_PATH,
	ROLE_LABELS,
	canAccessAdmin,
	getPostLoginRedirect,
	isAppRole,
	isCustomer
} from '../src/lib/auth/rbac.ts';

describe('RBAC helpers', () => {
	it('defines APP_ROLES and ADMIN_ROLES correctly', () => {
		assert.deepEqual([...APP_ROLES], ['superadmin', 'sales', 'customer']);
		assert.deepEqual([...ADMIN_ROLES], ['superadmin', 'sales']);
		assert.equal(ROLE_LABELS.customer, 'Customer');
	});

	it('validates roles with isAppRole', () => {
		assert.equal(isAppRole('superadmin'), true);
		assert.equal(isAppRole('sales'), true);
		assert.equal(isAppRole('customer'), true);
		assert.equal(isAppRole('none'), false);
		assert.equal(isAppRole(''), false);
		assert.equal(isAppRole(null), false);
		assert.equal(isAppRole(undefined), false);
		assert.equal(isAppRole('admin'), false);
	});

	it('identifies customer role with isCustomer', () => {
		assert.equal(isCustomer('customer'), true);
		assert.equal(isCustomer('superadmin'), false);
		assert.equal(isCustomer('sales'), false);
		assert.equal(isCustomer(null), false);
		assert.equal(isCustomer(undefined), false);
	});

	it('restricts canAccessAdmin to superadmin and sales only', () => {
		assert.equal(canAccessAdmin('superadmin'), true);
		assert.equal(canAccessAdmin('sales'), true);
		assert.equal(canAccessAdmin('customer'), false);
		assert.equal(canAccessAdmin(null), false);
		assert.equal(canAccessAdmin(undefined), false);
	});

	it('computes post-login redirect destinations by role', () => {
		assert.equal(getPostLoginRedirect('superadmin'), '/admin');
		assert.equal(getPostLoginRedirect('sales'), '/admin');
		assert.equal(getPostLoginRedirect('superadmin', '/admin/orders'), '/admin/orders');
		assert.equal(getPostLoginRedirect('sales', '/admin/customers'), '/admin/customers');
		assert.equal(getPostLoginRedirect('customer'), CUSTOMER_HOME_PATH);
		assert.equal(getPostLoginRedirect('customer', '/admin/orders'), CUSTOMER_HOME_PATH);
		assert.equal(getPostLoginRedirect(null), '/admin/unauthorized');
		assert.equal(getPostLoginRedirect(undefined), '/admin/unauthorized');
	});
});
