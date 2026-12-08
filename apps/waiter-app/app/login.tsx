import {useEffect,useState} from 'react';
import {Text,View} from 'react-native';
import {Redirect,router} from 'expo-router';
import type {StaffDirectoryEntry} from '../../../packages/contracts/src/index';
import {useWaiter} from '../src/provider';
import {Button,Field,Screen} from '../src/components';
import {styles as s} from '../src/tokens';

export default function Login(){
 const m=useWaiter();
 const [directory,setDirectory]=useState<StaffDirectoryEntry[]>(),[search,setSearch]=useState(''),[person,setPerson]=useState<StaffDirectoryEntry>();
 const [pin,setPin]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let current=true;
  setDirectory(undefined);setPerson(undefined);setPin('');setError('');
  if(m.api?.directory)void m.api.directory().then(rows=>{if(current)setDirectory(rows);}).catch(()=>{if(current)setError('Staff list unavailable. Check the hub connection and retry.');});
  return ()=>{current=false;};
 },[m.api,retry]);
 if(!m.device)return <Redirect href="/pairing"/>;
 return <Screen title="Staff login">
  {!person?<><Field label="Find your name" value={search} onChangeText={setSearch}/>
   <View style={{gap:8}}>{directory?.filter(row=>[row.name,row.role,row.code].some(value=>value.toLowerCase().includes(search.trim().toLowerCase()))).map(row=><Button key={row.id} title={row.name+' / '+row.role+' / '+row.code} secondary onPress={()=>{setPerson(row);setError('');}}/>)}</View>
   {directory?.length===0&&<Text>No waiter staff are available for this branch.</Text>}
   <Button title="Refresh staff list" secondary onPress={()=>setRetry(n=>n+1)}/>
  </>:<>
   <Text>{person.name} / {person.role} / {person.code}</Text>
   <Button title="Choose another name" secondary onPress={()=>{setPerson(undefined);setPin('');setError('');}}/>
   <Field label="Staff PIN" keyboardType="number-pad" secureTextEntry value={pin} onChangeText={setPin}/>
   <Button title="Sign in" disabled={busy||!m.api||pin.length<4} onPress={()=>{setBusy(true);void m.login(person.id,pin).then(()=>router.replace('/(tabs)')).catch(e=>{setPin('');setError(e.message);}).finally(()=>setBusy(false));}}/>
  </>}
  {!!error&&<Text style={s.error}>{error}</Text>}
  {m.device.address==='demo'&&<Text style={s.muted}>Demo PINs. Meera and Arjun use 1234. Manager uses 2468.</Text>}
  <Button title="Pair another hub" secondary onPress={()=>router.push('/pairing')}/>
 </Screen>;
}
