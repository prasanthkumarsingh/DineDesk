import {annualEnd} from './subscription';
import { cloudMessage } from './cloud-network';
import {useEffect, useState, type FormEvent, type ReactNode} from 'react';
import {Link, NavLink, useLocation, useNavigate, useSearchParams} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {Activity, ArrowUpRight, Building2, CalendarClock, ChartNoAxesColumnIncreasing, ClipboardList, LayoutDashboard, Menu, Search, ShieldAlert, X} from 'lucide-react';
import {Dialog, Section} from './ui';
import type {Directory, DirectoryRow, Rpc, Term} from './operations-model';
import './operations.css';

const pages = [
    {path: '/', label: 'Overview', icon: LayoutDashboard},
    {path: '/restaurants', label: 'Restaurants', icon: Building2},
    {path: '/subscriptions', label: 'Subscriptions', icon: CalendarClock},
    {path: '/reports', label: 'Reports', icon: ChartNoAxesColumnIncreasing},
    {path: '/data-imports', label: 'Data Imports', icon: ClipboardList},
    {path: '/activity', label: 'Activity & Audit', icon: ClipboardList},
];
const cards = [
    {key: 'total', label: 'Total restaurants', note: 'Onboarded restaurants', filter: '', icon: Building2},
    {key: 'recent', label: 'Using DineDesk', note: 'Sale or KOT in the last 30 days', filter: '?usage=recent', icon: Activity},
    {key: 'expiring', label: 'Expiring in 7 days', note: 'Includes subscriptions ending today', filter: '?subscription=Expiring+soon', icon: CalendarClock},
    {key: 'blocked', label: 'Blocked restaurants', note: 'Owner Portal workspace access', filter: '?access=blocked', icon: ShieldAlert},
] as const;

export const stamp = (value?: string | null) => value ? new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value)) + ' IST' : 'Unknown';
const day = (value?: string | null) => value ? new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium', timeZone: 'UTC',
}).format(new Date(value + 'T00:00:00Z')) : '—';
const nextDay = (value: string) => new Date(Date.parse(value) + 86_400_000).toISOString().slice(0, 10);

export function RequestState({query, label}: {query: {isPending: boolean; isError: boolean; error: Error | null; refetch: () => unknown}; label: string}) {
    if (query.isPending) return <p className="ops-state" role="status">Loading {label}…</p>;
    if (query.isError) return <div className="error-box" role="alert">Unable to load {label}. {query.error && cloudMessage(query.error)}{' '}
        <button onClick={() => void query.refetch()}>Retry</button></div>;
    return null;
}

export function OperationsShell({email, signOut, title, back, children}: {
    email: string; signOut: () => void; title: string; back?: {href: string; label: string}; children: ReactNode;
}) {
    const location = useLocation();
    const navigate = useNavigate();
    const [drawer, setDrawer] = useState(false);
    const [search, setSearch] = useState('');
    useEffect(() => {setDrawer(false);}, [location.pathname, location.search]);
    return <div className="ops-shell">
        <aside className="ops-sidebar">
            <Link to="/" className="brand"><span><img src="./wordmark.svg" width="142" height="29" alt="DineDesk"/><small>Company Admin</small></span></Link>
            <nav aria-label="Company navigation">{pages.map(({path,label,icon: Icon}) =>
                <NavLink key={path} to={path} end={path === '/'}><Icon size={18}/>{label}</NavLink>)}</nav>
            <details className="ops-account"><summary title={email}><span>{email}</span><small>Company administrator</small></summary>
                <button onClick={signOut}>Sign out</button></details>
        </aside>
        <Dialog open={drawer} onClose={() => setDrawer(false)} title="Company navigation">
            <nav className="ops-drawer" aria-label="Company navigation">{pages.map(({path,label,icon: Icon}) =>
                <NavLink key={path} to={path} end={path === '/'} onClick={() => setDrawer(false)}><Icon size={18}/>{label}</NavLink>)}</nav>
            <p>{email}</p><button onClick={signOut}>Sign out</button>
        </Dialog>
        <div className="ops-workspace">
            <header className="ops-header">
                <button className="ops-menu" aria-label="Open company navigation" onClick={() => setDrawer(true)}><Menu size={21}/></button>
                <div className="ops-crumb">{back && <><Link to={back.href}>{back.label}</Link><span aria-hidden="true">/</span></>}<strong>{title}</strong></div>
                <form className="ops-search" onSubmit={event => {
                    event.preventDefault();
                    navigate('/restaurants?' + new URLSearchParams(search.trim() ? {q: search.trim()} : {}));
                }}>
                    <input aria-label="Search all restaurants" type="search" placeholder="Find a restaurant or branch" value={search} onChange={event => setSearch(event.target.value)}/>
                    <button aria-label="Search all restaurants" type="submit"><Search size={18}/></button>
                </form>
            </header>
            <main className="ops-main">{children}</main>
        </div>
    </div>;
}

export const pageTitle = (path: string) => pages.find(page => page.path === path)?.label ?? 'Restaurants';
export function listLink(path: string, filters: URLSearchParams, id: string, tab?: string) {
    const query = new URLSearchParams(filters);
    query.set('restaurant', id);
    if (tab) query.set('tab', tab);
    return path + '?' + query;
}
export function Status({children, tone = ''}: {children: ReactNode; tone?: string}) {
    return <span className={'ops-status ' + tone}>{children}</span>;
}
const subscriptionTone = (status: string) => ['Stopped','Expired'].includes(status) ? 'bad' : status === 'Expiring soon' ? 'warn' : status === 'Active' ? 'good' : '';

export function OperationsOverview({data, query, filters, children}: {
    data?: Directory; query: Parameters<typeof RequestState>[0]['query'] & {isFetching: boolean};
    filters: URLSearchParams; children: ReactNode;
}) {
    const usable = query.isError ? undefined : data;
    return <>
        <div className="ops-heading"><div><h1>Overview</h1><p>Restaurant network and upcoming renewals</p></div>
            <div className="ops-refresh"><small>{usable ? 'Refreshed ' + stamp(usable.refreshed_at) : 'Refresh time unavailable'}</small>
                <button disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</button></div></div>
        <div className="ops-metrics">{cards.map(({key,label,note,filter,icon: Icon}) =>
            <Link key={key} to={'/restaurants' + filter} className={'ops-metric ' + key}>
                <span className="ops-metric-icon"><Icon size={20}/></span><ArrowUpRight className="ops-metric-arrow" size={17}/>
                <span>{label}</span><strong>{usable?.metrics?.[key] ?? (query.isPending ? '…' : 'Unavailable')}</strong><small>{note}</small>
            </Link>)}</div>
        <RequestState query={query} label="overview"/>
        {usable && <Section title="Needs attention"><div className="ops-table-wrap">
            {usable.attention?.length ? <table className="ops-table"><thead><tr>
                <th>Restaurant</th><th className="ops-secondary">Support code</th><th>Issue</th><th>Expiry date</th><th>Action</th>
            </tr></thead><tbody>{usable.attention.map(row => <tr key={row.id}>
                <th scope="row"><Link to={listLink('/', filters, row.id)}>{row.name}</Link></th><td className="ops-secondary">{row.restaurant_code}</td>
                <td>{row.blocked && <Status tone="bad">Owner workspace blocked</Status>}{row.expiring && <Status tone="warn">Renewal due</Status>}
                    {!row.expiring && row.ends_on && row.ends_on < usable.today && <Status tone="bad">Expired</Status>}</td>
                <td>{day(row.ends_on)}</td><td><Link to={listLink('/', filters, row.id, 'subscription')}>{row.blocked ? 'View access' : 'View subscription'}</Link></td>
            </tr>)}</tbody></table> : <p className="ops-state">No renewals or access blocks need attention.</p>}
        </div></Section>}
        {children}
    </>;
}

function Filter({name, value, onChange, options}: {name: string; value: string; onChange: (value: string) => void; options: [string,string][]}) {
    return <label>{name}<select value={value} onChange={event => onChange(event.target.value)}><option value="">Any</option>
        {options.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>;
}

export function DirectoryPanel({data, query, filters, setFilters, path, create, selection}: {
    data?: Directory; query: Parameters<typeof RequestState>[0]['query'];
    filters: URLSearchParams; setFilters: (value: URLSearchParams) => void; path: string;
    create?: () => void; selection?: 'sales';
}) {
    const q = filters.get('q') ?? '';
    const [input, setInput] = useState(q);
    useEffect(() => setInput(q), [q]);
    const page = Number(filters.get('page')) || 0;
    function change(key: string, value: string) {
        const next = new URLSearchParams(filters);
        if (key !== 'page') next.delete('page');
        if (value) next.set(key,value); else next.delete(key);
        setFilters(next);
    }
    const rows = query.isError ? undefined : data?.rows;
    const needle = q.trim().toLowerCase();
    const subscriptions = path === '/subscriptions';
    const subscriptionOptions: [string,string][] = ['Not configured','Scheduled','Trial','Active','Expiring soon','Expired','Stopped'].map(s => [s,s]);
    return <Section title={selection ? 'Select restaurant' : subscriptions ? 'Restaurant subscriptions' : 'Restaurant directory'} action={create && <button className="primary" onClick={create}>Create restaurant</button>}>
        <div className="ops-filters">
            <form onSubmit={event => {event.preventDefault(); change('q',input.trim());}}>
                <label>Search restaurants<input type="search" placeholder="Name, support code, branch or POS ID" value={input}
                    onChange={event => setInput(event.target.value)}/></label>
                <button aria-label="Search restaurant directory"><Search size={18}/></button>
            </form>
            {!selection && <>
                <Filter name="Subscription" value={filters.get('subscription') ?? ''} onChange={value => change('subscription',value)} options={subscriptionOptions}/>
                <Filter name="Access status" value={filters.get('access') ?? ''} onChange={value => change('access',value)} options={ [['unblocked','Unblocked'],['blocked','Blocked']] }/>
                <Filter name="POS activation" value={filters.get('pos') ?? ''} onChange={value => change('pos',value)} options={ [['activated','At least one activated'],['inactive','None activated']] }/>
                <Filter name="Recent activity" value={filters.get('usage') ?? ''} onChange={value => change('usage',value)} options={ [['recent','Last 30 days'],['no-recent','No recent activity']] }/>
            </>}
            {[...filters.keys()].some(key => ['q','subscription','access','pos','usage'].includes(key)) && <button onClick={() => {
                const next = new URLSearchParams(filters);
                ['q','subscription','access','pos','usage','page'].forEach(key => next.delete(key));
                setFilters(next);
            }}><X size={15}/> Clear filters</button>}
        </div>
        <RequestState query={query} label="restaurants"/>
        {rows && (!rows.length ? <p className="ops-state">No matching restaurants.</p> : <div className="ops-table-wrap">
            <table className="ops-table ops-directory"><thead><tr>
                <th>Restaurant</th><th className="ops-secondary">Support code</th>
                {!selection && <>{subscriptions ? <><th className="ops-secondary">Plan</th><th className="ops-secondary">Start date</th></> : <><th className="ops-secondary">Branches</th><th className="ops-secondary">POS activation</th></>}
                    <th>Subscription</th><th>Expiry date</th><th>Owner access</th>{!subscriptions && <th className="ops-secondary">Last activity</th>}</>}
                <th className="ops-secondary">Action</th>
            </tr></thead><tbody>{rows.map(row => {
                const matched = needle && row.branches.filter(branch => branch.name.toLowerCase().includes(needle) || branch.id.includes(needle));
                const href = listLink(path, filters, row.id, path === '/subscriptions' ? 'subscription' : undefined);
                return <tr key={row.id}><th scope="row"><Link to={href}>{row.name}</Link>
                    {matched && matched.map(branch => <small key={branch.id}>{branch.name}</small>)}</th>
                    <td className="ops-secondary">{row.restaurant_code}</td>
                    {!selection && <>{subscriptions ? <><td className="ops-secondary">{row.plan ?? '—'}</td><td className="ops-secondary">{day(row.starts_on)}</td></> : <><td className="ops-secondary">{row.branch_count}</td><td className="ops-secondary">
                        {row.activated_count ? row.activated_count + ' of ' + row.branch_count + ' activated' : 'Not activated'}</td></>}
                        <td><Status tone={subscriptionTone(row.subscription)}>{row.subscription}</Status></td>
                        <td>{day(row.ends_on)}</td><td><Status tone={row.blocked ? 'bad' : 'good'}>{row.blocked ? 'Blocked' : 'Unblocked'}</Status></td>
                        {!subscriptions && <td className="ops-secondary">{stamp(row.last_activity)}</td>}</>}
                    <td className="ops-secondary"><Link aria-label={(selection ? 'Select ' : 'View details for ') + row.name} to={href}>{selection ? 'Select' : subscriptions ? 'View subscription' : 'View details'}</Link></td>
                </tr>;
            })}</tbody></table>
        </div>)}
        {rows && data && <div className="ops-pagination"><span>{data.total} {data.total === 1 ? 'restaurant' : 'restaurants'}</span>
            <button disabled={page <= 0} onClick={() => change('page',String(page-1))}>Previous</button>
            <button disabled={(page+1)*20 >= data.total} onClick={() => change('page',String(page+1))}>Next</button></div>}
    </Section>;
}

type AuditRow = {id: string; name: string; action: string; reason: string | null; created_at: string; actor_id: string | null;
    performed_by: {name?: string; role?: string} | null};
export function CompanyActivity({rpc, userId, restaurant, compact}: {rpc: Rpc; userId: string; restaurant?: string; compact?: boolean}) {
    const [page,setPage] = useState(0);
    const query = useQuery({
        queryKey: ['cloud',userId,'operations','audit',restaurant,page],
        queryFn: () => rpc<AuditRow[]>('company_dashboard_activity',{target_restaurant: restaurant ?? null,page_index: page}),
    });
    return <Section title={compact ? 'Recent administrative activity' : 'Audit records'}
        action={compact && <Link to="/activity">View audit log</Link>}>
        <RequestState query={query} label="audit records"/>
        {query.isSuccess && (query.data.length ? <div className="ops-table-wrap"><table className="ops-table">
            <thead><tr><th>Action</th><th>Restaurant</th><th className="ops-secondary">Performed by</th><th>Time</th></tr></thead>
            <tbody>{query.data.slice(0,compact ? 5 : 20).map(row => <tr key={row.id}>
                <th scope="row">{row.action.replaceAll('_',' ')}{row.reason && <small>{row.reason}</small>}</th><td>{row.name}</td>
                <td className="ops-secondary">{row.performed_by?.name ?? row.performed_by?.role ?? row.actor_id ?? 'System'}</td><td>{stamp(row.created_at)}</td>
            </tr>)}</tbody></table></div> : <p className="ops-state">No activity recorded.</p>)}
        {!compact && query.isSuccess && <div className="ops-pagination"><span>Page {page+1}</span>
            <button disabled={!page} onClick={() => setPage(page-1)}>Previous</button>
            <button disabled={query.data.length <= 20} onClick={() => setPage(page+1)}>Next</button></div>}
    </Section>;
}

export function SubscriptionPanel({row, terms, today, rpc, refresh}: {row: DirectoryRow; terms: Term[]; today: string; rpc: Rpc; refresh: () => Promise<void>}) {
    const [dialog,setDialog] = useState<{type: 'term'; latest?: Term} | {type:'stop'; stop:boolean; latest:Term} | {type: 'block'; blocked: boolean}>();
    const [plan,setPlan] = useState('');
    const [start,setStart] = useState('');
    const end = annualEnd(start);
    const stopped = row.subscription === 'Stopped';
    const stopLabel = (dialog?.type==='stop' ? dialog.stop : !stopped) ? 'Stop subscription' : 'Resume subscription';
    const [reason,setReason] = useState('');
    const [error,setError] = useState('');
    const [saving,setSaving] = useState(false);
    const latest = terms[0];
    const expected = dialog?.type === 'term' ? dialog.latest : latest;
    const earliest = expected ? nextDay(expected.ends_on) : '';
    const action = latest ? 'Renew subscription' : 'Activate subscription';
    const blockLabel = (dialog?.type === 'block' ? dialog.blocked : row.blocked) ? 'Unblock owner workspace' : 'Block owner workspace';
    async function submit(event: FormEvent) {
        event.preventDefault();
        setError(''); setSaving(true);
        try {
            if (dialog?.type === 'term') await rpc('company_save_subscription',{
                target_restaurant: row.id, plan_name: plan.trim(), start_date: start, end_date: end,
                is_trial: false, expected_latest: dialog.latest?.id ?? null,
            });
            else if (dialog?.type === 'stop') await rpc('company_set_subscription_stop',{
                target_restaurant:row.id, stop_access:dialog.stop, change_reason:reason.trim(), expected_latest:dialog.latest.id,
            });
            else if (dialog?.type === 'block') await rpc('company_set_workspace_block',{target_restaurant: row.id, block_access: !dialog.blocked, change_reason: reason.trim()});
            await refresh();
            setDialog(undefined);
        } catch (error) {
            setError(error instanceof Error ? error.message : String(error));
        } finally {setSaving(false);}
    }
    return <>
        <Section title="Subscription" action={!stopped && <button className="primary" onClick={() => {
            setError(''); setPlan(latest && !latest.trial ? latest.plan : 'Annual'); setStart(earliest > today ? earliest : today); setDialog({type:'term',latest});
        }}>{action}</button>}>
            <dl className="ops-facts"><dt>Status</dt><dd><Status tone={subscriptionTone(row.subscription)}>{row.subscription}</Status></dd>
                <dt>Plan</dt><dd>{row.plan ?? '—'}</dd><dt>Start date</dt><dd>{day(row.starts_on)}</dd>
                <dt>Subscription expiry</dt><dd><strong>{day(row.ends_on)}</strong></dd>
                {stopped && <><dt>Stop reason</dt><dd>{row.stop_reason}</dd></>}</dl>
            <div className="term-controls">
                <span>All branches · Valid through the expiry date (IST)</span>
                {latest && (stopped || latest.ends_on >= today) && <button className={stopped?'primary':'stop-term'} onClick={()=>{
                    setReason('');setError('');setDialog({type:'stop',stop:!stopped,latest});
                }}>{stopLabel}</button>}
            </div>
        </Section>
        <Section title="Owner workspace access" action={<button onClick={() => {setReason('');setError('');setDialog({type:'block',blocked:row.blocked});}}>{blockLabel}</button>}>
            <div className="ops-state"><Status tone={row.blocked ? 'bad' : 'good'}>{row.blocked ? 'Blocked' : 'Unblocked'}</Status>
                {row.block_reason && <p>{row.block_reason}</p>}<p>This setting controls Owner Portal access only. Use Stop subscription to suspend POS access.</p></div>
        </Section>
        <Section title="Subscription history">{terms.length ? <div className="ops-table-wrap"><table className="ops-table">
            <thead><tr><th>Plan</th><th>Start date</th><th>Term end</th><th>Type</th></tr></thead>
            <tbody>{terms.map(term => <tr key={term.id}><th scope="row">{term.plan}</th><td>{day(term.starts_on)}</td><td>{day(term.ends_on)}</td>
                <td>{term.trial ? 'Trial' : 'Subscription'}</td></tr>)}</tbody></table></div> : <p className="ops-state">No subscription terms recorded.</p>}</Section>
        <Dialog open={Boolean(dialog)} onClose={() => !saving && setDialog(undefined)} title={(dialog?.type === 'term' ? action : dialog?.type==='stop' ? stopLabel : blockLabel) + ' · ' + row.name}>
            <form className="ops-edit" onSubmit={submit}><fieldset disabled={saving}>
                {dialog?.type === 'term' ? <>
                    <label>Plan<input required maxLength={100} value={plan} onChange={event => setPlan(event.target.value)}/></label>
                    <div className="form-grid"><label>Start date<input required type="date" min={earliest || undefined} value={start} onChange={event => setStart(event.target.value)}/></label>
                        <label>Expiry date<input readOnly value={end ? day(end) : '—'}/></label></div>
                    <p>One year · Valid through the expiry date in India.</p>
                </> : <><p>{dialog?.type==='stop' ? dialog.stop
                    ? 'All connected counters will sign out on their next check. Offline counters will stop when they reconnect or coverage expires. Owners can still sign in.'
                    : 'Counters can sign in after reconnecting if the term is active. Original expiry dates stay unchanged.'
                    : 'Confirm this access change for '+row.name+'.'}</p>
                    <label>Reason<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)}/></label></>}
                {error && <p className="error-box" role="alert">{error}</p>}
                <div className="dialog-actions"><button type="button" onClick={() => setDialog(undefined)}>Cancel</button>
                    <button className={dialog?.type==='stop' && dialog.stop?'confirm-stop':'primary'} type="submit" disabled={dialog?.type === 'term' ? !plan.trim() || !start || !end || end < start : !reason.trim()}>
                        {saving ? 'Saving…' : dialog?.type === 'term' ? 'Save subscription' : dialog?.type==='stop' ? stopLabel : blockLabel}</button></div>
            </fieldset></form>
        </Dialog>
    </>;
}

export function OperationalReports() {
    const reports = [...cards.slice(1,3), {label:'Branch activation',filter:'?pos=activated',note:'Restaurants with activated POS branches',icon:Building2},
        {label:'Expired subscriptions',filter:'?subscription=Expired',note:'Current term has ended',icon:CalendarClock},cards[3]];
    return <div className="ops-reports">
        <Section title="DineDesk operations"><div className="ops-report-list">{reports.map(({label,filter,note,icon: Icon}) =>
            <Link to={'/restaurants'+filter} key={label}><span className="ops-metric-icon"><Icon size={19}/></span><span><strong>{label}</strong><small>{note}</small></span><ArrowUpRight size={17}/></Link>)}</div></Section>
        <Section title="Restaurant sales"><div className="ops-state"><p>Net sales, collections and bills by restaurant and branch.</p>
            <Link className="button primary" to="/reports/sales">Select restaurant</Link></div></Section>
    </div>;
}
