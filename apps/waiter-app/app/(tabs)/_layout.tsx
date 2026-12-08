import {Tabs,Redirect} from 'expo-router';
import {View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Connection} from '../../src/components';
import {useWaiter} from '../../src/provider';
export default function Layout(){const m=useWaiter(),insets=useSafeAreaInsets();if(!m.device)return <Redirect href="/pairing"/>;if(!m.staff)return <Redirect href="/login"/>;return <View style={{flex:1,paddingTop:insets.top}}><Connection/><Tabs screenOptions={{tabBarActiveTintColor:'#167568',tabBarStyle:{minHeight:65},tabBarLabelStyle:{fontSize:14}}}><Tabs.Screen name="index" options={{title:'Tables',headerShown:false}}/><Tabs.Screen name="orders" options={{title:'Orders'}}/><Tabs.Screen name="ready" options={{title:'Ready'}}/><Tabs.Screen name="more" options={{title:'More'}}/></Tabs></View>;}
