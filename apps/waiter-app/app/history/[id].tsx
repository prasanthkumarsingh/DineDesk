import {DietText} from '../../src/DietText';
import {Text} from 'react-native';
import {useLocalSearchParams} from 'expo-router';
import {Card,Connection,Screen} from '../../src/components';
import {useWaiter} from '../../src/provider';
import {styles as s} from '../../src/tokens';
export default function History(){const {id}=useLocalSearchParams<{id:string}>(),m=useWaiter();return <><Connection/><Screen title="Accepted KOT history">{m.state?.tickets.filter(t=>t.orderId===id).map(t=><Card key={t.id}><Text style={s.heading}>{t.number} • {t.station}</Text><Text style={s.text}>Order accepted • {new Date(t.time).toLocaleTimeString()}</Text>{t.changes.map((c,i)=><DietText diet={c.foodType} style={s.text} key={i}>{c.action} {c.qty} × {c.name} • {c.modifier} {c.note}</DietText>)}{m.state?.jobs.filter(j=>j.ticketId===t.id).map(j=><Text style={s.muted} key={j.id}>{j.copy==='KITCHEN'?'Kitchen':'Billing counter'} print: {j.status==='printed'?'sent':j.status==='delivery-unknown'?'unknown':j.status}</Text>)}</Card>)}<Text style={s.muted}>The hub owns printing. Print failures do not reject an accepted order. Physical printing currently uses the existing POS simulator.</Text></Screen></>;}
