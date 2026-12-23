import {profile,clientEnv} from '../../scripts/profile';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({mode}) => {
    const hosted = mode === 'admin' || mode === 'owner';
    const p=hosted?profile(process.env.DINEDESK_ENV,'../..'):undefined;
    if(process.env.DINEDESK_ENV && !hosted)throw Error('Choose admin or owner');
    return {
        envDir:false,envPrefix:'DD_UNUSED_',define:p?Object.fromEntries(Object.entries(clientEnv(p)).map(([k,v])=>['import.meta.env.'+k,JSON.stringify(v)])):{},
        plugins:[react(),tailwindcss(),{
            name:'portal-title',
            transformIndexHtml(html:string) {
                return mode === 'owner' ? html.replace(/<title>.*?<\/title>/,'<title>DineDesk Owner</title><link rel="manifest" href="/owner.webmanifest"/><meta name="apple-mobile-web-app-capable" content="yes"/>').replace('initial-scale=1.0','initial-scale=1.0, viewport-fit=cover').replace('#163c36','#2066d7') : html;
            }
        }],
        resolve:{dedupe:['react','react-dom']},
        base:hosted ? '/' : './',
        build:{outDir:p ? 'dist/'+p.name+'/'+mode : 'dist',emptyOutDir:true}
    };
});
