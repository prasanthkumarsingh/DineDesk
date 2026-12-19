import {occupiedTables} from '../../../../packages/contracts/src/table-occupancy';
import {DietText} from '../../src/DietText';
import {Text} from 'react-native';
import {router} from 'expo-router';
import {Button,Card,Screen,money} from '../../src/components';
import {useWaiter} from '../../src/provider';
import {styles as s} from '../../src/tokens';
export default function Orders(){const m=useWaiter(),occupied=m.state&&occupiedTables(m.state);return <Screen title="Active orders">{m.state?.orders.filter(o=>occupied?.has(o.table)).map(o=><Card key={o.id}><Text style={s.heading}>{m.state?.tables.find(table=>table.id===o.table)?.name||o.table} • {o.waiter}</Text><Text style={s.text}>{o.guests} guests • {money(o.lines.reduce((n,l)=>n+l.price*l.qty,0))} before tax</Text>{o.lines.map(l=><DietText item={m.state?.menu.find(d=>d.id===l.menuId)} key={l.id} style={s.muted}>{l.qty} × {l.name} • {l.guest} • {l.sent===l.qty?'Accepted':'POS draft / preparation pending'}</DietText>)}<Button title="View table" onPress={()=>router.push({pathname:'/table/[id]',params:{id:o.table}})}/></Card>)}</Screen>;}
