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
	},
	MAROPOST_API_URL: {
		public: false,
		schema: (value) => value?.trim() ?? '',
		description: 'Maropost Commerce Cloud (Neto) API endpoint URL'
	},
	MAROPOST_API_USERNAME: {
		public: false,
		schema: (value) => value?.trim() ?? '',
		description: 'Maropost Commerce Cloud (Neto) API username'
	},
	MAROPOST_API_KEY: {
		public: false,
		schema: (value) => value?.trim() ?? '',
		description: 'Maropost Commerce Cloud (Neto) API key'
	}
});
