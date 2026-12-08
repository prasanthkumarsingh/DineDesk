const {getDefaultConfig}=require('expo/metro-config');
const path=require('node:path');
const config=getDefaultConfig(__dirname);
// The POS uses a different React patch. Native's renderer must get only its own React.
const mobileReact=path.dirname(require.resolve('react/package.json',{paths:[__dirname]}));
const mobileDOM=path.dirname(require.resolve('react-dom/package.json',{paths:[__dirname]}));
config.resolver.resolveRequest=(context,moduleName,platform)=>{
 for(const [name,root] of [['react',mobileReact],['react-dom',mobileDOM]]){
  if(moduleName===name||moduleName.startsWith(name+'/')){
   const resolved=require.resolve(moduleName===name?root:path.join(root,moduleName.slice(name.length+1)));
   return {filePath:resolved,type:'sourceFile'};
  }
 }
 return context.resolveRequest(context,moduleName,platform);
};
module.exports=config;
