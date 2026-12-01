import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	PUBLIC_SUPABASE_URL: {
		public: true,
		schema: (value) => value?.trim() ?? ''
	},
	PUBLIC_SUPABASE_ANON_KEY: {
		public: true,
		schema: (value) => value?.trim() ?? ''
	},
	PUBLIC_SUPABASE_PUBLISHABLE_KEY: {
		public: true,
		schema: (value) => value?.trim() ?? ''
	}
});
