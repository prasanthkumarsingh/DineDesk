import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const url = 'http://127.0.0.1:54321';
const key = process.env.DINEDESK_LOCAL_PUBLISHABLE_KEY;
assert(key, 'Set DINEDESK_LOCAL_PUBLISHABLE_KEY to the local Supabase publishable key.');

function checked({ data, error }) {
    if (error) throw new Error(error.message);
    return data;
}

async function owner(emailVariable, passwordVariable) {
    const email = process.env[emailVariable];
    const password = process.env[passwordVariable];
    assert(email && password, 'Provide credentials for both local test owners.');
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { session } = checked(await client.auth.signInWithPassword({ email, password }));
    assert(session, 'Owner sign-in did not return a session.');
    const restaurants = checked(await client.from('restaurants').select('id,name,branches(id,name)'));
    assert.equal(restaurants.length, 1);
    assert.equal(restaurants[0].branches.length, 2);
    return { token: session.access_token, restaurant: restaurants[0] };
}

const a = await owner('DINEDESK_OWNER_A_EMAIL', 'DINEDESK_OWNER_A_PASSWORD');
const b = await owner('DINEDESK_OWNER_B_EMAIL', 'DINEDESK_OWNER_B_PASSWORD');
assert.notEqual(a.restaurant.id, b.restaurant.id);

async function request(token, table, id, method) {
    const response = await fetch(url + '/rest/v1/' + table + '?id=eq.' + encodeURIComponent(id), {
        method,
        headers: {
            apikey: key,
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
        },
        body: method === 'PATCH' ? JSON.stringify({ name: 'Unauthorized change' }) : undefined,
    });
    if (method === 'GET') {
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), []);
    } else {
        assert.equal(response.status, 403);
        assert.equal((await response.json()).code, '42501');
    }
}

for (const [caller, target] of [[a, b], [b, a]]) {
    for (const method of ['GET', 'PATCH']) {
        await request(caller.token, 'restaurants', target.restaurant.id, method);
        for (const branch of target.restaurant.branches) {
            await request(caller.token, 'branches', branch.id, method);
        }
    }
}
console.log('Both owners saw their own restaurant and two branches. All cross-restaurant GET and PATCH checks passed.');
