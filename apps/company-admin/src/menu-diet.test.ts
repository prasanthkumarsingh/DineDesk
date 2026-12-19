import {expect, it} from 'vitest';
import {menuDiet} from './menu-diet';

it('recognizes older category labels without matching Veg inside Non Veg', () => {
    const diet = (category:string) => menuDiet({category,veg:false});
    expect(diet('Biryanis Veg')).toBe('Veg');
    expect(diet('Non Veg Main Course')).toBe('Non-Veg');
    expect(diet('Starters Non-Veg')).toBe('Non-Veg');
    expect(diet('Starters Egg')).toBe('Egg');
    expect(diet('Eggplant')).toBe('Needs review');
    expect(menuDiet({name:'Veg Thali',category:'Rice',veg:false})).toBe('Veg');
    expect(menuDiet({name:'Egg Curry',category:'Curry',veg:false})).toBe('Egg');
    expect(menuDiet({name:'Tomato soup',category:'Soups',veg:false})).toBe('Needs review');
});
it('keeps explicit selections ahead of category labels', () => {
    expect(menuDiet({foodType:'Non-Veg',veg:false,category:'Veg'})).toBe('Non-Veg');
    expect(menuDiet({foodType:'Egg',veg:false,category:'Rice'})).toBe('Egg');
    expect(menuDiet({veg:true,category:'Soups'})).toBe('Veg');
});
