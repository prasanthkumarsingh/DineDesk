import { z } from 'zod';
export const roles = ['Super Admin', 'Operations Admin', 'Sales', 'Billing', 'Support', 'Read-only Analyst'] as const;
export type CompanyRole = typeof roles[number];
export const permissions = ['overview', 'customers', 'onboard', 'editCustomer', 'branches', 'owners', 'billing', 'devices', 'team', 'support', 'audit', 'settings'] as const;
export type Permission = typeof permissions[number];
export const permissionMap: Record<CompanyRole, readonly Permission[]> = {
    'Super Admin': permissions,
    'Operations Admin': ['overview', 'customers', 'onboard', 'editCustomer', 'branches', 'owners', 'devices', 'support', 'audit'],
    Sales: ['overview', 'customers', 'onboard', 'editCustomer', 'owners'],
    Billing: ['overview', 'customers', 'billing', 'audit'],
    Support: ['overview', 'customers', 'support'],
    'Read-only Analyst': ['overview']
};
export const can = (role: CompanyRole, p: Permission) => permissionMap[role].includes(p);
export const routePermissions: Record<string, Permission> = {
    '/': 'overview', '/customers': 'customers', '/onboarding': 'onboard',
    '/plans': 'billing', '/devices': 'devices', '/team': 'team',
    '/support': 'support', '/audit': 'audit', '/settings': 'settings'
};
export function canAccessRoute(role: CompanyRole, path: string): boolean {
    const direct = routePermissions[path];
    if (direct) return can(role, direct);
    const match = path.match(/^\/customers\/[^/]+(?:\/(overview|branches|owners|subscription|devices|support|audit))?\/?$/);
    if (!match || !can(role, 'customers')) return false;
    const permission: Record<string, Permission> = {overview:'customers', branches:'branches', owners:'owners', subscription:'billing', devices:'devices', support:'support', audit:'audit'};
    return can(role, permission[match[1] || 'overview']);
}
export interface RestaurantAccount {
    id: string;
    name: string;
    code: string;
    email: string;
    contact: string;
    phone: string;
    status: 'trial' | 'active' | 'suspended';
    createdAt: string;
}
export interface Branch {
    id: string;
    restaurantId: string;
    name: string;
    code: string;
    address: string;
    timezone: string;
    status: 'setup' | 'active' | 'suspended';
}
export interface CompanyUser {
    id: string;
    name: string;
    email: string;
    role: CompanyRole;
    status: 'active' | 'suspended';
}
export interface RestaurantOwnerMembership {
    id: string;
    restaurantId: string;
    name: string;
    email: string;
    status: 'active' | 'suspended';
}
export interface Invitation {
    id: string;
    restaurantId?: string;
    email: string;
    kind: 'owner' | 'company';
    role?: CompanyRole;
    status: 'draft' | 'cancelled';
    expiresAt: string;
}
export interface Plan {
    id: string;
    name: string;
    monthlyPrice: number;
    branchLimit: number;
    deviceLimit: number;
    features: string[];
}
export interface Subscription {
    id: string;
    restaurantId: string;
    planId: string;
    status: 'trial' | 'active' | 'grace' | 'suspended';
    interval: 'monthly' | 'annual';
    trialEnd: string;
    renewalDate: string;
    branchLimit: number;
    deviceLimit: number;
    history: string[];
}
export const deviceTypes = ['POS hub', 'POS terminal', 'Waiter', 'KDS'] as const;
export type DeviceType = typeof deviceTypes[number];
export interface Device {
    id: string;
    restaurantId: string;
    branchId: string;
    name: string;
    type: DeviceType;
    status: 'active' | 'revoked';
    version: string;
    lastSeen: string;
}
export interface ActivationRequest {
    id: string;
    restaurantId: string;
    branchId: string;
    type: DeviceType;
    code: string;
    expiresAt: string;
    status: 'pending' | 'redeemed' | 'revoked';
    replacementDeviceId?: string;
}
export interface SupportTicket {
    id: string;
    restaurantId: string;
    branchId: string;
    subject: string;
    priority: 'low' | 'medium' | 'high';
    status: 'open' | 'pending' | 'resolved';
    notes: string[];
}
export interface SupportAccessRequest {
    id: string;
    restaurantId: string;
    branchId: string;
    reason: string;
    scope: 'hub-diagnostics' | 'device-metadata';
    expiresAt: string;
    approval: 'pending' | 'approved' | 'rejected';
}
export interface AuditEvent {
    id: string;
    actor: string;
    action: string;
    restaurantId?: string;
    branchId?: string;
    timestamp: string;
    result: 'success' | 'rejected';
    before?: string;
    after?: string;
}
export const businessSchema = z.object({ name: z.string().trim().min(2).max(100), code: z.string().trim().regex(/^[A-Z0-9-]{2,20}$/, 'Use 2–20 uppercase letters, digits or hyphens') });
export const contactSchema = z.object({ contact: z.string().trim().min(2).max(100), email: z.email(), phone: z.string().trim().regex(/^[+\d ()-]{7,25}$/, 'Enter a valid contact number') });
export const branchSchema = z.object({ name: z.string().trim().min(2).max(100), code: z.string().trim().regex(/^[A-Z0-9-]{2,20}$/, 'Use uppercase letters, digits or hyphens'), address: z.string().trim().min(5).max(250), timezone: z.string().refine(value => { try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
    }
    catch {
        return false;
    } }, 'Enter a valid IANA timezone'), status: z.enum(['setup', 'active', 'suspended']) });
export const onboardingSchema = businessSchema.extend(contactSchema.shape).extend({ branchName: z.string().trim().min(2), branchCode: branchSchema.shape.code, address: branchSchema.shape.address, timezone: branchSchema.shape.timezone, planId: z.string().min(1), trial: z.boolean() });
export type OnboardingInput = z.infer<typeof onboardingSchema>;
export interface DemoState {
    version: 1;
    restaurants: RestaurantAccount[];
    branches: Branch[];
    users: CompanyUser[];
    owners: RestaurantOwnerMembership[];
    invitations: Invitation[];
    plans: Plan[];
    subscriptions: Subscription[];
    devices: Device[];
    activations: ActivationRequest[];
    tickets: SupportTicket[];
    access: SupportAccessRequest[];
    audit: AuditEvent[];
    profile: {
        name: string;
        email: string;
    };
    draft: Partial<OnboardingInput> | null;
    idempotency: Record<string, string>;
}
