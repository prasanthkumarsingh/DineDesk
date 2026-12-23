import {OwnerPwa} from './OwnerPwa';
import {Security,Unlock,lockedDevice,useOwnerLock} from './OwnerSecurity';
import {CircleUserRound,Compass} from 'lucide-react';
import {LiveOrders} from './LiveOrders';
import {Clock,Ellipsis} from 'lucide-react';
import {subscriptionReminder,type SubscriptionStatus} from './subscription';
import {ActivationManagement} from './ActivationManagement';
import { cloudMessage,networkFailure } from './cloud-network';
import {FloorTables} from './FloorTables';
import {StaffPermissions, type OwnerSection} from './StaffPermissions';
import {OwnerSales} from './OwnerSales';
import {OwnerDashboard} from './OwnerDashboard';
import {LayoutDashboard, BookOpen} from 'lucide-react';
import { createClient, type Session } from '@supabase/supabase-js';
import { useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UtensilsCrossed, UsersRound, SlidersHorizontal, ClipboardList, Monitor, ChartNoAxesColumnIncreasing } from 'lucide-react';
import { Dialog, Section } from './ui';
import { CompanyActivity, DirectoryPanel, OperationalReports, OperationsOverview, OperationsShell, RequestState, Status, SubscriptionPanel, pageTitle, stamp } from './Operations';
import {HistoricalSales} from './HistoricalSales';
import {BranchWorkbook} from './BranchWorkbook';
import type { CompanyRestaurant, Directory, DirectoryRow } from './operations-model';
import { validateRecoverySession } from './recovery';
import './cloud.css';

const url=import.meta.env.VITE_SUPABASE_URL,key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const ownerOrigin = import.meta.env.VITE_OWNER_ORIGIN || window.location.origin;
const recoveryTitle = import.meta.env.MODE === 'owner' ? 'Owner Portal' : 'Company Admin';
const recoveryPath = '/reset-password';
const ownerConfirmationPath = '/owner';
const pendingInvitationKey = 'dinedesk-owner-confirmation-invitation';
const ownerEntry = import.meta.env.MODE !== 'admin' && window.location.pathname === ownerConfirmationPath ? new URL(window.location.href) : null;
const ownerCallback = ownerEntry && (ownerEntry.searchParams.has('code') || ownerEntry.searchParams.has('error')
    || new URLSearchParams(ownerEntry.hash.slice(1)).has('error')) ? ownerEntry : null;
export const isRecoveryPage = window.location.pathname === recoveryPath;
const supabase = url && key ? createClient(url, key, {
    auth: { persistSession:!lockedDevice,autoRefreshToken:true,flowType: 'pkce', detectSessionInUrl: !isRecoveryPage && !ownerCallback },
}) : null;

if (ownerEntry) {
    const invitation = ownerCallback ? localStorage.getItem(pendingInvitationKey) : ownerEntry.searchParams.get('invite');
    const search = invitation ? '?' + new URLSearchParams({ invite: invitation }) : '';
    window.history.replaceState(window.history.state, '', '/#/owner' + search);
}
const ownerConfirmation = ownerCallback && supabase ? confirmOwnerEmail(ownerCallback) : null;

async function confirmOwnerEmail(callback: URL) {
    const code = callback.searchParams.get('code');
    if (!code || callback.searchParams.has('error') || new URLSearchParams(callback.hash.slice(1)).has('error')) return false;
    const { error } = await supabase!.auth.exchangeCodeForSession(code);
    return !error;
}

// The authorization code is single-use, including across Strict Mode remounts.
const recoveryCallback = isRecoveryPage ? new URL(window.location.href) : null;
if (recoveryCallback) {
    window.history.replaceState(window.history.state, '', recoveryPath);
}
const recoverySession = recoveryCallback && supabase ? validateRecoverySession(supabase.auth, recoveryCallback) : null;

function Form({ label, children, submit }: {
    label: string;
    children?: ReactNode;
    submit: (data: FormData) => Promise<void>;
}) {
    const mutation = useMutation({ mutationFn: submit });
    function onSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        mutation.mutate(new FormData(event.currentTarget));
    }
    return <form className="cloud-form" onSubmit={onSubmit}>
        <fieldset disabled={mutation.isPending}>
            {children}
            <button className="primary" type="submit">{mutation.isPending ? 'Working…' : label}</button>
        </fieldset>
        {mutation.isError && <p className="error-box" role="alert">{cloudMessage(mutation.error)}</p>}
    </form>;
}

function useCloudSession(owner = false) {
    const [session, setSession] = useState<Session | null>();
    const client = useQueryClient();
    useEffect(() => {
        if (!supabase) return;
        const { data } = supabase.auth.onAuthStateChange((event, next) => {
            if (event === 'SIGNED_OUT') {
                client.removeQueries({ queryKey: ['cloud'] });
                client.removeQueries({ queryKey: ['owner-sales'] });
                client.removeQueries({ queryKey: ['owner-dashboard'] });
                client.removeQueries({ queryKey: ['live-orders'] });
            }
            setSession(next);
        });
        return () => data.subscription.unsubscribe();
    }, [client]);
    const signOut = useMutation({ mutationFn: async () => {
        const { error } = await supabase!.auth.signOut(owner ? { scope: 'local' } : undefined);
        if (error) throw new Error('Sign-out failed. ' + cloudMessage(error));
    } });
    return { session, signOut };
}

export function CloudDashboard() {
    const { session, signOut } = useCloudSession();
    if (session && supabase) return <CompanyWorkspace key={session.user.id} userId={session.user.id}
        email={session.user.email ?? 'Company account'} signOut={() => signOut.mutate()} signOutError={signOut.error?.message}/>;
    return <>
        <header className="cloud-header">
            <div className="brand" style={{flexWrap:"wrap"}}><img src="./wordmark.svg" width="142" height="29" alt="DineDesk"/></div>
            {session && <button onClick={() => signOut.mutate()} disabled={signOut.isPending}>Sign out</button>}
        </header>
        <main className="cloud-main">
            <div className="page-heading"><div><h1>{session ? 'Restaurants' : 'Company Admin'}</h1>{session && <p>{session.user.email}</p>}</div></div>
            {signOut.error && <p role="alert" className="error-box">{signOut.error.message}</p>}
            {!supabase ? <Section title="Supabase setup required"><div className="padded">
                Set the project URL and publishable key in <code>apps/company-admin/.env.local</code> and restart Vite.
            </div></Section> : session === undefined ? <p role="status">Loading session…</p>
                : <SignIn owner={false}/>}
        </main>
    </>;
}

function SignIn({ owner, onSubmit }: { owner: boolean; onSubmit?: () => void }) {
    const [registration, setRegistration] = useState(false);
    const [forgot, setForgot] = useState(false);
    const [notice, setNotice] = useState('');
    const [params] = useSearchParams();
    async function submit(data: FormData) {
        onSubmit?.();
        setNotice('');
        const email = String(data.get('email'));
        const password = String(data.get('password'));
        if (!registration) {
            const { error } = await supabase!.auth.signInWithPassword({ email, password });
            if (error) throw error;
            return;
        }
        const confirmation = new URL(ownerConfirmationPath, window.location.origin);
        const invite = params.get('invite');
        if (invite) localStorage.setItem(pendingInvitationKey, invite);
        const { error } = await supabase!.auth.signUp({
            email, password, options: { emailRedirectTo: confirmation.href },
        });
        if (error) throw error;
        setNotice('Open the confirmation email in this browser profile to return to your invitation.');
    }
    if (forgot) return <ResetRequest back={<button onClick={() => setForgot(false)}>Back to sign in</button>}/>;

    return <Section title={registration ? 'Create owner account' : 'Sign in'}>
        <div className="padded">
            {owner && params.has('invite') && <p>Use the email address your invitation was sent to.</p>}
            <Form key={String(registration)} label={registration ? 'Create account' : 'Sign in'} submit={submit}>
                <label>Email <input name="email" type="email" autoComplete="email" required/></label>
                <label>Password <input name="password" type="password" required minLength={registration ? 8 : undefined}
                    autoComplete={registration ? 'new-password' : 'current-password'}/></label>
            </Form>
            <button type="button" onClick={() => setForgot(true)}>Forgot password</button>
            {notice && <p role="status">{notice}</p>}
            {owner && params.has('invite') && <button type="button" onClick={() => setRegistration(!registration)}>
                {registration ? 'Use an existing account' : 'Create an owner account'}
            </button>}
        </div>
    </Section>;
}

function ResetRequest({ back }: { back: ReactNode }) {
    const [sent, setSent] = useState(false);
    async function submit(data: FormData) {
        setSent(false);
        const { error } = await supabase!.auth.resetPasswordForEmail(String(data.get('email')).trim(), {
            redirectTo: new URL(recoveryPath, window.location.origin).href,
        });
        if (error && error.code !== 'user_not_found') throw error;
        setSent(true);
    }
    return <Section title="Request a password reset">
        <div className="padded">
            <Form label="Send reset link" submit={submit}>
                <label>Email <input name="email" type="email" autoComplete="email" required/></label>
            </Form>
            {sent && <p role="status">If an account exists for that email, you’ll receive a reset link. Open it in this browser profile.</p>}
            {back}
        </div>
    </Section>;
}

export function RecoveryPage() {
    const [userId, setUserId] = useState<string | null>();
    const [request, setRequest] = useState(false);
    const [saved, setSaved] = useState(false);
    useEffect(() => {
        let active = true;
        void recoverySession?.then(id => { if (active) setUserId(id); });
        return () => { active = false; };
    }, []);

    async function submit(data: FormData) {
        const password = String(data.get('password'));
        if (password !== data.get('confirmation')) throw new Error('Passwords must match.');
        const { auth } = supabase!;
        const verified = await auth.getUser();
        if (verified.data.user?.id !== userId) {
            setUserId(null);
            return;
        }
        const { error } = await auth.updateUser({ password });
        if (error) {
            if (error.status === 401 || error.code === 'session_not_found' || error.code === 'session_expired') {
                setUserId(null);
                return;
            }
            throw error;
        }
        setSaved(true);
    }

    const back = <a href="/">Back to {recoveryTitle}</a>;
    return <main className="cloud-main">
        <div className="page-heading"><h1>Reset password</h1></div>
        {!supabase ? <p role="alert">Supabase setup is required. {back}</p>
            : request ? <ResetRequest back={back}/>
            : <Section title={recoveryTitle}>
                <div className="padded">
                    {saved ? <><p role="status">Your password has been updated.</p><a href="/">Continue to {recoveryTitle}</a></>
                        : userId === undefined ? <p role="status">Checking recovery link…</p>
                        : !userId ? <>
                            <p role="alert">This recovery link is expired, invalid, or was opened in a different browser profile.</p>
                            <button className="primary" onClick={() => setRequest(true)}>Request a new link</button>{' '}{back}
                        </> : <Form label="Update password" submit={submit}>
                            <label>New password <input name="password" type="password" autoComplete="new-password" required minLength={8}/></label>
                            <label>Confirm new password <input name="confirmation" type="password" autoComplete="new-password" required minLength={8}/></label>
                        </Form>}
                </div>
            </Section>}
    </main>;
}

function SubscriptionNotice({restaurantId,userId}:{restaurantId:string;userId:string}) {
    const {data,isError,error}=useQuery({
        queryKey:['cloud',userId,'subscription',restaurantId], refetchInterval:60000, retry:1,
        queryFn:async()=>{
            const {data,error}=await supabase!.rpc('owner_subscription_status',{target_restaurant:restaurantId});
            if(error)throw error;
            return data as SubscriptionStatus;
        }
    });
    const [dismissed,setDismissed]=useState('');
    const missingLookup = error && 'code' in error && ['PGRST202','42883'].includes(String(error.code));
    const message = missingLookup
        ? 'Subscription status is unavailable. Ask your administrator to update the subscription service.'
        : isError ? 'Unable to check your subscription. Retrying automatically.' : subscriptionReminder(data);
    useEffect(()=>setDismissed(''),[message]);
    const expiry=data?.endsOn && new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(data.endsOn));
    return <>
        {expiry && <span className="owner-expiry">
            {data?.status==='stopped'?'Stopped · Subscription expiry':data?.status==='expired'?'Subscription expired':'Subscription expires'} <strong>{expiry}</strong>
        </span>}
        {message && dismissed!==message && <aside role="status" className="subscription-toast">{message}
            <button aria-label="Dismiss subscription reminder" onClick={()=>setDismissed(message)}>×</button>
        </aside>}
    </>;
}

export function OwnerPortal() {
    const salesView=useLocation().pathname.endsWith('/reports/sales');
    const { session, signOut } = useCloudSession(true);
    useOwnerLock(!!session);
    const [params] = useSearchParams();
    const invite = params.get('invite');
    const navigate = useNavigate();
    const client = useQueryClient();
    const userId = session?.user.id;
    const [confirmation, setConfirmation] = useState<'checking' | 'failed' | null>(ownerConfirmation ? 'checking' : null);

    useLayoutEffect(() => {
        document.title = 'DineDesk Owner';
        return () => { document.title = 'DineDesk · Company Admin'; };
    }, []);
    useEffect(() => {
        let active = true;
        void ownerConfirmation?.then(success => {
            if (active) setConfirmation(success ? null : 'failed');
        }, () => { if (active) setConfirmation('failed'); });
        return () => { active = false; };
    }, []);

    const restaurantKey = ['cloud', userId, 'owner-restaurants'];
    const restaurants = useQuery({ queryKey: restaurantKey, refetchOnWindowFocus:"always",refetchInterval:60000,enabled: Boolean(userId && !invite), queryFn: async () => {
        const {data,error}=await supabase!.rpc('owner_restaurant_workspace');
        if(error)throw error;
        return data as CompanyRestaurant[];
    } });
    const invitation = useQuery({
        queryKey: ['cloud', userId, 'invitation', invite], enabled: Boolean(userId && invite), retry: false,
        queryFn: async () => {
            const { data, error } = await supabase!.rpc('owner_invitation_status', { invite_token: invite });
            if (error) throw error;
            return data;
        },
    });
    const selectedRestaurant = restaurants.isError && !networkFailure(restaurants.error)?undefined:restaurants.data?.find(restaurant => restaurant.id === params.get('restaurant'))
        ?? (restaurants.data?.length===1?restaurants.data[0]:undefined);

    const menu = [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'live', label: 'Live Orders', icon: Clock },
        { id: 'operations', label: 'Operations',icon:Compass },
        { id: 'menu', label: 'Menu', icon: BookOpen },
        { id: 'staff', label: 'Staff & Permissions', icon: UsersRound },
        { id: 'floor', label: 'Floor & Tables', icon: UtensilsCrossed },
        { id: 'settings', label: 'Branch settings', icon: SlidersHorizontal },
        { id: 'activity', label: 'Activity & audit', icon: ClipboardList },
        { id: 'pos', label: 'POS access', icon: Monitor },
        { id: 'sales', label: 'Sales reports', icon: ChartNoAxesColumnIncreasing },
    ] as const;
    const section = menu.find(item => item.id !== 'sales' && item.id === params.get('section'))?.id ?? 'dashboard';
    const current = salesView ? 'sales' : section;
    const [more,setMore]=useState(false);
    useLayoutEffect(()=>{setMore(false);window.scrollTo(0,0)},[current,selectedRestaurant?.id]);
    const page = menu.find(item=>item.id===current)!;
    const workspace = Boolean(session && !invite && selectedRestaurant && confirmation !== 'checking');
    const ownerPath = (restaurant: string, view: string) => (view === 'sales' ? '/owner/reports/sales' : '/owner')
        + '?' + new URLSearchParams({ restaurant, ...(view !== 'dashboard' && view !== 'sales' ? { section: view } : {}) });

    async function accept() {
        const { data: restaurantId, error } = await supabase!.rpc('accept_owner_invitation', { invite_token: invite });
        if (error) {
            await invitation.refetch();
            throw error;
        }
        if (localStorage.getItem(pendingInvitationKey) === invite) localStorage.removeItem(pendingInvitationKey);
        await client.invalidateQueries({ queryKey: restaurantKey });
        navigate('/owner?' + new URLSearchParams({ restaurant: restaurantId }), { replace: true });
    }

    return <>
        <header className={workspace?'cloud-header owner-top':'cloud-header'}>
            <div className="brand" style={{flexWrap:"wrap"}}><img src="./wordmark.svg" width="142" height="29" alt="DineDesk"/>
                {workspace&&selectedRestaurant?<select aria-label="Restaurant" value={selectedRestaurant.id} onChange={e=>navigate(ownerPath(e.target.value,current))}>
                    {restaurants.data?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                </select>:'Owner Portal'}
            </div>
            {workspace&&selectedRestaurant&&<OwnerPwa key={selectedRestaurant.id} scope={selectedRestaurant.id}/>}
            {userId && !invite && selectedRestaurant && <SubscriptionNotice userId={userId} key={userId+selectedRestaurant.id} restaurantId={selectedRestaurant.id}/>}
            {session && (!invite || invitation.data === 'ready') && <details className="cloud-account">
                <summary aria-label="Account"><CircleUserRound size={21}/></summary>
                <div><span>{session.user.email}</span>
                    {workspace&&<Security db={supabase!} user={session.user.id}/>}
                    <button onClick={() => signOut.mutate()} disabled={signOut.isPending}>Sign out</button></div>
            </details>}
        </header>
        <main className={workspace ? "cloud-main owner-main" : "cloud-main"}>
            {!workspace && <div className="page-heading"><h1>{invite ? 'Restaurant invitation' : selectedRestaurant && session ? salesView?'Sales reports':'Restaurant dashboard' : 'Owner Portal'}</h1></div>}
            {confirmation === 'failed' && <p className="error-box" role="alert">This email confirmation link could not be verified. Sign in here if your email is already confirmed.</p>}
            {signOut.error && <p className="error-box" role="alert">{signOut.error.message}</p>}
            {!supabase ? <p role="alert">The Owner Portal is currently unavailable.</p>
                : confirmation === 'checking' ? <p role="status">Confirming your email…</p>
                : session === undefined ? <p role="status">Loading session…</p>
                : !session ? <>{lockedDevice&&<Unlock db={supabase}/>}<SignIn owner onSubmit={() => setConfirmation(null)}/></>
                : invite ? <Section title="Accept your invitation"><div className="padded">
                    {invitation.isPending ? <p role="status">Checking invitation…</p>
                        : invitation.data === 'different_email' ? <>
                            <p role="alert">This invitation is for a different email</p>
                            <button className="primary" onClick={() => signOut.mutate()} disabled={signOut.isPending}>Switch account</button>
                        </> : invitation.isError ? <>
                            <p role="alert">Unable to check this invitation.</p>
                            <button onClick={() => void invitation.refetch()}>Retry</button>
                        </> : invitation.data === 'ready' ? <Form label="Accept invitation" submit={accept}/>
                        : <p role="alert">This invitation is no longer available.</p>}
                </div></Section> : <>
                    {restaurants.isPending && <p role="status">Loading restaurants…</p>}
                    {restaurants.isError && <div className="error-box" role="alert">Unable to load your restaurants. {cloudMessage(restaurants.error)}{' '}
                        <button onClick={() => void restaurants.refetch()}>Retry</button></div>}
                    {restaurants.isSuccess && !restaurants.data.length && <p>No restaurants are assigned to this account.</p>}
                    {restaurants.data && restaurants.data.length>1 && !selectedRestaurant && <label>Choose a restaurant <select value="" onChange={event=>navigate(ownerPath(event.target.value,current))}><option value="">Select a restaurant</option>{restaurants.data.map(row=><option key={row.id} value={row.id}>{row.name} / {row.restaurant_code}</option>)}</select></label>}
                    {selectedRestaurant && <div className="owner-layout">
                        <nav className="owner-tabs" aria-label="Quick navigation">
                            {(['dashboard','live','operations','sales'] as const).map(id=>{
                                const {icon:Icon,label}=menu.find(item=>item.id===id)!;
                                return <Link key={id} aria-current={current===id?'page':undefined} to={ownerPath(selectedRestaurant.id,id)}
                                    onClick={()=>setMore(false)}><Icon size={21}/>{id==='sales'?'Explore':label}</Link>;
                            })}
                            <button aria-current={!['dashboard','live','operations','sales'].includes(current)?'page':undefined} aria-expanded={more} onClick={()=>setMore(!more)}><Ellipsis size={21}/>More</button>
                        </nav>
                        {more&&<button className="owner-dismiss" aria-label="Close navigation" onClick={()=>setMore(false)}/>}
                        <aside className="owner-sidebar" data-open={more}>
                            <div className="owner-sidebar-brand"><span>Owner workspace</span><strong>{selectedRestaurant.name}</strong><small>{selectedRestaurant.restaurant_code}</small></div>
                            {restaurants.data!.length > 1 && <label>Restaurant <select value={selectedRestaurant.id}
                                onChange={event => navigate(ownerPath(event.target.value, current), { replace: true })}>
                                {restaurants.data!.map(restaurant => <option key={restaurant.id} value={restaurant.id}>{restaurant.name} / {restaurant.restaurant_code}</option>)}
                            </select></label>}
                            <nav aria-label="Owner navigation">
                                {menu.map(({id,label,icon:Icon}) => <Link key={id} onClick={()=>setMore(false)} to={ownerPath(selectedRestaurant.id,id)}
                                    aria-current={current===id?'page':undefined}><Icon size={18}/>{label}</Link>)}
                            </nav>
                        </aside>
                        <div className="owner-content">
                            {!salesView && <header className="owner-page-title"><span><page.icon size={25}/></span><div><p>{selectedRestaurant.name}</p><h1>{page.label}</h1></div></header>}
                            {current==='floor'&&<FloorTables key={selectedRestaurant.id} db={supabase!} restaurant={selectedRestaurant}/>}
                            {current==='operations'?<div className="od od-panel">{menu.filter(m=>!['dashboard','live','sales','operations'].includes(m.id)).map(({id,label,icon:Icon})=><Link className="insight-row" key={id} to={ownerPath(selectedRestaurant.id,id)}><Icon size={20}/>{label}</Link>)}</div>:
                            current==='live' ? <LiveOrders key={userId+selectedRestaurant.id} userId={userId!} db={supabase!} restaurant={selectedRestaurant}/> :
                            current==='dashboard' ? <OwnerDashboard branches={selectedRestaurant.branches} key={userId+selectedRestaurant.id} db={supabase!} userId={userId!} restaurant={selectedRestaurant.id} reports={ownerPath(selectedRestaurant.id,'sales')}/> :
                            <div hidden={salesView||current==='floor'}>
                                <StaffPermissions key={userId+selectedRestaurant.id} db={supabase!} restaurant={selectedRestaurant} section={section as OwnerSection} ownerId={userId}/>
                            </div>}
                            {salesView && <OwnerSales key={userId+selectedRestaurant.id} userId={userId!} db={supabase!} restaurant={selectedRestaurant}/>}
                        </div>
                    </div>}
                </>}
        </main>
    </>;
}

type OwnerAccess = {restaurant_id: string; owner_active: boolean; email: string | null;
    expires_at: string | null; invite_status: string | null};
type BranchStatus = {branch_id: string; status: 'Activated' | 'Code issued' | 'Not activated'; expires_at: string | null};

async function companyRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase!.rpc(name, args);
    if (error) throw new Error(error.message);
    return data as T;
}

const displayDate = (time: string) => new Date(time).toLocaleString();

function ownerLabel(access?: OwnerAccess) {
    if (!access) return 'Unable to load status';
    if (access.owner_active) return 'Owner active';
    return access.invite_status ? `Invitation ${access.invite_status.toLowerCase()}` : 'No owner access';
}

function CompanyWorkspace({userId, email, signOut, signOutError}: {userId: string; email: string; signOut: () => void; signOutError?: string}) {
    const staff = useQuery({queryKey: ['cloud',userId,'company-staff'], queryFn: async () => {
        const {data,error} = await supabase!.from('company_staff').select('role').eq('user_id',userId).maybeSingle();
        if (error) throw new Error(error.message);
        if (data?.role !== 'admin') throw new Error('Company admin access required.');
        return data.role;
    }});
    if (staff.isSuccess && !staff.isError) return <CompanyOperations userId={userId} email={email} signOut={signOut} signOutError={signOutError}/>;
    return <main className="cloud-main">
        <h1>Company Admin</h1><RequestState query={staff} label="company access"/>
        <a href={ownerOrigin + '/#/owner'}>Open Owner Portal</a> <button onClick={signOut}>Sign out</button>
        {signOutError && <p className="error-box" role="alert">{signOutError}</p>}
    </main>;
}

const detailTabs = [
    ['summary','Summary'], ['branches','Branches & Devices'], ['owner','Owner Access'],
    ['subscription','Subscription'], ['sales','Sales'], ['activity','Activity'],
];

function CompanyOperations({userId,email,signOut,signOutError}: {userId: string; email: string; signOut: () => void; signOutError?: string}) {
    const client = useQueryClient();
    const location = useLocation();
    const [params,setParams] = useSearchParams();
    const [creating,setCreating] = useState(false);
    const path = location.pathname;
    const overview = path === '/';
    const salesPicker = path === '/reports/sales';
    const detailId = path === '/data-imports' ? null : params.get('restaurant');
    const validId = detailId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(detailId);
    const tab = detailTabs.some(([id]) => id === params.get('tab')) ? params.get('tab')! : 'summary';
    const filters = new URLSearchParams(params);
    filters.delete('restaurant'); filters.delete('tab');
    const backLabel = overview ? 'Overview' : salesPicker ? 'Restaurant sales' : path === '/subscriptions' ? 'Subscriptions' : 'Restaurants';
    const back = path + (filters.size ? '?' + filters : '');
    const operationsKey = ['cloud',userId,'operations'];
    const directoryArgs = {
        search_text: filters.get('q') ?? '',
        subscription_filter: filters.get('subscription') ?? '',
        access_filter: filters.get('access') ?? '',
        activation_filter: filters.get('pos') ?? '',
        activity_filter: filters.get('usage') ?? '',
        page_index: Number(filters.get('page')) || 0,
        include_overview: overview,
        sales_only: salesPicker,
    };
    const directory = useQuery({
        queryKey: [...operationsKey, 'directory', directoryArgs], enabled: !detailId && (overview || ['/restaurants','/subscriptions','/reports/sales'].includes(path)),
        queryFn: () => companyRpc<Directory>('company_directory',directoryArgs), refetchInterval: 30000,
    });
    const detail = useQuery({
        queryKey: [...operationsKey,'detail',detailId], enabled: Boolean(validId),
        queryFn: () => companyRpc<Directory>('company_directory',{target_restaurant: detailId}), refetchInterval: 30000,
    });
    const row = detail.isError ? undefined : detail.data?.rows[0];
    const refresh = async () => {
        client.removeQueries({queryKey: [...operationsKey,'directory'], type: 'inactive'});
        await client.invalidateQueries({queryKey: operationsKey});
    };
    const directoryPanel = <DirectoryPanel data={directory.data} query={directory} filters={filters} setFilters={setParams}
        path={path} create={path === '/restaurants' ? () => setCreating(true) : undefined} selection={salesPicker ? 'sales' : undefined}/>;
    return <OperationsShell email={email} signOut={signOut} title={detailId ? row?.name ?? 'Restaurant details' : salesPicker ? 'Restaurant sales' : pageTitle(path)}
        back={detailId ? {href: back, label: backLabel} : undefined}>
        {signOutError && <p className="error-box" role="alert">{signOutError}</p>}
        {detailId ? <>
            {!validId ? <p role="alert">Restaurant not found.</p> : <RequestState query={detail} label="restaurant details"/>}
            {detail.isSuccess && !row && <p role="alert">Restaurant not found.</p>}
            {row && <>
                {salesPicker ? <>
                    <Link className="ops-back sales-back" to={back}>← Select another restaurant</Link>
                    <OwnerSales key={row.id} db={supabase!} userId={userId} restaurant={row} supportCode={row.restaurant_code} company/>
                </> : <>
                    {tab === 'sales' ? <Link className="ops-back sales-back" to={back}>← Back to {backLabel.toLowerCase()}</Link>
                        : <div className="ops-heading"><div><Link className="ops-back" to={back}>← Back to {backLabel.toLowerCase()}</Link>
                            <h1>{row.name}</h1><p>Support code <strong>{row.restaurant_code}</strong></p></div></div>}
                    <nav className="tabs ops-tabs" aria-label="Restaurant detail sections">{detailTabs.map(([id,label]) => {
                        const next = new URLSearchParams(params); next.set('tab',id);
                        return <Link key={id} className={id === tab ? 'active' : ''} aria-current={id === tab ? 'page' : undefined} to={'?' + next}>{label}</Link>;
                    })}</nav>
                    {tab === 'subscription' && detail.data && <SubscriptionPanel key={row.id} row={row} terms={detail.data.terms ?? []}
                        today={detail.data.today} rpc={companyRpc} refresh={refresh}/>}
                    {tab === 'sales' && <OwnerSales key={row.id} db={supabase!} restaurant={row} userId={userId} supportCode={row.restaurant_code} company/>}
                    {tab === 'activity' && <CompanyActivity key={row.id} rpc={companyRpc} userId={userId} restaurant={row.id}/>}
                    {['summary','branches','owner'].includes(tab) && <RestaurantAccess key={row.id + tab} userId={userId} restaurant={row} section={tab} refresh={refresh}/>}
                </>}
            </>}
        </> : overview ? <OperationsOverview data={directory.data} query={directory} filters={filters}>
            {directoryPanel}<CompanyActivity rpc={companyRpc} userId={userId} compact/>
        </OperationsOverview> : <>
            <div className="ops-heading"><div><h1>{salesPicker ? 'Restaurant sales' : pageTitle(path)}</h1>
                {path === '/subscriptions' && <p>Manage plans, renewal dates and Owner Portal workspace access.</p>}</div>
                {salesPicker && <Link to="/reports">All reports</Link>}</div>
            {path === '/data-imports' ? <>
                <BranchWorkbook rpc={companyRpc} userId={userId}/>
                <HistoricalSales rpc={companyRpc} userId={userId}/>
            </> :
                path === '/reports' ? <OperationalReports/> :
                path === '/activity' ? <CompanyActivity rpc={companyRpc} userId={userId}/> : directoryPanel}
            <Dialog open={creating} onClose={() => setCreating(false)} title="Create restaurant">
                <CreateRestaurant onCreate={async id => {
                    await refresh(); setCreating(false);
                    const next = new URLSearchParams(params); next.set('restaurant',id); setParams(next);
                }} cancel={() => setCreating(false)}/>
            </Dialog>
        </>}
    </OperationsShell>;
}
function CreateRestaurant({ onCreate, cancel }: {onCreate: (id: string) => Promise<void>; cancel: () => void}) {
    const [branches, setBranches] = useState(1);
    return <Form label="Create restaurant" submit={async data => {
        const restaurant_name = String(data.get('name')).trim();
        const branch_names = data.getAll('branch').map(branch => String(branch).trim());
        if (!restaurant_name || branch_names.some(name => !name)) throw new Error('Enter a restaurant name and a name for each branch.');
        const id = await companyRpc<string>('company_create_restaurant', {restaurant_name, branch_names});
        await onCreate(id);
    }}>
        <label>Restaurant name <input name="name" maxLength={120} required/></label>
        <div className="form-grid">{Array.from({length: branches}, (_, index) =>
            <label key={index}>{index ? `Branch ${index + 1}` : 'First branch'} <input name="branch" maxLength={120} required/></label>
        )}</div>
        <div className="row-actions">
            <button type="button" disabled={branches >= 50} onClick={() => setBranches(branches + 1)}>Add another branch</button>
            {branches > 1 && <button type="button" onClick={() => setBranches(branches - 1)}>Remove last branch</button>}
            <button type="button" onClick={cancel}>Cancel</button>
        </div>
    </Form>;
}

function RestaurantAccess({userId, restaurant, section, refresh}: {
    userId: string; restaurant: DirectoryRow; section: string; refresh: () => Promise<void>;
}) {
    const [adding, setAdding] = useState(false);
    const [managed, setManaged] = useState<string>();
    const owners = useQuery({
        queryKey: ['cloud', userId, 'owner-access', restaurant.id], enabled: section !== 'branches', refetchInterval: 15000,
        queryFn: () => companyRpc<OwnerAccess[]>('company_owner_access',{target_restaurant: restaurant.id}),
    });
    const owner = owners.isError ? undefined : owners.data?.find(row => row.restaurant_id === restaurant.id);
    const ownerLoading = owners.isPending;
    const refreshOwner = owners.refetch;
    const branches = useQuery({
        queryKey: ['cloud', userId, 'pos-status', restaurant.id], enabled: section === 'branches', refetchInterval: 10000,
        queryFn: () => companyRpc<BranchStatus[]>('company_pos_status', {target_restaurant: restaurant.id}),
    });
    if (section === 'summary') return <Section title="Restaurant summary" action={owners.isError && <button onClick={() => void owners.refetch()}>Retry owner status</button>}>
        <dl className="ops-facts">
            <dt>Owner account</dt><dd>{ownerLoading ? 'Loading status…' : ownerLabel(owner)}</dd>
            <dt>POS activation</dt><dd>{restaurant.activated_count} of {restaurant.branch_count} branches activated</dd>
            <dt>Last operational activity</dt><dd>{stamp(restaurant.last_activity)}</dd>
            <dt>Subscription</dt><dd><Status>{restaurant.subscription}</Status></dd>
            <dt>Owner workspace access</dt><dd><Status tone={restaurant.blocked ? 'bad' : 'good'}>{restaurant.blocked ? 'Blocked' : 'Unblocked'}</Status></dd>
        </dl>
        <div className="ops-table-wrap"><table className="ops-table">
            <thead><tr><th>Branch</th><th>POS activation</th><th>Last hub contact</th></tr></thead>
            <tbody>{restaurant.branches.map(branch => <tr key={branch.id}><th scope="row">{branch.name}</th>
                <td>{branch.activated_at ? 'Activated' : 'Not activated'}</td><td>{stamp(branch.last_contact)}</td></tr>)}</tbody>
        </table></div>
    </Section>;
    const activeBranch = restaurant.branches.find(branch => branch.id === managed);
    const readStatus = (id: string) => {
        if (branches.isError || !Array.isArray(branches.data)) return;
        return branches.data.find(row => row?.branch_id === id &&
            (row.status === 'Activated' || row.status === 'Code issued' || row.status === 'Not activated'));
    };
    if (section === 'owner') return <Section title="Owner access"><div className="padded">
            <p>{ownerLoading ? 'Loading status...' : ownerLabel(owner)}</p>
            {owner?.email && owner.invite_status && <p>{owner.email}{owner.expires_at && owner.invite_status === 'Pending'
                && ` / Expires ${displayDate(owner.expires_at)}`}</p>}
            {owner && !owner.owner_active && <InviteOwner restaurantId={restaurant.id} refresh={refreshOwner}/>}
            {!owner && !ownerLoading && <button onClick={() => void refreshOwner()}>Retry owner status</button>}
        </div></Section>;
    return <>
        <Section title="Branches & POS" action={!adding && restaurant.branches.length < 50
            ? <button onClick={() => setAdding(true)}>Add branch</button> : undefined}>
            <div className="padded">
                {adding && <Form label="Save branch" submit={async data => {
                    const branch_name = String(data.get('branch')).trim();
                    if (!branch_name) throw new Error('Enter a branch name.');
                    await companyRpc('company_add_branch', {target_restaurant: restaurant.id, branch_name});
                    await Promise.all([refresh(), branches.refetch()]);
                    setAdding(false);
                }}>
                    <label>Branch name <input name="branch" maxLength={120} required/></label>
                    <button type="button" onClick={() => setAdding(false)}>Cancel</button>
                </Form>}
                <div className="cloud-table-wrap"><table className="cloud-table">
                    <thead><tr><th>Branch</th><th>POS setup status</th><th>Last hub contact</th><th>Action</th></tr></thead>
                    <tbody>{restaurant.branches.map(branch => {
                        const status = readStatus(branch.id);
                        return <tr key={branch.id}><th scope="row">{branch.name}<small className="ops-pos-id">POS Branch ID {branch.id}</small></th>
                            <td>{status?.status ?? (branches.isPending ? 'Loading status...' : 'Unable to load status')}
                                {status?.expires_at && <small>Expires {displayDate(status.expires_at)}</small>}</td>
                            <td>{stamp(branch.last_contact)}</td><td>{status ? <button onClick={() => setManaged(branch.id)}>{
                                status.status === 'Activated' ? 'View activation' : status.status === 'Code issued' ? 'Manage setup code' : 'Set up POS'
                            }</button> : !branches.isPending && <button disabled={branches.isFetching}
                                onClick={() => void branches.refetch()}>Retry</button>}</td>
                        </tr>;
                    })}</tbody>
                </table></div>
                {activeBranch && <SetupCode key={activeBranch.id} restaurant={restaurant}
                    branch={activeBranch} status={readStatus(activeBranch.id)} close={() => setManaged(undefined)}
                    refresh={async () => Promise.all([branches.refetch(),refresh()])}/>}
            </div>
        </Section>
        <Section title="Floor & Tables"><div className="padded"><FloorTables db={supabase!} restaurant={restaurant} support/></div></Section>
    </>;
}

function CopyValue({value, label}: {value: string; label: string}) {
    const [notice, setNotice] = useState('');
    return <>
        <label className="cloud-copy">{label}<input value={value} readOnly onFocus={event => event.currentTarget.select()}/></label>
        <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(value); setNotice('Copied.'); }
            catch { setNotice('Select the value above and copy it manually.'); }
        }}>Copy</button>
        {notice && <p role="status">{notice}</p>}
    </>;
}

function SetupCode({restaurant, branch, status, close, refresh}: {
    restaurant: CompanyRestaurant; branch: {id: string; name: string}; status?: BranchStatus;
    close: () => void; refresh: () => Promise<unknown>;
}) {
    const [issued, setIssued] = useState<{code: string; expiresAt: string}>();
    const mutation = useMutation({mutationFn: async (operation: 'issue' | 'revoke') => {
        setIssued(undefined);
        try {
            const result = await companyRpc<{code: string; expiresAt: string}>('company_pos_code', {
                target_restaurant: restaurant.id, target_branch: branch.id, operation,
            });
            if (operation === 'issue') setIssued(result);
        } finally {
            await refresh();
        }
    }});
    const liveCode = status?.status === 'Code issued' && issued && Date.parse(issued.expiresAt) === Date.parse(status.expires_at ?? '');
    return <section className="notice cloud-setup" aria-label="Branch POS setup">
        <h3>{restaurant.name} / {branch.name}</h3>
        {!status ? <p>Unable to load status</p> : status.status === 'Activated'
            ? null
            : <>
                {liveCode && <><p>Code expires {displayDate(issued.expiresAt)}.</p>
                    <CopyValue key={issued.code} value={issued.code} label="POS setup code"/></>}
                {status.status === 'Code issued' && !liveCode && <p>Generate a replacement to get a new copyable code.</p>}
                <div className="row-actions">
                    <button className="primary" disabled={mutation.isPending} onClick={() => mutation.mutate('issue')}>
                        {status.status === 'Code issued' ? 'Generate replacement code' : 'Generate setup code'}
                    </button>
                    {status.status === 'Code issued' && <button disabled={mutation.isPending}
                        onClick={() => mutation.mutate('revoke')}>Revoke setup code</button>}
                </div>
            </>}
        <ActivationManagement restaurant={restaurant.id} branch={branch.id} active={status?.status==='Activated'} rpc={companyRpc} refresh={refresh}/>
        {mutation.isError && <p className="error-box" role="alert">{mutation.error.message}</p>}
        <button disabled={mutation.isPending} onClick={close}>Close POS setup</button>
    </section>;
}

function InviteOwner({restaurantId, refresh}: {restaurantId: string; refresh: () => Promise<unknown>}) {
    const [invitation, setInvitation] = useState('');
    return <>
        <Form label="Generate invitation link" submit={async data => {
            setInvitation('');
            const token = await companyRpc<string>('company_invite_owner', {
                target_restaurant: restaurantId, owner_email: data.get('email'),
            });
            const link = new URL(ownerOrigin);
            link.search = '';
            link.hash = '/owner?invite=' + encodeURIComponent(token);
            setInvitation(link.href);
            await refresh();
        }}>
            <label>Owner email <input name="email" type="email" maxLength={254} required/></label>
        </Form>
        {invitation && <div className="notice">
            <CopyValue key={invitation} value={invitation} label="Owner invitation link"/>
        </div>}
    </>;
}

