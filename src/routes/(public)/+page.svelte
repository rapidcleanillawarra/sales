<svelte:head>
	<title>Sales — Welcome</title>
</svelte:head>

<section class="py-10 sm:py-16">
	<div class="max-w-3xl">
		<span
			class="inline-flex items-center rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20 ring-inset"
		>
			Public Area • Open Access
		</span>
		<h1 class="mt-4 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
			Welcome to Sales
		</h1>
		<p class="mt-4 text-lg leading-relaxed text-slate-600">
			Visitors can browse public pages freely without signing in. Authorized team members can
			sign in to access the protected admin dashboard.
		</p>

		<div class="mt-8 flex flex-wrap gap-4">
			<a
				href="/admin"
				class="inline-flex items-center justify-center rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800"
			>
				Go to Admin Portal
			</a>
			<a
				href="#overview"
				class="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
			>
				Explore Public Content
			</a>
		</div>
	</div>

	<div id="overview" class="mt-16 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<h2 class="text-base font-semibold text-slate-900">Public Catalog</h2>
			<p class="mt-2 text-sm text-slate-600">
				Add public pages under <code class="rounded bg-slate-100 px-1.5 py-0.5 text-xs">src/routes/(public)/</code>
				for open browsing with zero auth overhead.
			</p>
		</div>
		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<h2 class="text-base font-semibold text-slate-900">Protected Admin</h2>
			<p class="mt-2 text-sm text-slate-600">
				Routes under <code class="rounded bg-slate-100 px-1.5 py-0.5 text-xs">src/routes/admin/(protected)/</code>
				require a verified Supabase session.
			</p>
		</div>
		<div class="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
			<h2 class="text-base font-semibold text-slate-900">Cloudflare Workers Ready</h2>
			<p class="mt-2 text-sm text-slate-600">
				Configured with <code class="rounded bg-slate-100 px-1.5 py-0.5 text-xs">@sveltejs/adapter-cloudflare</code>
				and <code class="rounded bg-slate-100 px-1.5 py-0.5 text-xs">wrangler.jsonc</code>.
			</p>
		</div>
	</div>
</section>
