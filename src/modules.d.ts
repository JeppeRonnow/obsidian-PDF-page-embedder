// esbuild inlines .woff2 files as data URLs (see esbuild.config.mjs)
declare module "*.woff2" {
	const dataUrl: string;
	export default dataUrl;
}

