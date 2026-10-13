import {build} from 'esbuild';
import {copyFile,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
await mkdir('dist-electron',{recursive:true});await build({entryPoints:['apps/pos-desktop/electron/main.ts'],outfile:'dist-electron/main.cjs',bundle:true,platform:'node',format:'cjs',external:['electron']});await copyFile('apps/pos-desktop/electron/preload.cjs','dist-electron/preload.cjs');
const desktopEnv={...process.env};delete desktopEnv.ELECTRON_RUN_AS_NODE;
const child=spawn(process.platform==='win32'?'node_modules/electron/dist/electron.exe':'node_modules/.bin/electron',['.'],{stdio:'inherit',env:desktopEnv});child.on('exit',code=>process.exit(code||0));
