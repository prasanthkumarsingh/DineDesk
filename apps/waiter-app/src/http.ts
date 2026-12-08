import {NativeModules} from 'react-native';
export async function jsonRequest(url:string,options:RequestInit={},pin?:{address:string;certificate:string}){
 if(pin){
  if(new URL(url).origin!==new URL(pin.address).origin||new URL(url).protocol!=='https:')throw Error('Restaurant certificate can only be used for its paired HTTPS origin');
  if(!NativeModules.RestaurantHTTPS)throw Error('Update the waiter APK to enable simple QR pairing. This older build does not include secure local POS connections.');
  const headers=Object.fromEntries(new Headers(options.headers).entries());
  const result=await NativeModules.RestaurantHTTPS.request(url,pin.certificate,options.method||'GET',headers,options.body===undefined?null:String(options.body)) as {status:number;contentType:string;body:string};
  if(!result.contentType.includes('application/json'))throw Error('POS returned an invalid response. Check that the QR is from your POS.');
  return {response:{ok:result.status>=200&&result.status<300,status:result.status},data:JSON.parse(result.body)};
 }
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{const response=await fetch(url,{...options,signal:controller.signal});if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Hub returned a non-JSON response. Check the hub address and HTTPS proxy routing.');const data=await response.json();return {response,data};}catch(error){if(error instanceof TypeError||error instanceof Error&&error.name==='AbortError')throw Error('Cannot reach restaurant hub. Check Wi-Fi, POS LAN address, firewall and Android certificate trust. Drafts remain not sent to kitchen.');throw error;}finally{clearTimeout(timer);}
}
