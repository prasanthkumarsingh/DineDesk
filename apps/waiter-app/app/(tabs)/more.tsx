import {Text} from 'react-native';
import {router} from 'expo-router';
import {Button,Card,Screen} from '../../src/components';
import {useWaiter} from '../../src/provider';
import {styles as s} from '../../src/tokens';
export default function More(){const m=useWaiter();return <Screen title="Profile & more"><Card><Text style={s.heading}>{m.staff?.actor}</Text><Text style={s.muted}>Outlet: {m.device?.outletId}</Text><Text style={s.muted}>Tenant: {m.device?.tenantId}</Text><Text style={s.muted}>Device: {m.device?.deviceId}</Text><Text style={s.muted}>{m.device?.address}</Text><Text style={s.muted}>{m.device?.address==='demo'?'Isolated demo authentication':'Paired outlet staff session'}</Text></Card><Button title="Connect to POS / scan QR" onPress={()=>router.push('/pairing')}/><Button title="Connection & sync status" onPress={()=>router.push('/sync')}/><Button title="Log out (drafts remain on this device)" secondary onPress={()=>{void m.logout().then(()=>router.replace('/login'));}}/></Screen>;}

