// esbuild inlines .woff2 files as data URLs (see esbuild.config.mjs)
declare module "*.woff2" {
	const dataUrl: string;
	export default dataUrl;
}

// PDF.js worker source, bundled as text by esbuild.config.mjs
declare module "pdf-worker-source" {
	const source: string;
	export default source;
}
