import {DietText} from './DietText';
import React from 'react';
import {Image,Pressable,ScrollView,Text,TextInput,View,type TextInputProps} from 'react-native';
import {Link} from 'expo-router';
import {styles as s,colors} from './tokens';
import {useWaiter} from './provider';
export const money=(n:number)=>'₹'+(n/100).toFixed(2);
export function Button({title,dish,onPress,disabled=false,secondary=false}:{title:string;dish?:import('../../../packages/contracts/src/index').MenuItem;onPress:()=>void;disabled?:boolean;secondary?:boolean}){return <Pressable accessibilityRole="button" accessibilityState={{disabled}} onPress={onPress} disabled={disabled} style={[s.button,secondary&&s.secondary,disabled&&s.disabled]}>{dish?<DietText item={dish} style={[s.buttonText,secondary&&s.secondaryText]}>{title}</DietText>:<Text style={[s.buttonText,secondary&&s.secondaryText]}>{title}</Text>}</Pressable>;}
export function Field({label,...props}:TextInputProps&{label:string}){return <View style={{gap:5}}><Text style={s.muted}>{label}</Text><TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={s.input} {...props}/></View>;}
export function Screen({title,children}:{title:string;children:React.ReactNode}){return <ScrollView style={s.screen} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}><View style={{flexDirection:'row',alignItems:'center',gap:10}}><Image source={require('../assets/dinedesk.png')} style={{width:36,height:36}}/><Text style={[s.title,{flex:1}]}>{title}</Text></View>{children}</ScrollView>;}
export function Card({children,unsent=false,ready=false}:{children:React.ReactNode;unsent?:boolean;ready?:boolean}){return <View style={[s.card,unsent&&s.unsent,ready&&s.ready]}>{children}</View>;}
export function Connection(){const m=useWaiter(),count=m.entries.filter(e=>!['accepted','cancelled'].includes(e.status)).length;return <Link href="/sync" style={s.status}><Text style={s.muted}>{m.device?.address==='demo'?'DEMO | ':''}{m.reachable?'POS connected':'Branch unreachable - check delivery'}{count?' | '+count+' pending':''}</Text></Link>;}

