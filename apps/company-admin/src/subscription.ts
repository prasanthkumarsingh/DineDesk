export type SubscriptionStatus = {
    status: 'active' | 'inactive' | 'expired' | 'stopped';
    endsOn?: string | null;
    daysLeft: number | null;
};

export function subscriptionReminder(data?: SubscriptionStatus) {
    if (!data) return '';
    if (data.status === 'stopped') return 'Your subscription has been stopped. Please contact customer care.';
    if (data.status === 'expired') return 'Your subscription has expired. Please contact customer care.';
    if (data.status === 'inactive') return 'No active subscription. Please contact customer care.';
    const days = data.daysLeft;
    if (days == null || days > 30) return '';
    if (days === 0) return 'Your subscription ends today.';
    return `Your subscription ends in ${days} ${days === 1 ? 'day' : 'days'}.`;
}

// Match the database's inclusive anniversary and Feb 29 rule without local timezone shifts.
export function annualEnd(start: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return '';
    const [year,month,day]=start.split('-').map(Number);
    if (year >= 9999) return '';
    return new Date(Date.UTC(year+1,month-1,day-1)).toISOString().slice(0,10);
}
