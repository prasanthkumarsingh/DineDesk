import {readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {resolve} from 'node:path'
export const refs:Record<string,string>={dev:'styacdhkswkbpvjjhkkj',prod:'cpwrxheeqzxzekslgglk'}
export const origins={dev:{owner:'https://dinedesk-owner-dev.pages.dev',admin:'https://dinedesk-admin-dev.pages.dev'},prod:{site:'https://dinedesk.co.in',owner:'https://owner.dinedesk.co.in',admin:'https://admin.dinedesk.co.in'}} as const
export function profile(name=process.env.DINEDESK_ENV,root=process.cwd()){
 if(name!=='dev'&&name!=='prod')throw Error('Select dev or prod explicitly')
 const ref=refs[name]
 if(!/^[a-z]{20}$/.test(ref)||refs.dev===refs.prod)throw Error('Pin a distinct reviewed production project first')
 const {PROJECT_REF,PUBLISHABLE_KEY:key,OWNER_ORIGIN:owner}=process.env.DD_COMPILE_FIXTURE==='1'?{PROJECT_REF:ref,PUBLISHABLE_KEY:'sb_publishable_fixture_only',OWNER_ORIGIN:origins[name].owner}:parseEnv(readFileSync(resolve(root,'.env.'+name+'.local'),'utf8'))
 if(PROJECT_REF!==ref||!/^sb_publishable_[\w-]+$/.test(key||'')||owner!==origins[name].owner)throw Error('Invalid project, public key or owner origin')
 return {name,ref,key:key!,owner,url:'https://'+ref+'.supabase.co'}
}
export function clientEnv(p:ReturnType<typeof profile>){
 return {VITE_SUPABASE_URL:p.url,VITE_SUPABASE_PUBLISHABLE_KEY:p.key,VITE_SUPABASE_ANON_KEY:p.key,VITE_OWNER_ORIGIN:p.owner}
}
