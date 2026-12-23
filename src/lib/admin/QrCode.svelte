<script lang="ts">
	import { encode } from 'uqr';

	let { text, label }: { text: string; label: string } = $props();
	const code = $derived(encode(text, { border: 2 }));
	const path = $derived(
		code.data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''),
	);
</script>

<svg viewBox="0 0 {code.size} {code.size}" role="img" aria-label={label} shape-rendering="crispEdges" class="size-44 rounded-lg border bg-white">
	<path d={path} fill="#000" />
</svg>
