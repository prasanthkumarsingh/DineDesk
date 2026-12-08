import {StyleSheet} from 'react-native';
import {colors as c} from './tokens';
export const q=StyleSheet.create({
 header:{padding:16,gap:10},between:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
 chip:{minHeight:40,paddingHorizontal:14,paddingVertical:9,borderRadius:20,backgroundColor:'#e4efec',justifyContent:'center'},chipOn:{backgroundColor:c.primary},chipText:{fontSize:14,fontWeight:'600',color:c.primary},chipTextOn:{color:'#fff'},
 food:{paddingVertical:14,paddingHorizontal:16,backgroundColor:c.paper,borderBottomWidth:1,borderColor:c.border,flexDirection:'row',alignItems:'center',gap:12},foodName:{fontSize:17,fontWeight:'600',color:c.ink},foodDetail:{fontSize:14,color:c.muted,marginTop:5},
 step:{width:48,height:48,borderRadius:10,backgroundColor:'#e4efec',alignItems:'center',justifyContent:'center'},stepText:{fontSize:24,fontWeight:'600',color:c.primary},count:{minWidth:24,textAlign:'center',fontSize:18,fontWeight:'700',color:c.ink},
 smallLink:{minHeight:40,justifyContent:'center'},linkText:{fontSize:14,fontWeight:'600',color:c.primary},
 tile:{padding:16,minHeight:144,borderRadius:14,borderWidth:1,borderColor:c.border,backgroundColor:c.paper,justifyContent:'space-between',gap:8},occupied:{backgroundColor:'#e5f2ee',borderColor:'#a7cfc2'},tableNumber:{fontSize:27,fontWeight:'700',color:c.ink},
 footer:{padding:14,gap:10,backgroundColor:c.paper,borderTopWidth:1,borderColor:c.border},success:{padding:12,backgroundColor:'#d7f6e1',borderRadius:10},modal:{flex:1,backgroundColor:c.background},
});
