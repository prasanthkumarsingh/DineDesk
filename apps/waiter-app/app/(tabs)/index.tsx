import {occupiedTables} from '../../../../packages/contracts/src/table-occupancy';
import {Pressable,ScrollView,Text,View,useWindowDimensions} from 'react-native';
import {router} from 'expo-router';
import {Button,Screen,money} from '../../src/components';
import {useWaiter} from '../../src/provider';
import {useUI} from '../../src/ui-store';
import {styles as s} from '../../src/tokens';
import {q} from '../../src/quick-styles';
export default function Tables(){const m=useWaiter(),ui=useUI(),{width}=useWindowDimensions();
 const occupied=occupiedTables(m.state ?? {orders:[],tickets:[]});
 const columns=width>=900?4:width>=600?3:2;
 return <Screen title="Choose a table"><ScrollView horizontal showsHorizontalScrollIndicator={false}><View style={{flexDirection:'row',gap:8}}>{['All',...new Set(m.state?.tables.map(t=>t.section))].map(section=><Pressable key={section} onPress={()=>ui.set({section})} style={[q.chip,ui.section===section&&q.chipOn]}><Text style={[q.chipText,ui.section===section&&q.chipTextOn]}>{section==='All'?'All tables':section}</Text></Pressable>)}<Pressable onPress={()=>ui.set({mine:!ui.mine})} style={[q.chip,ui.mine&&q.chipOn]}><Text style={[q.chipText,ui.mine&&q.chipTextOn]}>My tables</Text></Pressable></View></ScrollView>
 <Text style={s.muted}>Tap a table to take an order.</Text>{!m.state&&<Text style={s.error}>Cannot load tables. Check your POS connection.</Text>}
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>{m.state?.tables.filter(t=>ui.section==='All'||t.section===ui.section).filter(t=>!ui.mine||(occupied.has(t.id)&&(occupied.get(t.id)?.waiterId||occupied.get(t.id)?.waiter)===m.staff?.actor)).map(t=>{const order=occupied.get(t.id),ready=m.state?.tickets.some(k=>k.orderId===order?.id&&m.state?.preparation?.some(p=>p.ticketId===k.id&&p.status==='Ready'));return <View key={t.id} style={{width:(Math.min(width,1100)-32-12*(columns-1))/columns}}><Pressable accessibilityRole="button" accessibilityLabel={`Table ${t.name||t.id}, ${order?'take order':t.disabled?'disabled':'available'}`} disabled={t.disabled&&!order} style={[q.tile,order&&q.occupied,ready&&s.ready]} onPress={()=>router.push(order?{pathname:'/menu/[id]',params:{id:order.id}}:{pathname:'/table/[id]',params:{id:t.id}})}><View style={q.between}><Text style={q.tableNumber}>{t.name||t.id}</Text><Text style={s.muted}>{t.seats? t.seats+' seats':''}</Text></View><Text style={s.text}>{ready?'Food ready':order?'Take order':t.disabled?'Disabled':'Available'}</Text><Text style={s.muted}>{order?`${order.guests} guests - ${money(order.lines.reduce((n,l)=>n+l.price*l.qty,0))}`:t.section}</Text></Pressable></View>;})}</View>
 <Button secondary title="Refresh tables" onPress={()=>void m.refresh()}/></Screen>;
}
