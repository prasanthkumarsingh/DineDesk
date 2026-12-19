import {Text, View, type TextProps} from 'react-native';
import {dietSquare, menuDiet, type DietLabel} from '../../../packages/contracts/src/menu-diet';

type Dish = Parameters<typeof menuDiet>[0];

export function DietText({item, diet, children, style}: {item?: Dish; diet?: DietLabel; children: TextProps['children']; style: TextProps['style']}) {
    const type = diet ?? (item && menuDiet(item));
    const square = type && dietSquare(type);
    return <View style={{flexDirection:'row', alignItems:'center', gap:7}}>
        {square && <View accessible accessibilityLabel={type} style={square.frame}>
            <View style={square.center}/>
        </View>}
        <Text style={[style, {flexShrink:1}]}>{children}</Text>
    </View>;
}
