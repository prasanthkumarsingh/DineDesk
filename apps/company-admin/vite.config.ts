import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({mode}) => {
    const hosted = mode === 'admin' || mode === 'owner';
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    if (hosted) {
        if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.VITE_SUPABASE_URL ?? '') ||
            !/^sb_publishable_[\w-]+$/.test(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''))
            throw Error('Pages requires an HTTPS Supabase project URL and sb_publishable_ key');
        if (mode === 'admin' && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(env.VITE_OWNER_ORIGIN ?? ''))
            throw Error('Set VITE_OWNER_ORIGIN to the HTTPS Owner origin without a trailing slash');
    }
    return {
        plugins:[react(),tailwindcss(),{
            name:'portal-title',
            transformIndexHtml(html:string) {
                return mode === 'owner' ? html.replace('Company Admin','Owner Portal') : html;
            }
        }],
        resolve:{dedupe:['react','react-dom']},
        base:hosted ? '/' : './',
        build:{outDir:hosted ? 'dist/'+mode : 'dist',emptyOutDir:true}
    };
});
