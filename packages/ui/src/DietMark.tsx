import {dietSquare, menuDiet, type DietLabel} from '../../contracts/src/menu-diet';

export function DietMark({item, diet}: {item?: Parameters<typeof menuDiet>[0]; diet?: DietLabel}) {
    const type = diet ?? (item && menuDiet(item));
    if (!type) return null;
    const {frame, center} = dietSquare(type);
    return <span role="img" aria-label={type} title={type} style={{
        ...frame, display:'inline-block', boxSizing:'border-box',
        borderStyle:'solid', verticalAlign:'middle', flexShrink:0
    }}><span style={{...center, display:'block'}}/></span>;
}
