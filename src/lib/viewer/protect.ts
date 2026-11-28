import type { Attachment } from 'svelte/attachments';

export function protectWhileAway(
	enabled: boolean,
	onhidden: (hidden: boolean) => void,
): Attachment<HTMLElement> {
	return (node) => {
		if (!enabled) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const visibility = () => {
			clearTimeout(timer);
			onhidden(document.visibilityState !== 'visible');
		};
		const blur = () => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				if (!document.hasFocus()) onhidden(true);
			}, 1500);
		};
		const block = (e: Event) => e.preventDefault();
		window.addEventListener('blur', blur);
		window.addEventListener('focus', visibility);
		document.addEventListener('visibilitychange', visibility);
		node.addEventListener('contextmenu', block);
		node.addEventListener('dragstart', block);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('blur', blur);
			window.removeEventListener('focus', visibility);
			document.removeEventListener('visibilitychange', visibility);
			node.removeEventListener('contextmenu', block);
			node.removeEventListener('dragstart', block);
		};
	};
}
