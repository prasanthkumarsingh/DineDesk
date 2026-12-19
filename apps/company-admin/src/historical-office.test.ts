import {expect, it} from 'vitest';
import {menuAvailability} from './historical-office';

it('normalizes Excel availability values without guessing missing data', () => {
    for (const input of ['Yes', ' yes ', 'TRUE', '1']) expect(menuAvailability(input)).toBe('Yes');
    for (const input of ['No', ' NO ', 'false', '0']) expect(menuAvailability(input)).toBe('No');
    for (const input of ['', '2', 'Veg', 'Non-Veg']) expect(menuAvailability(input)).toBeUndefined();
});
