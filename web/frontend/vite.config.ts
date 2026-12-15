import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

// The Cloudflare plugin spawns workerd via Miniflare during `vite dev`/`preview`.
// On machines without the Visual C++ Redistributable, workerd.exe fails to start
// (STATUS_DLL_NOT_FOUND), crashing the dev server. This SPA has no Worker entry
// point (wrangler.jsonc only configures static assets), so plain Vite serves it
// identically in dev (with /api proxy to the Express backend). The Cloudflare
// plugin is therefore only applied to production builds; `wrangler deploy`
// uses dist/ + wrangler.jsonc directly and is unaffected.
// Set SCIP_DEV_CLOUDFLARE=1 to re-enable Workers emulation in dev (requires
// the VC++ Redistributable: https://aka.ms/vs/17/release/vc_redist.x64.exe).
const useCloudflareInDev = process.env.SCIP_DEV_CLOUDFLARE === '1';

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    ...(command === 'build' || useCloudflareInDev ? [cloudflare()] : []),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/uploads': 'http://localhost:3001',
    },
  },
}));
