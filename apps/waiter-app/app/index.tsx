import {Redirect} from 'expo-router';
import {Text} from 'react-native';
import {useWaiter} from '../src/provider';
export default function Index(){const m=useWaiter();if(!m.restored)return <Text>Restoring device…</Text>;return <Redirect href={!m.device?'/pairing':!m.staff?'/login':'/(tabs)'}/>;}
