const {withMainApplication,withDangerousMod}=require('expo/config-plugins');
const fs=require('node:fs');
const path=require('node:path');
module.exports=function withRestaurantHTTPS(config){
 config=withMainApplication(config,c=>{
  if(!c.modResults.contents.includes('add(RestaurantHTTPSPackage())'))c.modResults.contents=c.modResults.contents.replace('PackageList(this).packages.apply {','PackageList(this).packages.apply {\n          add(RestaurantHTTPSPackage())');
  return c;
 });
 return withDangerousMod(config,['android',async c=>{
  const destination=path.join(c.modRequest.platformProjectRoot,'app/src/main/java/in/dinedesk/waiter');
  fs.mkdirSync(destination,{recursive:true});
  fs.copyFileSync(path.join(c.modRequest.projectRoot,'native/android/RestaurantHTTPSModule.kt'),path.join(destination,'RestaurantHTTPSModule.kt'));
  return c;
 }]);
};
