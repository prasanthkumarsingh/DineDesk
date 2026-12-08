import type { SupabaseClient } from '@supabase/supabase-js';

export async function validateRecoverySession(auth: SupabaseClient['auth'], callback: URL) {
    const code = callback.searchParams.get('code');
    const fragment = new URLSearchParams(callback.hash.slice(1));
    if (!code || callback.searchParams.has('error') || fragment.has('error')) return null;

    try {
        const { data, error } = await auth.exchangeCodeForSession(code);
        if (error || !data.session || !('redirectType' in data) || data.redirectType !== 'PASSWORD_RECOVERY') return null;
        const verified = await auth.getUser();
        return !verified.error && verified.data.user.id === data.session.user.id ? data.session.user.id : null;
    } catch {
        return null;
    }
}
