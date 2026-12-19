import {expect, it} from 'vitest';
import {annualEnd,subscriptionReminder} from './subscription';

it('shows a reminder only in the final 30 days of confirmed coverage', () => {
    const reminder = (daysLeft:number) => subscriptionReminder({status:'active',daysLeft});
    expect(reminder(31)).toBe('');
    expect(reminder(30)).toContain('30 days');
    expect(reminder(1)).toMatch(/1 day\./);
    expect(reminder(0)).toContain('today');
    expect(subscriptionReminder({status:'expired',daysLeft:null})).toContain('expired');
    expect(subscriptionReminder({status:'inactive',daysLeft:null})).toContain('No active');
    expect(subscriptionReminder()).toBe('');
});

it('uses inclusive annual terms and keeps stopped access distinct from expiry',()=>{
    expect(annualEnd('2026-12-19')).toBe('2027-12-18');
    expect(annualEnd('2028-02-29')).toBe('2029-02-28');
    expect(annualEnd('2027-03-01')).toBe('2028-02-29');
    expect(annualEnd('')).toBe('');
    expect(subscriptionReminder({status:'stopped',daysLeft:120})).toContain('stopped');
});
