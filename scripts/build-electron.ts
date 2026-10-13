import {build} from 'esbuild';
import {mkdir,copyFile} from 'node:fs/promises';
await mkdir('dist-electron',{recursive:true});
await build({entryPoints:['apps/pos-desktop/electron/main.ts'],outfile:'dist-electron/main.cjs',bundle:true,platform:'node',format:'cjs',external:['electron']});
await copyFile('apps/pos-desktop/electron/preload.cjs','dist-electron/preload.cjs');
console.log('Electron main and sandbox preload built.');
