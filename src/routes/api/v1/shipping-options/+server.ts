import { json } from '@sveltejs/kit';
import { requireAgentApiAuth } from '#lib/server/agent-api.ts';
import { loadActiveShippingOptions } from '#lib/server/shipping.ts';
import { getDefaultShippingOption } from '#lib/shipping/constants.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request }) => {
	const auth = requireAgentApiAuth(request);
	if (!auth.ok) return auth.response;
	const { supabase } = auth;

	const shippingOptions = await loadActiveShippingOptions(supabase);
	const defaultOption = getDefaultShippingOption(shippingOptions);

	return json({
		ok: true,
		default_option: defaultOption,
		shipping_options: shippingOptions
	});
};
