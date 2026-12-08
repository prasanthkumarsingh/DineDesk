declare module 'qrcode' {
 const qr:{toDataURL:(text:string,options:{width?:number;margin?:number;errorCorrectionLevel?:string})=>Promise<string>};
 export default qr;
}
