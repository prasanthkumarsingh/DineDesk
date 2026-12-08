import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { validateRecoverySession } from './recovery';

const redirect = 'http://127.0.0.1:5180/reset-password';

function fixture() {
    const user = { id: 'existing-user' };
    const storage = new Map<string, string>();
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input));
        if (pathname.endsWith('/recover')) return Response.json({});
        if (pathname.endsWith('/token')) return Response.json({
            access_token: 'test-access-token', refresh_token: 'test-refresh-token', expires_in: 3600, user,
        });
        if (pathname.endsWith('/user')) return Response.json(user);
        throw new Error(`Unexpected auth request: ${pathname}`);
    });
    const { auth } = createClient('https://project.example.test', 'publishable-key', {
        auth: {
            flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'test-auth',
            storage: {
                getItem: key => storage.get(key) ?? null,
                setItem: (key, value) => { storage.set(key, value); },
                removeItem: key => { storage.delete(key); },
            },
        },
        global: { fetch },
    });
    return { auth, fetch, storage };
}

describe('Supabase password recovery callback', () => {
    it('requests a PKCE recovery link and verifies the existing user', async () => {
        const { auth, fetch } = fixture();
        expect((await auth.resetPasswordForEmail('admin@example.test', { redirectTo: redirect })).error).toBeNull();
        expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('redirect_to')).toBe(redirect);
        await expect(validateRecoverySession(auth, new URL(`${redirect}?code=one-time-code`))).resolves.toBe('existing-user');
        expect(String(fetch.mock.calls[2][0])).toMatch(/\/auth\/v1\/user$/);
    });

    it('rejects an ordinary PKCE sign-in callback', async () => {
        const { auth, storage } = fixture();
        storage.set('test-auth-code-verifier', JSON.stringify('sign-in-verifier'));
        await expect(validateRecoverySession(auth, new URL(`${redirect}?code=sign-in-code`))).resolves.toBeNull();
    });

    it('rejects missing or expired links before exchanging a code', async () => {
        const { auth, fetch } = fixture();
        await expect(validateRecoverySession(auth, new URL(redirect))).resolves.toBeNull();
        await expect(validateRecoverySession(auth, new URL(`${redirect}#error=access_denied&error_code=otp_expired`))).resolves.toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });
});
