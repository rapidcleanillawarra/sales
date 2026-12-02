import { fail } from '@sveltejs/kit';
import { isAppRole, type AppRole } from '#lib/auth/rbac.ts';
import { requireRole } from '#lib/server/auth.ts';
import type { Actions, PageServerLoad } from './$types';

export interface AdminUserRow {
	id: string;
	email: string;
	full_name: string | null;
	role: AppRole | null;
	created_at: string;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const [profilesRes, rolesRes] = await Promise.all([
		supabase
			.from('profiles')
			.select('id, email, full_name, created_at')
			.order('created_at', { ascending: true }),
		supabase.from('user_roles').select('user_id, role')
	]);

	if (profilesRes.error || rolesRes.error) {
		return {
			users: [] as AdminUserRow[],
			currentUserId: user.id,
			loadError: profilesRes.error?.message ?? rolesRes.error?.message ?? 'Failed to load users.'
		};
	}

	const roleByUserId = new Map<string, AppRole>(
		(rolesRes.data ?? []).map((entry) => [entry.user_id, entry.role])
	);

	const users: AdminUserRow[] = (profilesRes.data ?? []).map((profile) => ({
		id: profile.id,
		email: profile.email,
		full_name: profile.full_name,
		role: roleByUserId.get(profile.id) ?? null,
		created_at: profile.created_at
	}));

	return {
		users,
		currentUserId: user.id,
		loadError: null
	};
};

export const actions: Actions = {
	setRole: async ({ request, locals, url }) => {
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const roleValue = String(formData.get('role') ?? '').trim();

		if (!userId) {
			return fail(400, { error: 'Missing user ID.' });
		}

		if (roleValue !== 'none' && !isAppRole(roleValue)) {
			return fail(400, { error: 'Invalid role selected.' });
		}

		if (roleValue !== 'superadmin') {
			const { data: targetRoleRow, error: targetRoleError } = await supabase
				.from('user_roles')
				.select('role')
				.eq('user_id', userId)
				.maybeSingle();

			if (targetRoleError) {
				return fail(500, { error: targetRoleError.message });
			}

			if (targetRoleRow?.role === 'superadmin') {
				const { count, error: countError } = await supabase
					.from('user_roles')
					.select('user_id', { count: 'exact', head: true })
					.eq('role', 'superadmin');

				if (countError) {
					return fail(500, { error: countError.message });
				}

				if ((count ?? 0) <= 1) {
					return fail(400, { error: 'Cannot remove or demote the last superadmin.' });
				}
			}
		}

		if (roleValue === 'none') {
			const { error: deleteError } = await supabase
				.from('user_roles')
				.delete()
				.eq('user_id', userId);

			if (deleteError) {
				return fail(500, { error: deleteError.message });
			}
		} else {
			const { error: upsertError } = await supabase
				.from('user_roles')
				.upsert({ user_id: userId, role: roleValue }, { onConflict: 'user_id' });

			if (upsertError) {
				return fail(500, { error: upsertError.message });
			}
		}

		return {
			success: true,
			updatedUserId: userId
		};
	}
};
