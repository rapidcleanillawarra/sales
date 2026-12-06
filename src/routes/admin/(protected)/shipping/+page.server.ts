import { fail } from '@sveltejs/kit';
import { requireRole } from '#lib/server/auth.ts';
import { loadAllShippingOptionsWithCounts } from '#lib/server/shipping.ts';
import type { ShippingOptionFormValues } from '#lib/shipping/constants.ts';
import { parseAndValidateShippingOptionForm } from '#lib/shipping/validation.ts';
import type { Actions, PageServerLoad } from './$types';

export type ShippingActionName =
	| 'create'
	| 'update'
	| 'toggleActive'
	| 'setDefault'
	| 'move'
	| 'delete';

function parseOptionId(raw: FormDataEntryValue | null): number | null {
	const text = typeof raw === 'string' ? raw.trim() : '';
	if (!/^\d+$/.test(text)) return null;
	const parsed = Number.parseInt(text, 10);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	await requireRole(locals, url, ['superadmin']);
	const supabase = locals.supabase!;

	const { options, loadError } = await loadAllShippingOptionsWithCounts(supabase);

	return {
		shippingOptions: options,
		loadError
	};
};

export const actions: Actions = {
	create: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'create';
		const { user } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const validated = parseAndValidateShippingOptionForm(formData);

		if (!validated.ok) {
			return fail(400, {
				action,
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values as ShippingOptionFormValues
			});
		}

		const { data: created, error: insertError } = await supabase
			.from('shipping_options')
			.insert({
				name: validated.data.name,
				description: validated.data.description,
				pricing_mode: validated.data.pricing_mode,
				default_cost: validated.data.default_cost,
				tax_free: validated.data.tax_free,
				tax_inclusive: validated.data.tax_inclusive,
				is_active: validated.data.is_active,
				is_default: false,
				sort_order: validated.data.sort_order,
				created_by: user.id,
				updated_by: user.id
			})
			.select('id')
			.single();

		if (insertError || !created) {
			if (insertError?.code === '23505') {
				return fail(400, {
					action,
					error: 'A shipping option with this name already exists.',
					fieldErrors: { name: 'A shipping option with this name already exists.' },
					values: validated.values
				});
			}
			return fail(500, {
				action,
				error: insertError?.message ?? 'Failed to create shipping option.',
				fieldErrors: {},
				values: validated.values
			});
		}

		if (validated.data.pricing_mode === 'subtotal_tiers' && validated.data.tiers.length > 0) {
			const { error: tiersError } = await supabase.from('shipping_option_tiers').insert(
				validated.data.tiers.map((tier) => ({
					shipping_option_id: created.id,
					min_subtotal: tier.min_subtotal,
					max_subtotal: tier.max_subtotal,
					shipping_cost: tier.shipping_cost,
					tax_inclusive: tier.tax_inclusive,
					sort_order: tier.sort_order
				}))
			);

			if (tiersError) {
				await supabase.from('shipping_options').delete().eq('id', created.id);
				return fail(500, {
					action,
					error: `Failed to save rate bands: ${tiersError.message}`,
					fieldErrors: {},
					values: validated.values
				});
			}
		}

		if (validated.data.is_default) {
			const { error: defaultError } = await supabase.rpc('set_default_shipping_option', {
				p_option_id: created.id
			});

			if (defaultError) {
				return fail(500, {
					action,
					error: `Shipping option created, but setting it as default failed: ${defaultError.message}`,
					fieldErrors: {},
					values: validated.values
				});
			}
		}

		return {
			success: true,
			action,
			message: `Shipping option "${validated.data.name}" created.`
		};
	},

	update: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'update';
		const { user } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const optionId = parseOptionId(formData.get('optionId'));
		const validated = parseAndValidateShippingOptionForm(formData);

		if (!optionId) {
			return fail(400, {
				action,
				error: 'Invalid shipping option ID.',
				fieldErrors: {},
				values: validated.values
			});
		}

		if (!validated.ok) {
			return fail(400, {
				action,
				optionId,
				error: validated.error,
				fieldErrors: validated.fieldErrors,
				values: validated.values
			});
		}

		const { data: existing, error: fetchError } = await supabase
			.from('shipping_options')
			.select('id, is_default, is_active')
			.eq('id', optionId)
			.maybeSingle();

		if (fetchError) {
			return fail(500, {
				action,
				optionId,
				error: fetchError.message,
				fieldErrors: {},
				values: validated.values
			});
		}

		if (!existing) {
			return fail(404, {
				action,
				optionId,
				error: 'Shipping option not found.',
				fieldErrors: {},
				values: validated.values
			});
		}

		if (existing.is_default && !validated.data.is_active) {
			return fail(400, {
				action,
				optionId,
				error: 'Set another default shipping option before deactivating this one.',
				fieldErrors: {
					is_active: 'Set another default shipping option first.'
				},
				values: validated.values
			});
		}

		if (existing.is_active && !validated.data.is_active) {
			const { count: otherActiveCount, error: countError } = await supabase
				.from('shipping_options')
				.select('id', { count: 'exact', head: true })
				.eq('is_active', true)
				.neq('id', optionId);

			if (countError) {
				return fail(500, {
					action,
					optionId,
					error: countError.message,
					fieldErrors: {},
					values: validated.values
				});
			}

			if ((otherActiveCount ?? 0) === 0) {
				return fail(400, {
					action,
					optionId,
					error: 'At least one active shipping option is required.',
					fieldErrors: {
						is_active: 'At least one active shipping option is required.'
					},
					values: validated.values
				});
			}
		}

		const { error: updateError } = await supabase
			.from('shipping_options')
			.update({
				name: validated.data.name,
				description: validated.data.description,
				pricing_mode: validated.data.pricing_mode,
				default_cost: validated.data.default_cost,
				tax_free: validated.data.tax_free,
				tax_inclusive: validated.data.tax_inclusive,
				is_active: validated.data.is_active,
				is_default: existing.is_default ? validated.data.is_default : false,
				sort_order: validated.data.sort_order,
				updated_by: user.id
			})
			.eq('id', optionId);

		if (updateError) {
			if (updateError.code === '23505') {
				return fail(400, {
					action,
					optionId,
					error: 'A shipping option with this name already exists.',
					fieldErrors: { name: 'A shipping option with this name already exists.' },
					values: validated.values
				});
			}
			return fail(500, {
				action,
				optionId,
				error: updateError.message,
				fieldErrors: {},
				values: validated.values
			});
		}

		const { error: deleteTiersError } = await supabase
			.from('shipping_option_tiers')
			.delete()
			.eq('shipping_option_id', optionId);

		if (deleteTiersError) {
			return fail(500, {
				action,
				optionId,
				error: `Failed to update rate bands: ${deleteTiersError.message}`,
				fieldErrors: {},
				values: validated.values
			});
		}

		if (validated.data.pricing_mode === 'subtotal_tiers' && validated.data.tiers.length > 0) {
			const { error: insertTiersError } = await supabase.from('shipping_option_tiers').insert(
				validated.data.tiers.map((tier) => ({
					shipping_option_id: optionId,
					min_subtotal: tier.min_subtotal,
					max_subtotal: tier.max_subtotal,
					shipping_cost: tier.shipping_cost,
					tax_inclusive: tier.tax_inclusive,
					sort_order: tier.sort_order
				}))
			);

			if (insertTiersError) {
				return fail(500, {
					action,
					optionId,
					error: `Failed to save rate bands: ${insertTiersError.message}`,
					fieldErrors: {},
					values: validated.values
				});
			}
		}

		if (validated.data.is_default && !existing.is_default) {
			const { error: defaultError } = await supabase.rpc('set_default_shipping_option', {
				p_option_id: optionId
			});

			if (defaultError) {
				return fail(500, {
					action,
					optionId,
					error: defaultError.message,
					fieldErrors: {},
					values: validated.values
				});
			}
		}

		return {
			success: true,
			action,
			message: `Shipping option "${validated.data.name}" updated.`
		};
	},

	toggleActive: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'toggleActive';
		const { user } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const optionId = parseOptionId(formData.get('optionId'));

		if (!optionId) {
			return fail(400, { action, error: 'Invalid shipping option ID.' });
		}

		const { data: existing, error: fetchError } = await supabase
			.from('shipping_options')
			.select('id, name, is_active, is_default')
			.eq('id', optionId)
			.maybeSingle();

		if (fetchError) {
			return fail(500, { action, error: fetchError.message });
		}
		if (!existing) {
			return fail(404, { action, error: 'Shipping option not found.' });
		}

		if (existing.is_active) {
			if (existing.is_default) {
				return fail(400, {
					action,
					error: 'Set another default shipping option before deactivating this one.'
				});
			}

			const { count: otherActiveCount, error: countError } = await supabase
				.from('shipping_options')
				.select('id', { count: 'exact', head: true })
				.eq('is_active', true)
				.neq('id', optionId);

			if (countError) {
				return fail(500, { action, error: countError.message });
			}

			if ((otherActiveCount ?? 0) === 0) {
				return fail(400, {
					action,
					error: 'At least one active shipping option is required.'
				});
			}
		}

		const nextActive = !existing.is_active;
		const { error: updateError } = await supabase
			.from('shipping_options')
			.update({ is_active: nextActive, updated_by: user.id })
			.eq('id', optionId);

		if (updateError) {
			return fail(500, { action, error: updateError.message });
		}

		return {
			success: true,
			action,
			message: `"${existing.name}" ${nextActive ? 'activated' : 'deactivated'}.`
		};
	},

	setDefault: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'setDefault';
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const optionId = parseOptionId(formData.get('optionId'));

		if (!optionId) {
			return fail(400, { action, error: 'Invalid shipping option ID.' });
		}

		const { error: rpcError } = await supabase.rpc('set_default_shipping_option', {
			p_option_id: optionId
		});

		if (rpcError) {
			return fail(400, { action, error: rpcError.message });
		}

		return {
			success: true,
			action,
			message: 'Default shipping option updated.'
		};
	},

	move: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'move';
		const { user } = await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const optionId = parseOptionId(formData.get('optionId'));
		const direction = String(formData.get('direction') ?? '').trim();

		if (!optionId || (direction !== 'up' && direction !== 'down')) {
			return fail(400, { action, error: 'Invalid reorder request.' });
		}

		const { data: rows, error: listError } = await supabase
			.from('shipping_options')
			.select('id, sort_order')
			.order('sort_order', { ascending: true })
			.order('id', { ascending: true });

		if (listError || !rows) {
			return fail(500, { action, error: listError?.message ?? 'Failed to reorder options.' });
		}

		const index = rows.findIndex((row) => row.id === optionId);
		if (index === -1) {
			return fail(404, { action, error: 'Shipping option not found.' });
		}

		const targetIndex = direction === 'up' ? index - 1 : index + 1;
		if (targetIndex < 0 || targetIndex >= rows.length) {
			return { success: true, action };
		}

		const reordered = [...rows];
		const [moved] = reordered.splice(index, 1);
		reordered.splice(targetIndex, 0, moved);

		for (let i = 0; i < reordered.length; i++) {
			const nextSort = (i + 1) * 10;
			if (reordered[i].sort_order !== nextSort) {
				const { error: sortError } = await supabase
					.from('shipping_options')
					.update({ sort_order: nextSort, updated_by: user.id })
					.eq('id', reordered[i].id);

				if (sortError) {
					return fail(500, { action, error: sortError.message });
				}
			}
		}

		return {
			success: true,
			action,
			message: 'Display order updated.'
		};
	},

	delete: async ({ request, locals, url }) => {
		const action: ShippingActionName = 'delete';
		await requireRole(locals, url, ['superadmin']);
		const supabase = locals.supabase!;

		const formData = await request.formData();
		const optionId = parseOptionId(formData.get('optionId'));

		if (!optionId) {
			return fail(400, { action, error: 'Invalid shipping option ID.' });
		}

		const { data: existing, error: fetchError } = await supabase
			.from('shipping_options')
			.select('id, name, is_default, is_active')
			.eq('id', optionId)
			.maybeSingle();

		if (fetchError) {
			return fail(500, { action, error: fetchError.message });
		}
		if (!existing) {
			return fail(404, { action, error: 'Shipping option not found.' });
		}

		if (existing.is_default) {
			return fail(400, {
				action,
				error: 'Set another default shipping option before deleting this one.'
			});
		}

		if (existing.is_active) {
			const { count: otherActiveCount, error: countError } = await supabase
				.from('shipping_options')
				.select('id', { count: 'exact', head: true })
				.eq('is_active', true)
				.neq('id', optionId);

			if (countError) {
				return fail(500, { action, error: countError.message });
			}

			if ((otherActiveCount ?? 0) === 0) {
				return fail(400, {
					action,
					error: 'At least one active shipping option is required.'
				});
			}
		}

		const { data: counts, error: countsError } = await supabase.rpc(
			'get_shipping_option_order_counts'
		);

		if (countsError) {
			return fail(500, { action, error: countsError.message });
		}

		const targetKey = existing.name.trim().toLowerCase();
		const orderCount = (counts ?? []).reduce((sum, row) => {
			const rawName = (row.shipping_option ?? '').trim();
			const normalized = rawName.startsWith('Special Shipping |') ? 'Special Shipping' : rawName;
			return normalized.toLowerCase() === targetKey ? sum + Number(row.order_count ?? 0) : sum;
		}, 0);

		if (orderCount > 0) {
			return fail(400, {
				action,
				error: `"${existing.name}" is used by ${orderCount} order${orderCount === 1 ? '' : 's'} and cannot be deleted. Deactivate it instead.`
			});
		}

		const { error: deleteError } = await supabase
			.from('shipping_options')
			.delete()
			.eq('id', optionId);

		if (deleteError) {
			return fail(500, { action, error: deleteError.message });
		}

		return {
			success: true,
			action,
			message: `Shipping option "${existing.name}" deleted.`
		};
	}
};
