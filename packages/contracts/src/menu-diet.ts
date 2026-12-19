import type {MenuItem} from './index';

export const foodTypes = ['Veg', 'Non-Veg', 'Egg'] as const;
export type FoodType = typeof foodTypes[number];

export const dietLabels = [...foodTypes, 'Needs review'] as const;
export type DietLabel = typeof dietLabels[number];

export function menuDiet(item: Pick<MenuItem, 'foodType' | 'veg' | 'category'> & {name?:string}): DietLabel {
    if (item.foodType && foodTypes.includes(item.foodType)) return item.foodType;
    if (item.veg) return 'Veg';
    // Earlier workbooks assigned false even when no classification was supplied.
    const labels = [item.category, item.name ?? ''].map(label => label.replace(/[_-]/g, ' '));
    if (labels.some(label => /\bnon\s*veg(?:etarian)?\b/i.test(label))) return 'Non-Veg';
    if (labels.some(label => /\beggs?\b/i.test(label) && !/\begg\s*free\b/i.test(label))) return 'Egg';
    if (labels.some(label => /\bveg(?:etarian)?\b/i.test(label))) return 'Veg';
    if (labels.some(label => /\b(chicken|mutton|sea\s*food|fish|prawns?|lamb|meat|beef|pork)\b/i.test(label))) return 'Non-Veg';
    return 'Needs review';
}

export const dietColors: Record<DietLabel, string> = {
    Veg: '#16834B', 'Non-Veg': '#D03732', Egg: '#F4BF12', 'Needs review': '#77858F'
};
export function dietSquare(type: DietLabel) {
    const color = dietColors[type];
    return {
        frame: {width: 17, height: 17, borderRadius: 5, padding: 2, borderWidth: 1, borderColor: color},
        center: {width: 11, height: 11, borderRadius: 3, backgroundColor: color}
    };
}
