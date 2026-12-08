import qr from 'qrcode';
import {enrollmentSchema} from '../../../packages/contracts/src/waiter';

export function pairingAddress(value:string|undefined){
 if(!value)return undefined;
 const parsed=enrollmentSchema.shape.address.safeParse(value);if(!parsed.success)return undefined;
 const u=new URL(parsed.data);
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||['localhost','127.0.0.1','[::1]','0.0.0.0','[::]'].includes(u.hostname))return undefined;
 return u.origin;
}
export async function pairingQR(address:string,token:string,certificate?:string){return qr.toDataURL(JSON.stringify({address,token,...(certificate?{certificate}: {})}),{width:512,margin:4,errorCorrectionLevel:'M'});}
