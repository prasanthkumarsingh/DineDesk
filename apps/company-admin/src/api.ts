import { z } from 'zod';
import { seed } from './seed';
import { branchSchema, businessSchema, contactSchema, onboardingSchema, can, roles, deviceTypes, type Permission, type DemoState, type CompanyRole, type OnboardingInput, type Branch, type DeviceType } from './model';
export type Command = {
    type: 'onboard';
    input: OnboardingInput;
    requestId: string;
} | {
    type: 'draft';
    input: Partial<OnboardingInput> | null;
} | {
    type: 'customer';
    restaurantId: string;
    input: {
        name: string;
        code: string;
        contact: string;
        email: string;
        phone: string;
    };
} | {
    type: 'branch';
    restaurantId: string;
    id?: string;
    input: Omit<Branch, 'id' | 'restaurantId'>;
} | {
    type: 'invite';
    restaurantId?: string;
    email: string;
    role?: CompanyRole;
} | {
    type: 'invitation';
    id: string;
    action: 'cancel' | 'resend' | 'expire';
} | {
    type: 'owner';
    restaurantId: string;
    id: string;
    action: 'suspend';
} | {
    type: 'transfer';
    restaurantId: string;
    ownerId: string;
    name: string;
    email: string;
    reason: string;
} | {
    type: 'subscription';
    restaurantId: string;
    planId: string;
    interval: 'monthly' | 'annual';
    branchLimit: number;
    deviceLimit: number;
    trialEnd: string;
    renewalDate: string;
} | {
    type: 'activation';
    restaurantId: string;
    branchId: string;
    deviceType: DeviceType;
    replacementDeviceId?: string;
} | {
    type: 'redeem' | 'revokeActivation' | 'expireActivation';
    restaurantId: string;
    id: string;
} | {
    type: 'device';
    restaurantId: string;
    id: string;
} | {
    type: 'user';
    id: string;
    role: CompanyRole;
    status: 'active' | 'suspended';
} | {
    type: 'ticket';
    restaurantId: string;
    branchId: string;
    subject: string;
    priority: 'low' | 'medium' | 'high';
} | {
    type: 'note';
    restaurantId: string;
    id: string;
    note: string;
    status: 'open' | 'pending' | 'resolved';
} | {
    type: 'access';
    restaurantId: string;
    branchId: string;
    reason: string;
    scope: 'hub-diagnostics' | 'device-metadata';
    hours: number;
} | {
    type: 'profile';
    name: string;
    email: string;
} | {
    type: 'reset';
};
export const commandPermission: Record<Command['type'], Permission> = { onboard: 'onboard', draft: 'onboard', customer: 'editCustomer', branch: 'branches', invite: 'owners', invitation: 'owners', owner: 'owners', transfer: 'owners', subscription: 'billing', activation: 'devices', redeem: 'devices', revokeActivation: 'devices', expireActivation: 'devices', device: 'devices', user: 'team', ticket: 'support', note: 'support', access: 'support', profile: 'settings', reset: 'settings' };
export interface CompanySummary {
    customers: number;
    active: number;
    trial: number;
    suspended: number;
    branches: number;
    devices: number;
    subscriptionMrr: number;
}
export type AdminSnapshot = DemoState & {
    summary: CompanySummary;
};
export interface AdminApi {
    read(role: CompanyRole, restaurantId?: string): Promise<AdminSnapshot>;
    execute(role: CompanyRole, command: Command): Promise<string>;
    failNext(): void;
}
export interface StorageAdapter {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}
export const STORAGE_KEY = 'dinedesk-company-demo-v1';
const text = z.string().trim().min(2).max(500);
const id = () => crypto.randomUUID();
const iso = (time: number) => new Date(time).toISOString();
// Validate persisted fixtures structurally and relationally. Storage is untrusted, never an identity source.
const record = z.object({ id: z.string().min(1) }).passthrough();
const persisted = z.object({ version: z.literal(1), restaurants: z.array(record.extend(businessSchema.shape).extend(contactSchema.shape).extend({ status: z.enum(['trial', 'active', 'suspended']), createdAt: z.iso.datetime() })), branches: z.array(record.extend(branchSchema.shape).extend({ restaurantId: z.string() })), users: z.array(record.extend({ name: text, email: z.email(), role: z.enum(roles), status: z.enum(['active', 'suspended']) })), owners: z.array(record.extend({ restaurantId: z.string(), name: text, email: z.email(), status: z.enum(['active', 'suspended']) })), invitations: z.array(record.extend({ restaurantId: z.string().optional(), email: z.email(), kind: z.enum(['owner', 'company']), role: z.enum(roles).optional(), status: z.enum(['draft', 'cancelled']), expiresAt: z.iso.datetime() })), plans: z.array(record.extend({ name: text, monthlyPrice: z.number().nonnegative(), branchLimit: z.number().int().positive(), deviceLimit: z.number().int().positive(), features: z.array(z.string()) })), subscriptions: z.array(record.extend({ restaurantId: z.string(), planId: z.string(), status: z.enum(['trial', 'active', 'grace', 'suspended']), interval: z.enum(['monthly', 'annual']), trialEnd: z.iso.date(), renewalDate: z.iso.date(), branchLimit: z.number().int().positive(), deviceLimit: z.number().int().positive(), history: z.array(z.string()) })), devices: z.array(record.extend({ restaurantId: z.string(), branchId: z.string(), name: text, type: z.enum(deviceTypes), status: z.enum(['active', 'revoked']), version: z.string(), lastSeen: z.iso.datetime() })), activations: z.array(record.extend({ restaurantId: z.string(), branchId: z.string(), type: z.enum(deviceTypes), code: z.string(), expiresAt: z.iso.datetime(), status: z.enum(['pending', 'redeemed', 'revoked']), replacementDeviceId: z.string().optional() })), tickets: z.array(record.extend({ restaurantId: z.string(), branchId: z.string(), subject: text, priority: z.enum(['low', 'medium', 'high']), status: z.enum(['open', 'pending', 'resolved']), notes: z.array(z.string()) })), access: z.array(record.extend({ restaurantId: z.string(), branchId: z.string(), reason: text, scope: z.enum(['hub-diagnostics', 'device-metadata']), expiresAt: z.iso.datetime(), approval: z.enum(['pending', 'approved', 'rejected']) })), audit: z.array(record.extend({ actor: z.string(), action: z.string(), restaurantId: z.string().optional(), branchId: z.string().optional(), timestamp: z.iso.datetime(), result: z.enum(['success', 'rejected']), before: z.string().optional(), after: z.string().optional() })), profile: z.object({ name: text, email: z.email() }), draft: onboardingSchema.partial().nullable(), idempotency: z.record(z.string(), z.string()) });
export function validateState(value: unknown): DemoState {
    const s = persisted.parse(value) as DemoState;
    const restaurant = (rid: string) => { if (!s.restaurants.some(r => r.id === rid))
        throw Error('Invalid restaurant reference'); };
    for (const rows of [s.restaurants, s.branches, s.users, s.owners, s.invitations, s.plans, s.subscriptions, s.devices, s.activations, s.tickets, s.access, s.audit])
        if (new Set(rows.map(r => r.id)).size !== rows.length)
            throw Error('Duplicate identity');
    for (const b of s.branches)
        restaurant(b.restaurantId);
    for (const rows of [s.owners, s.subscriptions, s.devices, s.activations, s.tickets, s.access])
        for (const row of rows)
            restaurant(row.restaurantId);
    for (const row of [...s.devices, ...s.activations, ...s.tickets, ...s.access])
        if (!s.branches.some(b => b.id === row.branchId && b.restaurantId === row.restaurantId))
            throw Error('Cross-restaurant branch reference');
    for (const row of s.invitations)
        if (row.restaurantId)
            restaurant(row.restaurantId);
    for (const sub of s.subscriptions)
        if (!s.plans.some(p => p.id === sub.planId))
            throw Error('Invalid plan');
    if (!s.users.some(u => u.status === 'active' && u.role === 'Super Admin'))
        throw Error('Missing active Super Admin');
    for (const r of s.restaurants) {
        if (!s.owners.some(o => o.restaurantId === r.id && o.status === 'active') || s.subscriptions.filter(v => v.restaurantId === r.id).length !== 1)
            throw Error('Invalid account ownership/subscription');
    }
    if (new Set(s.restaurants.map(r => r.code)).size !== s.restaurants.length)
        throw Error('Duplicate customer code');
    if (new Set(s.branches.map(b => b.restaurantId + ':' + b.code)).size !== s.branches.length)
        throw Error('Duplicate branch code');
    const hubs = s.devices.filter(d => d.type === 'POS hub' && d.status === 'active');
    if (new Set(hubs.map(d => d.branchId)).size !== hubs.length)
        throw Error('Duplicate primary hub');
    return s;
}
export function createMockApi(storage?: StorageAdapter, now: () => number = Date.now, latency = 180): AdminApi {
    let state = seed(), fail = false;
    try {
        const raw = storage?.getItem(STORAGE_KEY);
        if (raw)
            state = validateState(JSON.parse(raw));
    }
    catch {
        state = seed();
    }
    const delay = () => new Promise(resolve => setTimeout(resolve, latency));
    const check = () => { if (fail) {
        fail = false;
        throw Error('Simulated API failure. No changes were saved. Please retry.');
    } };
    const scoped = (s: DemoState, rid: string) => { if (!s.restaurants.some(r => r.id === rid))
        throw Error('Restaurant not found'); };
    const branch = (s: DemoState, rid: string, bid: string) => { scoped(s, rid); const b = s.branches.find(v => v.id === bid && v.restaurantId === rid); if (!b)
        throw Error('Branch does not belong to selected restaurant'); return b; };
    function assert(value: unknown, message: string): asserts value { if (!value)
        throw Error(message); }
    return { failNext() { fail = true; }, async read(role, rid) {
            await delay();
            check();
            if (rid) {
                assert(can(role, 'customers'), 'Access denied');
                scoped(state, rid);
            }
            else
                assert(can(role, 'overview'), 'Access denied');
            const s = structuredClone(state);
            // Demo projection limits data by role; production must do this on the server.
            if (!can(role, 'customers')) {
                s.restaurants = [];
                s.branches = [];
                s.owners = [];
                s.subscriptions = [];
                s.devices = [];
                s.invitations = [];
                s.tickets = [];
                s.access = [];
                s.audit = [];
            }
            if (!can(role, 'owners')) {
                s.owners = [];
                s.invitations = s.invitations.filter(i => i.kind === 'company');
            }
            if (!can(role, 'team')) {
                s.users = [];
                s.invitations = s.invitations.filter(i => i.kind === 'owner');
            }
            if (!can(role, 'billing'))
                s.subscriptions = [];
            if (!can(role, 'devices')) {
                s.devices = [];
                s.activations = [];
            }
            if (!can(role, 'support')) {
                s.tickets = [];
                s.access = [];
            }
            if (!can(role, 'audit'))
                s.audit = [];
            if (!can(role, 'settings'))
                s.profile = { name: 'DineDesk', email: 'operations@dinedesk.example' };
            if (!can(role, 'onboard'))
                s.draft = null;
            if (rid) {
                for (const key of ['restaurants', 'branches', 'owners', 'subscriptions', 'devices', 'activations', 'tickets', 'access', 'audit'] as const)
                    (s[key] as unknown[]) = (s[key] as unknown as {
                        restaurantId?: string;
                        id: string;
                    }[]).filter(v => key === 'restaurants' ? v.id === rid : v.restaurantId === rid);
                s.invitations = s.invitations.filter(i => i.restaurantId === rid);
            }
            const summary = { customers: state.restaurants.length, active: state.restaurants.filter(r => r.status === 'active').length, trial: state.restaurants.filter(r => r.status === 'trial').length, suspended: state.restaurants.filter(r => r.status === 'suspended').length, branches: state.branches.length, devices: state.devices.filter(d => d.status === 'active').length, subscriptionMrr: state.subscriptions.filter(v => v.status === 'active').reduce((sum, v) => sum + (state.plans.find(p => p.id === v.planId)?.monthlyPrice || 0), 0) };
            if (!can(role, 'billing') && role !== 'Read-only Analyst')
                summary.subscriptionMrr = 0;
            return { ...s, summary };
        }, async execute(role, c) {
            await delay();
            check();
            assert(can(role, c.type === 'invite' && !c.restaurantId ? 'team' : c.type === 'invitation' && state.invitations.find(i => i.id === c.id)?.kind === 'company' ? 'team' : commandPermission[c.type]), 'Access denied for demo persona');
            const s = structuredClone(state);
            let result = '', before: string | undefined;
            let rid = 'restaurantId' in c ? c.restaurantId : undefined;
            let bid = 'branchId' in c ? c.branchId : undefined;
            if (rid)
                scoped(s, rid);
            switch (c.type) {
                case 'onboard': {
                    const input = onboardingSchema.parse(c.input);
                    if (s.idempotency[c.requestId])
                        return s.idempotency[c.requestId];
                    assert(!s.restaurants.some(r => r.code === input.code), 'Customer code already exists');
                    const plan = s.plans.find(p => p.id === input.planId);
                    assert(plan, 'Plan not found');
                    rid = id();
                    bid = id();
                    s.restaurants.push({ id: rid, name: input.name, code: input.code, contact: input.contact, email: input.email, phone: input.phone, status: input.trial ? 'trial' : 'active', createdAt: iso(now()) });
                    s.branches.push({ id: bid, restaurantId: rid, name: input.branchName, code: input.branchCode, address: input.address, timezone: input.timezone, status: 'setup' });
                    s.owners.push({ id: id(), restaurantId: rid, name: input.contact, email: input.email, status: 'active' });
                    s.invitations.push({ id: id(), restaurantId: rid, email: input.email, kind: 'owner', status: 'draft', expiresAt: iso(now() + 7 * 86400000) });
                    s.subscriptions.push({ id: id(), restaurantId: rid, planId: plan.id, status: input.trial ? 'trial' : 'active', interval: 'monthly', trialEnd: iso(now() + 14 * 86400000).slice(0, 10), renewalDate: iso(now() + 30 * 86400000).slice(0, 10), branchLimit: plan.branchLimit, deviceLimit: plan.deviceLimit, history: ['Simulated onboarding assignment'] });
                    s.idempotency[c.requestId] = rid;
                    s.draft = null;
                    result = rid;
                    break;
                }
                case 'draft':
                    s.draft = c.input === null ? null : onboardingSchema.partial().parse(c.input);
                    break;
                case 'customer': {
                    const input = businessSchema.extend(contactSchema.shape).parse(c.input), r = s.restaurants.find(r => r.id === c.restaurantId)!;
                    assert(!s.restaurants.some(v => v.id !== r.id && v.code === input.code), 'Customer code already exists');
                    before = JSON.stringify(r);
                    Object.assign(r, input);
                    break;
                }
                case 'branch': {
                    const input = branchSchema.parse(c.input);
                    assert(!s.branches.some(b => b.restaurantId === c.restaurantId && b.code === input.code && b.id !== c.id), 'Branch code must be unique within this restaurant');
                    if (c.id) {
                        const b = branch(s, c.restaurantId, c.id);
                        before = JSON.stringify(b);
                        Object.assign(b, input);
                        bid = b.id;
                    }
                    else {
                        const sub = s.subscriptions.find(v => v.restaurantId === c.restaurantId)!;
                        assert(s.branches.filter(b => b.restaurantId === c.restaurantId).length < sub.branchLimit, 'Branch entitlement reached. Change the subscription limit first.');
                        bid = id();
                        s.branches.push({ id: bid, restaurantId: c.restaurantId, ...input });
                    }
                    break;
                }
                case 'invite': {
                    z.email().parse(c.email);
                    if (!c.restaurantId)
                        z.enum(roles).parse(c.role);
                    assert(!s.invitations.some(i => i.restaurantId === c.restaurantId && i.email === c.email && i.status === 'draft' && Date.parse(i.expiresAt) > now()), 'A current draft already exists; resend or cancel it');
                    s.invitations.push({ id: id(), restaurantId: c.restaurantId, email: c.email, kind: c.restaurantId ? 'owner' : 'company', role: c.role, status: 'draft', expiresAt: iso(now() + 7 * 86400000) });
                    break;
                }
                case 'invitation': {
                    const i = s.invitations.find(i => i.id === c.id);
                    assert(i, 'Invitation not found');
                    rid = i.restaurantId;
                    before = JSON.stringify(i);
                    if (c.action === 'cancel')
                        i.status = 'cancelled';
                    else if (c.action === 'expire')
                        i.expiresAt = iso(now() - 1000);
                    else {
                        i.status = 'draft';
                        i.expiresAt = iso(now() + 7 * 86400000);
                    }
                    break;
                }
                case 'owner': {
                    const o = s.owners.find(o => o.id === c.id && o.restaurantId === c.restaurantId);
                    assert(o, 'Owner not found in this restaurant');
                    assert(o.status !== 'active' || s.owners.filter(v => v.restaurantId === c.restaurantId && v.status === 'active').length > 1, 'Cannot suspend the last active owner');
                    before = JSON.stringify(o);
                    o.status = 'suspended';
                    break;
                }
                case 'transfer': {
                    const o = s.owners.find(o => o.id === c.ownerId && o.restaurantId === c.restaurantId && o.status === 'active');
                    assert(o, 'Active owner not found');
                    text.parse(c.reason);
                    text.parse(c.name);
                    z.email().parse(c.email);
                    assert(!s.owners.some(v => v.restaurantId === c.restaurantId && v.email === c.email), 'Use a new owner identity');
                    before = JSON.stringify(o);
                    s.owners.push({ id: id(), restaurantId: c.restaurantId, name: c.name, email: c.email, status: 'active' });
                    o.status = 'suspended';
                    s.invitations.push({ id: id(), restaurantId: c.restaurantId, email: c.email, kind: 'owner', status: 'draft', expiresAt: iso(now() + 7 * 86400000) });
                    break;
                }
                case 'subscription': {
                    const p = s.plans.find(p => p.id === c.planId);
                    assert(p, 'Plan not found');
                    z.object({ interval: z.enum(['monthly', 'annual']), branchLimit: z.number().int().min(1).max(1000), deviceLimit: z.number().int().min(1).max(10000), trialEnd: z.iso.date(), renewalDate: z.iso.date() }).parse(c);
                    assert(c.branchLimit >= s.branches.filter(b => b.restaurantId === c.restaurantId).length, 'Branch limit is below current usage');
                    assert(c.deviceLimit >= s.devices.filter(d => d.restaurantId === c.restaurantId && d.status === 'active').length, 'Device limit is below current usage');
                    const sub = s.subscriptions.find(v => v.restaurantId === c.restaurantId)!;
                    before = JSON.stringify(sub);
                    Object.assign(sub, { planId: c.planId, interval: c.interval, branchLimit: c.branchLimit, deviceLimit: c.deviceLimit, trialEnd: c.trialEnd, renewalDate: c.renewalDate });
                    sub.history.push(`${iso(now())}: simulated plan assignment to ${p.name} (${c.interval})`);
                    break;
                }
                case 'activation': {
                    branch(s, c.restaurantId, c.branchId);
                    z.enum(deviceTypes).parse(c.deviceType);
                    if (c.replacementDeviceId) {
                        assert(s.devices.some(d => d.id === c.replacementDeviceId && d.restaurantId === c.restaurantId && d.branchId === c.branchId && d.type === c.deviceType && d.status === 'active'), 'Replacement must reference an active same-branch device of the same type');
                    }
                    else if (c.deviceType === 'POS hub')
                        assert(!s.devices.some(d => d.branchId === c.branchId && d.type === 'POS hub' && d.status === 'active'), 'This branch already has an active primary hub. Use replacement.');
                    const activation = { id: id(), restaurantId: c.restaurantId, branchId: c.branchId, type: c.deviceType, code: 'DEMO-' + id().slice(0, 8).toUpperCase(), expiresAt: iso(now() + 10 * 60000), status: 'pending' as const, replacementDeviceId: c.replacementDeviceId };
                    s.activations.push(activation);
                    result = activation.code;
                    break;
                }
                case 'redeem':
                case 'revokeActivation':
                case 'expireActivation': {
                    const a = s.activations.find(a => a.id === c.id && a.restaurantId === c.restaurantId);
                    assert(a, 'Activation not found in this restaurant');
                    bid = a.branchId;
                    assert(a.status === 'pending', 'Activation is no longer pending');
                    before = JSON.stringify(a);
                    if (c.type === 'revokeActivation') {
                        a.status = 'revoked';
                        break;
                    }
                    if (c.type === 'expireActivation') {
                        a.expiresAt = iso(now() - 1000);
                        break;
                    }
                    assert(Date.parse(a.expiresAt) > now(), 'Activation has expired');
                    branch(s, c.restaurantId, a.branchId);
                    if (a.replacementDeviceId) {
                        const old = s.devices.find(d => d.id === a.replacementDeviceId && d.restaurantId === c.restaurantId && d.branchId === a.branchId && d.status === 'active');
                        assert(old, 'Replacement source no longer active');
                        old.status = 'revoked';
                    }
                    if (a.type === 'POS hub')
                        assert(!s.devices.some(d => d.branchId === a.branchId && d.type === 'POS hub' && d.status === 'active'), 'A primary hub is already active');
                    const sub = s.subscriptions.find(v => v.restaurantId === c.restaurantId)!;
                    assert(s.devices.filter(d => d.restaurantId === c.restaurantId && d.status === 'active').length < sub.deviceLimit, 'Device entitlement reached');
                    s.devices.push({ id: id(), restaurantId: c.restaurantId, branchId: a.branchId, name: `Demo ${a.type}`, type: a.type, status: 'active', version: '0.1.0 (simulated)', lastSeen: iso(now()) });
                    a.status = 'redeemed';
                    break;
                }
                case 'device': {
                    const d = s.devices.find(d => d.id === c.id && d.restaurantId === c.restaurantId);
                    assert(d, 'Device not found in this restaurant');
                    bid = d.branchId;
                    before = JSON.stringify(d);
                    d.status = 'revoked';
                    break;
                }
                case 'user': {
                    z.enum(roles).parse(c.role);
                    z.enum(['active', 'suspended']).parse(c.status);
                    const u = s.users.find(u => u.id === c.id);
                    assert(u, 'Company employee not found');
                    assert(!(u.role === 'Super Admin' && u.status === 'active' && (c.role !== 'Super Admin' || c.status !== 'active')) || s.users.filter(v => v.role === 'Super Admin' && v.status === 'active').length > 1, 'Cannot remove the last active Super Admin');
                    before = JSON.stringify(u);
                    Object.assign(u, { role: c.role, status: c.status });
                    break;
                }
                case 'ticket':
                    branch(s, c.restaurantId, c.branchId);
                    text.parse(c.subject);
                    z.enum(['low', 'medium', 'high']).parse(c.priority);
                    s.tickets.push({ id: id(), restaurantId: c.restaurantId, branchId: c.branchId, subject: c.subject, priority: c.priority, status: 'open', notes: [] });
                    break;
                case 'note': {
                    const t = s.tickets.find(t => t.id === c.id && t.restaurantId === c.restaurantId);
                    assert(t, 'Ticket not found in selected restaurant');
                    text.parse(c.note);
                    z.enum(['open', 'pending', 'resolved']).parse(c.status);
                    before = JSON.stringify(t);
                    t.notes.push(`${iso(now())} · ${role}: ${c.note}`);
                    t.status = c.status;
                    bid = t.branchId;
                    break;
                }
                case 'access':
                    branch(s, c.restaurantId, c.branchId);
                    text.min(10).parse(c.reason);
                    z.enum(['hub-diagnostics', 'device-metadata']).parse(c.scope);
                    z.number().int().min(1).max(24).parse(c.hours);
                    s.access.push({ id: id(), restaurantId: c.restaurantId, branchId: c.branchId, reason: c.reason, scope: c.scope, expiresAt: iso(now() + c.hours * 3600000), approval: 'pending' });
                    break;
                case 'profile':
                    text.parse(c.name);
                    z.email().parse(c.email);
                    before = JSON.stringify(s.profile);
                    s.profile = { name: c.name, email: c.email };
                    break;
                case 'reset': {
                    const fresh = seed();
                    storage?.setItem(STORAGE_KEY, JSON.stringify(fresh));
                    state = fresh;
                    return '';
                }
            }
            if (c.type !== 'draft')
                s.audit.unshift({ id: id(), actor: `Demo · ${role}`, action: c.type, restaurantId: rid, branchId: bid, timestamp: iso(now()), result: 'success', before, after: JSON.stringify(c) });
            validateState(s);
            storage?.setItem(STORAGE_KEY, JSON.stringify(s));
            state = s;
            return result;
        } };
}
function browserStorage(): StorageAdapter | undefined { try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
}
catch {
    return undefined;
} }
export const api: AdminApi = createMockApi(browserStorage());
