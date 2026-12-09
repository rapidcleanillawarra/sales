import type { SupabaseClient, User } from '@supabase/supabase-js';
import { fail } from '@sveltejs/kit';
import { isAppRole, type AppRole } from '#lib/auth/rbac.ts';
import type { Database } from '#lib/database.types.ts';
import { requireRole } from '#lib/server/auth.ts';
import {
	USER_DEACTIVATE_BAN_DURATION,
	getSupabaseAdminClient,
	isUserBanned,
	listAllAuthUsers
} from '#lib/server/supabase-admin.ts';
import { validateUserProfileFields } from '#lib/users/profile-validation.ts';
import type { Actions, PageServerLoad } from './$types';

export type UserManagementActionName =
	| 'setRole'
	| 'createUser'
	| 'updateProfile'
	| 'changePassword'
	| 'sendResetEmail'
	| 'setStatus';

export interface AdminUserRow {
	id: string;
	email: string;
	full_name: string | null;
	contact_number: string | null;
	position: string | null;
	role: AppRole | null;
	is_active: boolean;
	banned_until: string | null;
	last_sign_in_at: string | null;
	created_at: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

async function hasAnotherActiveSuperadmin(
	supabase: SupabaseClient<Database>,
	adminClient: SupabaseClient<Database> | null,
	targetUserId: string
): Promise<{ ok: boolean; error: string | null }> {
	const { data: superadminRows, error: rolesError } = await supabase
		.from('user_roles')
		.select('user_id')
		.eq('role', 'superadmin');

	if (rolesError) {
		return { ok: false, error: rolesError.message };
	}

	const otherSuperadminIds = (superadminRows ?? [])
		.map((row) => row.user_id)
		.filter((id) => id !== targetUserId);

	if (otherSuperadminIds.length === 0) {
		return { ok: false, error: null };
	}

	if (!adminClient) {
		return { ok: true, error: null };
	}

	const { users: authUsers, error: authError } = await listAllAuthUsers(adminClient);
	if (authError) {
		return { ok: false, error: authError };
	}

	const authUserById = new Map(authUsers.map((authUser) => [authUser.id, authUser]));
	const hasActiveOther = otherSuperadminIds.some((id) => {
		const authUser = authUserById.get(id);
		return authUser ? !isUserBanned(authUser.banned_until) : true;
	});

	return { ok: hasActiveOther, error: null };
}

function validatePasswordInput(
	password: string,
	confirmPassword?: string
): string | null {
	if (password.length < MIN_PASSWORD_LENGTH) {
		return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
	}
	if (password.length > MAX_PASSWORD_LENGTH) {
		return `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`;
	}
	if (confirmPassword !== undefined && password !== confirmPassword) {
		return 'Passwords do not match.';
	}
	return null;
}

const TRANSIENT_FETCH_ERROR_PATTERN =
	/fetch failed|network|econnreset|etimedout|socket|timeout/i;

async function retryTransientPostgrest<T extends { error: { message: string } | null }>(
	operation: () => PromiseLike<T>,
	maxAttempts = 3
): Promise<T> {
	let lastResult = await operation();
	for (let attempt = 1; attempt < maxAttempts; attempt++) {
		if (!lastResult.error || !TRANSIENT_FETCH_ERROR_PATTERN.test(lastResult.error.message)) {
			return lastResult;
		}
		await new Promise((resolve) => setTimeout(resolve, attempt * 250));
		lastResult = await operation();
	}
	return lastResult;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const { user } = await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;
	const adminClient = getSupabaseAdminClient();
	const adminApiConfigured = adminClient !== null;

	const [profilesRes, rolesRes, authRes] = await Promise.all([
		supabase
			.from('profiles')
			.select('id, email, full_name, contact_number, position, created_at')
			.order('created_at', { ascending: true }),
		supabase.from('user_roles').select('user_id, role'),
		adminClient
			? listAllAuthUsers(adminClient)
			: Promise.resolve({ users: [] as User[], error: null })
	]);

	if (profilesRes.error || rolesRes.error) {
		return {
			users: [] as AdminUserRow[],
			currentUserId: user.id,
			adminApiConfigured,
			loadError: profilesRes.error?.message ?? rolesRes.error?.message ?? 'Failed to load users.'
		};
	}

	const roleByUserId = new Map<string, AppRole>(
		(rolesRes.data ?? []).map((entry) => [entry.user_id, entry.role])
	);
	const profileById = new Map((profilesRes.data ?? []).map((profile) => [profile.id, profile]));
	const authUserById = new Map(authRes.users.map((authUser) => [authUser.id, authUser]));

	const allUserIds = new Set<string>([
		...(profilesRes.data ?? []).map((profile) => profile.id),
		...authRes.users.map((authUser) => authUser.id)
	]);

	const users: AdminUserRow[] = [];
	for (const id of allUserIds) {
		const profile = profileById.get(id);
		const authUser = authUserById.get(id);
		const readMetadataText = (key: 'full_name' | 'contact_number' | 'position'): string | null => {
			const val = authUser?.user_metadata?.[key];
			return typeof val === 'string' && val.trim() ? val.trim() : null;
		};
		const bannedUntil = authUser?.banned_until ?? null;

		users.push({
			id,
			email: profile?.email || authUser?.email || '',
			full_name: profile ? profile.full_name : readMetadataText('full_name'),
			contact_number: profile ? profile.contact_number : readMetadataText('contact_number'),
			position: profile ? profile.position : readMetadataText('position'),
			role: roleByUserId.get(id) ?? null,
			is_active: !isUserBanned(bannedUntil),
			banned_until: bannedUntil,
			last_sign_in_at: authUser?.last_sign_in_at ?? null,
			created_at: profile?.created_at ?? authUser?.created_at ?? ''
		});
	}

	users.sort((a, b) => a.created_at.localeCompare(b.created_at));

	return {
		users,
		currentUserId: user.id,
		adminApiConfigured,
		loadError: authRes.error ? `Auth status unavailable: ${authRes.error}` : null
	};
};

export const actions: Actions = {
	setRole: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'setRole';
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;
		const adminClient = getSupabaseAdminClient();

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const roleValue = String(formData.get('role') ?? '').trim();

		if (!userId) {
			return fail(400, { action, error: 'Missing user ID.' });
		}

		if (roleValue !== 'none' && !isAppRole(roleValue)) {
			return fail(400, { action, error: 'Invalid role selected.' });
		}

		if (roleValue !== 'superadmin') {
			const { data: targetRoleRow, error: targetRoleError } = await supabase
				.from('user_roles')
				.select('role')
				.eq('user_id', userId)
				.maybeSingle();

			if (targetRoleError) {
				return fail(500, { action, error: targetRoleError.message });
			}

			if (targetRoleRow?.role === 'superadmin') {
				const check = await hasAnotherActiveSuperadmin(supabase, adminClient, userId);
				if (check.error) {
					return fail(500, { action, error: check.error });
				}
				if (!check.ok) {
					return fail(400, {
						action,
						error: 'Cannot remove or demote the last active superadmin.'
					});
				}
			}
		}

		if (roleValue === 'none') {
			const { error: deleteError } = await supabase
				.from('user_roles')
				.delete()
				.eq('user_id', userId);

			if (deleteError) {
				return fail(500, { action, error: deleteError.message });
			}
		} else {
			const { error: upsertError } = await supabase
				.from('user_roles')
				.upsert({ user_id: userId, role: roleValue }, { onConflict: 'user_id' });

			if (upsertError) {
				return fail(500, { action, error: upsertError.message });
			}
		}

		return {
			success: true,
			action,
			message: 'User role updated successfully.',
			updatedUserId: userId
		};
	},

	createUser: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'createUser';
		await requireRole(locals, url, ['superadmin']);
		const adminClient = getSupabaseAdminClient();

		if (!adminClient) {
			return fail(503, {
				action,
				error: 'SUPABASE_SECRET_KEY is not configured on the server.'
			});
		}

		const formData = await request.formData();
		const email = String(formData.get('email') ?? '').trim().toLowerCase();
		const password = String(formData.get('password') ?? '');
		const roleValue = String(formData.get('role') ?? 'sales').trim();

		if (!email || !EMAIL_PATTERN.test(email)) {
			return fail(400, { action, error: 'Please enter a valid email address.' });
		}

		const profileValidation = validateUserProfileFields({
			fullName: formData.get('fullName'),
			contactNumber: formData.get('contactNumber'),
			position: formData.get('position')
		});
		if (!profileValidation.ok) {
			return fail(400, { action, error: profileValidation.error });
		}

		const passwordError = validatePasswordInput(password);
		if (passwordError) {
			return fail(400, { action, error: passwordError });
		}

		if (roleValue !== 'none' && !isAppRole(roleValue)) {
			return fail(400, { action, error: 'Invalid role selected.' });
		}

		const { fullName, contactNumber, position } = profileValidation.values;
		const userMetadata: Record<string, string> = {};
		if (fullName) userMetadata.full_name = fullName;
		if (contactNumber) userMetadata.contact_number = contactNumber;
		if (position) userMetadata.position = position;

		const { data: createdData, error: createError } = await adminClient.auth.admin.createUser({
			email,
			password,
			email_confirm: true,
			user_metadata: Object.keys(userMetadata).length > 0 ? userMetadata : undefined
		});

		if (createError || !createdData?.user) {
			return fail(400, {
				action,
				error: createError?.message ?? 'Failed to create user.'
			});
		}

		const createdUser = createdData.user;
		const resolvedEmail = createdUser.email ?? email;

		const [profileRes, roleRes] = await Promise.all([
			retryTransientPostgrest(() =>
				adminClient.from('profiles').upsert(
					{
						id: createdUser.id,
						email: resolvedEmail,
						full_name: fullName,
						contact_number: contactNumber,
						position
					},
					{ onConflict: 'id' }
				)
			),
			roleValue !== 'none'
				? retryTransientPostgrest(() =>
						adminClient
							.from('user_roles')
							.upsert({ user_id: createdUser.id, role: roleValue }, { onConflict: 'user_id' })
					)
				: Promise.resolve({ error: null })
		]);

		if (profileRes.error) {
			return fail(500, {
				action,
				userCreated: true,
				error: `User ${resolvedEmail} was created, but saving profile failed: ${profileRes.error.message}. Close this dialog to verify them in the users table.`
			});
		}

		if (roleRes.error) {
			return fail(500, {
				action,
				userCreated: true,
				error: `User ${resolvedEmail} was created, but assigning the role failed: ${roleRes.error.message}. Close this dialog and assign their role from the users table.`
			});
		}

		return {
			success: true,
			action,
			message: `User ${resolvedEmail} created successfully.`,
			updatedUserId: createdUser.id
		};
	},

	updateProfile: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'updateProfile';
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;
		const adminClient = getSupabaseAdminClient();

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();

		if (!userId) {
			return fail(400, { action, error: 'Missing user ID.' });
		}

		const profileValidation = validateUserProfileFields({
			fullName: formData.get('fullName'),
			contactNumber: formData.get('contactNumber'),
			position: formData.get('position')
		});
		if (!profileValidation.ok) {
			return fail(400, { action, error: profileValidation.error });
		}

		const { fullName, contactNumber, position } = profileValidation.values;
		const writeClient = adminClient ?? supabase;

		const { data: existingProfile, error: lookupError } = await writeClient
			.from('profiles')
			.select('id, email')
			.eq('id', userId)
			.maybeSingle();

		if (lookupError) {
			return fail(500, { action, error: lookupError.message });
		}

		let authUserMetadata: Record<string, unknown> | null = null;

		if (existingProfile) {
			const { error: updateError } = await retryTransientPostgrest(() =>
				writeClient
					.from('profiles')
					.update({
						full_name: fullName,
						contact_number: contactNumber,
						position
					})
					.eq('id', userId)
			);

			if (updateError) {
				return fail(500, { action, error: updateError.message });
			}
		} else {
			if (!adminClient) {
				return fail(404, { action, error: 'User profile not found.' });
			}

			const { data: userRes, error: authLookupError } = await adminClient.auth.admin.getUserById(userId);
			if (authLookupError || !userRes?.user) {
				return fail(404, {
					action,
					error: authLookupError?.message ?? 'User account not found.'
				});
			}

			authUserMetadata = userRes.user.user_metadata ?? {};
			const resolvedEmail = userRes.user.email ?? '';

			const { error: upsertError } = await retryTransientPostgrest(() =>
				writeClient.from('profiles').upsert(
					{
						id: userId,
						email: resolvedEmail,
						full_name: fullName,
						contact_number: contactNumber,
						position
					},
					{ onConflict: 'id' }
				)
			);

			if (upsertError) {
				return fail(500, { action, error: upsertError.message });
			}
		}

		if (adminClient) {
			try {
				let currentMetadata = authUserMetadata;
				if (currentMetadata === null) {
					const { data: userRes } = await adminClient.auth.admin.getUserById(userId);
					currentMetadata = userRes?.user?.user_metadata ?? {};
				}
				await adminClient.auth.admin.updateUserById(userId, {
					user_metadata: {
						...currentMetadata,
						full_name: fullName,
						contact_number: contactNumber,
						position
					}
				});
			} catch {
				// Best-effort metadata sync; public.profiles is the source of truth
			}
		}

		return {
			success: true,
			action,
			message: 'User profile updated successfully.',
			updatedUserId: userId
		};
	},

	changePassword: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'changePassword';
		await requireRole(locals, url, ['superadmin']);
		const adminClient = getSupabaseAdminClient();

		if (!adminClient) {
			return fail(503, {
				action,
				error: 'SUPABASE_SECRET_KEY is not configured on the server.'
			});
		}

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const password = String(formData.get('password') ?? '');
		const confirmPassword = String(formData.get('confirmPassword') ?? '');

		if (!userId) {
			return fail(400, { action, error: 'Missing user ID.' });
		}

		const passwordError = validatePasswordInput(password, confirmPassword);
		if (passwordError) {
			return fail(400, { action, error: passwordError });
		}

		const { error: updateError } = await adminClient.auth.admin.updateUserById(userId, {
			password
		});

		if (updateError) {
			return fail(400, { action, error: updateError.message });
		}

		return {
			success: true,
			action,
			message: 'User password updated successfully.',
			updatedUserId: userId
		};
	},

	sendResetEmail: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'sendResetEmail';
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;
		const adminClient = getSupabaseAdminClient();

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();

		if (!userId) {
			return fail(400, { action, error: 'Missing user ID.' });
		}

		let email: string | null = null;

		if (adminClient) {
			const { data: userRes, error: userError } = await adminClient.auth.admin.getUserById(userId);
			if (userError || !userRes?.user) {
				return fail(404, {
					action,
					error: userError?.message ?? 'User account not found.'
				});
			}
			if (isUserBanned(userRes.user.banned_until)) {
				return fail(400, {
					action,
					error: 'Cannot send a password reset email to a deactivated user. Activate the user first.'
				});
			}
			email = userRes.user.email ?? null;
		}

		if (!email) {
			const { data: profile, error: profileError } = await supabase
				.from('profiles')
				.select('email')
				.eq('id', userId)
				.maybeSingle();

			if (profileError) {
				return fail(500, { action, error: profileError.message });
			}
			email = profile?.email ?? null;
		}

		if (!email) {
			return fail(400, { action, error: 'User email address not found.' });
		}

		const redirectTo = `${url.origin}/auth/callback?next=/admin/reset-password`;
		const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
			redirectTo
		});

		if (resetError) {
			return fail(400, { action, error: resetError.message });
		}

		return {
			success: true,
			action,
			message: `Password reset email sent to ${email}.`,
			updatedUserId: userId
		};
	},

	setStatus: async ({ request, locals, url }) => {
		const action: UserManagementActionName = 'setStatus';
		const { user: currentUser } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;
		const adminClient = getSupabaseAdminClient();

		if (!adminClient) {
			return fail(503, {
				action,
				error: 'SUPABASE_SECRET_KEY is not configured on the server.'
			});
		}

		const formData = await request.formData();
		const userId = String(formData.get('userId') ?? '').trim();
		const status = String(formData.get('status') ?? '').trim();

		if (!userId) {
			return fail(400, { action, error: 'Missing user ID.' });
		}

		if (status !== 'active' && status !== 'inactive') {
			return fail(400, { action, error: 'Invalid status value.' });
		}

		if (status === 'inactive') {
			if (userId === currentUser.id) {
				return fail(400, {
					action,
					error: 'You cannot deactivate your own account.'
				});
			}

			const { data: targetRoleRow, error: targetRoleError } = await supabase
				.from('user_roles')
				.select('role')
				.eq('user_id', userId)
				.maybeSingle();

			if (targetRoleError) {
				return fail(500, { action, error: targetRoleError.message });
			}

			if (targetRoleRow?.role === 'superadmin') {
				const check = await hasAnotherActiveSuperadmin(supabase, adminClient, userId);
				if (check.error) {
					return fail(500, { action, error: check.error });
				}
				if (!check.ok) {
					return fail(400, {
						action,
						error: 'Cannot deactivate the last active superadmin.'
					});
				}
			}
		}

		const { error: updateError } = await adminClient.auth.admin.updateUserById(userId, {
			ban_duration: status === 'inactive' ? USER_DEACTIVATE_BAN_DURATION : 'none'
		});

		if (updateError) {
			return fail(400, { action, error: updateError.message });
		}

		return {
			success: true,
			action,
			message:
				status === 'inactive'
					? 'User deactivated successfully.'
					: 'User activated successfully.',
			updatedUserId: userId
		};
	}
};
