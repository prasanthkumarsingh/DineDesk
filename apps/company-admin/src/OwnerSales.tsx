import {ClosedShiftFigures} from '../../../packages/ui/src/ShiftFigures';
import type {Shift} from '../../../packages/contracts/src/index';
import {Facts} from './OwnerRecords';
import {useId, useState, type ReactNode} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Download, RefreshCw} from 'lucide-react';
import {ImportedBill} from './ImportedBill';
import {readSales, exportSales, matchesSalesSnapshot, type SalesFilters, type SalesReport, type DetailKind} from './sales-api';
import './sales-report.css';

const currency = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});
const integer = new Intl.NumberFormat('en-IN');
const date = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const month = new Intl.DateTimeFormat('en-IN', {month: 'short', year: 'numeric', timeZone: 'UTC'});
const shortDate = (value: string) => value.replace(/\bSept\b/g, 'Sep');
const stamp = new Intl.DateTimeFormat('en-IN', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'});
const money = (value: number | null) => value == null ? 'Unknown' : currency.format(value / 100);
const count = (value: number | null) => value == null ? 'Unknown' : integer.format(value);
const businessDay = (value: string) => new Date(value + 'T00:00:00Z');
const range = (from: string | null, to: string | null) => {
    if (!from || !to) return 'Business dates unknown';
    if (from === to) return shortDate(date.format(businessDay(from)));
    return shortDate(date.formatRange(businessDay(from), businessDay(to)).replace(/\s*–\s*/g, '–'));
};
const period = (value: string) => value.length === 4 ? value : value.length === 7
    ? shortDate(month.format(businessDay(value + '-01'))) : shortDate(date.format(businessDay(value)));
const views = [
    ['bills', 'Bills', 'No bills for this period'],
    ['adjustments', 'Adjustments & audit', 'No adjustments for this period'],
    ['collections', 'Collection records', 'No collection records for this period'],
] as const;

function ReportTable({label, headings, children, total}: {
    label: string; headings: string[]; children: ReactNode; total?: ReactNode;
}) {
    return <div className="cloud-table-wrap sales-table-scroll" tabIndex={0} role="region" aria-label={label}>
        <table className="cloud-table sales-table" aria-label={label}>
            <thead><tr>{headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>{children}</tbody>
            {total && <tfoot><tr>{total}</tr></tfoot>}
        </table>
    </div>;
}

function Coverage({report, importedBranches}: {report: SalesReport; importedBranches: Set<string>}) {
    const importedWithoutSync = report.branches.some(branch => !branch.last_contact &&
        (importedBranches.has(branch.id) || branch.coverage_reasons.includes('No POS business data received')));
    const coverage = report.partial ? 'Totals use available records. Some branch data may be missing.'
        : 'Branch coverage was current when this report was read.';
    return <div className="sales-coverage" data-partial={report.partial}>
        <div role="status">
            <strong>{report.partial ? 'Partial' : 'Current'}</strong>{' '}
            {importedWithoutSync ? 'Historical bills were imported for a branch with no recorded POS counter contact.'
                : coverage}
            {!importedWithoutSync && importedBranches.size > 0 && ' This page includes bills from a historical import.'}
        </div>
        <details>
            <summary>View sync details</summary>
            <ul className="sales-sync-list">{report.branches.map(branch => <li key={branch.id}>
                <strong>{branch.name}</strong>
                <p>{range(branch.date_from, branch.date_to)}{branch.timezone && ' · ' + branch.timezone}</p>
                <p>Last business data received · {branch.last_received ? stamp.format(new Date(branch.last_received)) + ' IST' : 'No data received'}</p>
                <p>Last POS counter contact · {branch.last_contact ? stamp.format(new Date(branch.last_contact)) + ' IST' : 'No contact recorded'}</p>
                {branch.coverage_reasons.map(reason => <p key={reason}>{reason}</p>)}
            </li>)}</ul>
        </details>
    </div>;
}

function ShiftClosings({db,branch,userId}: {db:SupabaseClient;branch:SalesReport['branches'][number];userId:string}) {
    const query=useQuery({
        queryKey:['closed-shifts',userId,branch.id,branch.date_from,branch.date_to],
        enabled:!!branch.date_from && !!branch.date_to,
        refetchInterval:30000,
        queryFn:async()=>{
            const {data,error}=await db.rpc('branch_shift_closings',{target_branch:branch.id,start_day:branch.date_from,end_day:branch.date_to});
            if(error||!Array.isArray(data))throw Error('Shift data unavailable');
            return data as Shift[];
        },
    });
    return <section className="sales-panel">
        <h3>{branch.name} &middot; Shift closings</h3>
        <p>Received declarations only. Offline or pending shifts may be missing. Totals are provisional.</p>
        {query.isError||!branch.date_from||!branch.date_to?<p role="alert">Shift data unavailable</p>:
         query.isPending?<p>Loading shifts?</p>:!query.data.length?<p>No closed shifts received for this period.</p>:
         query.data.map(shift=><details key={shift.id}>
            <summary>{shift.businessDate} &middot; Closed {new Date(shift.closed!).toLocaleString('en-IN',{timeZone:branch.timezone||'Asia/Kolkata'})}</summary>
            <ClosedShiftFigures shift={shift}/>
         </details>)}
    </section>;
}

export function OwnerSales({db, restaurant, userId, company = false, supportCode}: {
    company?: boolean; db: SupabaseClient; userId: string; supportCode?: string;
    restaurant: {id: string; name: string; branches: {id: string; name: string}[]};
}) {
    const [filters, setFilters] = useState<SalesFilters>({restaurant: restaurant.id, branch: '', preset: 'Today', from: '', to: '', group: 'day', company});
    const [page, setPage] = useState(0);
    const [view, setView] = useState<Exclude<DetailKind, 'all'>>('bills');
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState('');
    const detailsId = useId();
    const change = (patch: Partial<SalesFilters>) => {
        setFilters(current => ({...current, ...patch}));
        setPage(0);
        setError('');
    };
    const custom = filters.preset === 'Custom dates';
    const valid = !custom || !!filters.from && !!filters.to && filters.from <= filters.to;
    const query = useQuery({
        queryKey: ['owner-sales', userId, filters, page, view],
        queryFn: () => readSales(db, filters, page, 50, undefined, view),
        placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === filters ? previous : undefined,
        enabled: valid,
        refetchInterval: 30000,
        refetchOnWindowFocus: true,
    });
    const report = valid && !query.isError ? query.data : undefined;
    const summary = report?.summary;
    const scopes = report?.branches ?? [];
    const calendars = [...new Set(scopes.filter(b => b.date_from && b.date_to).map(b => range(b.date_from, b.date_to)))];
    const dates = custom && valid ? range(filters.from, filters.to)
        : calendars.length > 1 ? calendars.join(' / ') + ' (varies by branch)'
        : calendars[0] ?? (report ? 'Business dates unknown' : filters.preset);
    const selectedBranch = restaurant.branches.find(branch => branch.id === filters.branch)?.name ?? 'All branches';
    const importedBranches = new Set(report?.details.filter(d => d.kind === 'bill' && d.reason === 'Historical import').map(d => d.branch_id));
    const netAdjustments = summary?.net == null || summary.gross == null || summary.discounts == null
        ? null : summary.net - (summary.gross - summary.discounts);
    const hasBillTotals = summary?.bill_count != null;
    const pageCount = report ? Math.max(1, Math.ceil(report.detailCount / report.pageSize)) : 1;

    async function download() {
        setExporting(true);
        setError('');
        try {
            const {csv, report: exported} = await exportSales(db, filters);
            if (!report || !matchesSalesSnapshot(report, exported)) {
                await query.refetch();
                throw Error('Records or business dates changed. The report has refreshed. Export again.');
            }
            const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'DineDesk-sales.csv';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Export failed');
        } finally {
            setExporting(false);
        }
    }

    return <div className="owner-sales">
        <header className="sales-heading">
            <h1>Sales report</h1>
            <p>{restaurant.name} <span aria-hidden="true">·</span> {selectedBranch} <span aria-hidden="true">·</span> {dates}</p>
            {supportCode && <small>Support code {supportCode}</small>}
        </header>

        <div className="sales-filters" role="group" aria-label="Sales filters">
            <label>Branch<select name="sales-branch" value={filters.branch} onChange={event => change({branch: event.target.value})}>
                <option value="">All branches</option>
                {restaurant.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select></label>
            <label>Date range<select name="sales-dates" value={filters.preset} onChange={event => change({preset: event.target.value})}>
                {['Today', 'Yesterday', 'This month', 'This year', 'Custom dates'].map(preset => <option key={preset}>{preset}</option>)}
            </select></label>
            <label>Group by<select name="sales-group" value={filters.group} onChange={event => change({group: event.target.value as SalesFilters['group']})}>
                <option value="day">Daily</option><option value="month">Monthly</option><option value="year">Yearly</option>
            </select></label>
            {custom && <>
                <label>From<input name="sales-from" type="date" value={filters.from} onChange={event => change({from: event.target.value})}/></label>
                <label>To<input name="sales-to" type="date" value={filters.to} onChange={event => change({to: event.target.value})}/></label>
            </>}
            <div className="row-actions sales-filter-actions">
                <button disabled={!valid || query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={15}/>Refresh</button>
                <button className="primary" disabled={!report || exporting} onClick={() => void download()}><Download size={15}/>{exporting ? 'Exporting…' : 'Export CSV'}</button>
            </div>
        </div>

        {!valid && <p role="alert">Select valid custom dates.</p>}
        {query.isPending && valid && <p role="status">Loading sales report…</p>}
        {query.isError && valid && <p className="error-box" role="alert">Sales report unavailable. {query.error.message}</p>}
        {error && <p role="alert" className="error-box">{error}</p>}

        {report && summary && <>
            <p role="status">{report.partial?'Incomplete cloud data. ':''}Sales reflect received records only. Reconcile against the POS before finalizing.</p>
            {scopes.map(branch=><ShiftClosings key={branch.id} db={db} userId={userId} branch={branch}/>)}
            <dl className="sales-headlines" aria-label="Sales totals">
                <div><dt>Net sales after credits</dt><dd>{money(summary.net)}</dd></div>
                <div><dt>Final billed</dt><dd>{money(summary.billed)}</dd></div>
                <div><dt>Recorded collections</dt><dd>{money(summary.recorded_collections)}</dd></div>
                <div><dt>Bills issued</dt><dd>{count(summary.bill_count)}</dd></div>
            </dl>
            <Coverage report={report} importedBranches={importedBranches}/>

            <div className="sales-breakdowns">
                <section className="sales-panel">
                    <h2>How was the bill total calculated?</h2>
                    <dl className="sales-calculation">
                        <div><dt>Gross sales</dt><dd>{money(summary.gross)}</dd></div>
                        <div><dt>Less discounts</dt><dd>{money(summary.discounts)}</dd></div>
                        {!!netAdjustments && <div><dt>Net adjustments, including credits</dt><dd>{money(netAdjustments)}</dd></div>}
                        <div><dt>Net sales after credits</dt><dd>{money(summary.net)}</dd></div>
                        <div><dt>Tax after credits</dt><dd>{money(summary.tax)}</dd></div>
                        <div><dt>Charges after credits</dt><dd>{money(summary.charges)}</dd></div>
                        <div className="sales-total"><dt>Final billed</dt><dd>{money(summary.billed)}</dd></div>
                    </dl>
                    <dl className="sales-calculation sales-balances">
                        <div><dt>Refunds recorded separately</dt><dd>{money(summary.refunds)}</dd></div>
                        <div><dt>Unpaid on selected bills</dt><dd>{money(summary.unpaid)}</dd></div>
                    </dl>
                    <p className="sales-note">Unpaid reflects the latest payments and credits received for these bills.</p>
                </section>

                <section className="sales-panel">
                    <h2>How did customers pay?</h2>
                    {report.payments.length > 0 ? <ReportTable label="Payment methods" headings={['Method', 'Recorded', 'Refunds', 'Pending, unknown or failed']}
                        total={<><th scope="row">Total</th><td>{money(report.payments.reduce((sum, payment) => sum + payment.recorded, 0))}</td><td>{money(report.payments.reduce((sum, payment) => sum + payment.refunds, 0))}</td>
                            <td>{money(report.payments.reduce((sum, payment) => sum + payment.unconfirmed, 0))}</td></>}>
                        {report.payments.map(payment => <tr key={payment.method}>
                            <th scope="row">{payment.method}{payment.simulated > 0 && <small>Simulation excluded · {money(payment.simulated)}</small>}</th>
                            <td>{money(payment.recorded)}</td><td>{money(payment.refunds)}</td><td>{money(payment.unconfirmed)}</td>
                        </tr>)}
                    </ReportTable> : <p className="sales-note">No payment records available for this period.</p>}
                    <p className="sales-note">Collections follow payment dates, which can differ from bill dates. Bank settlement is unverified.</p>
                </section>
            </div>

            <section className="sales-panel sales-period-panel">
                <h2>{filters.group === 'year' ? 'Yearly' : filters.group === 'month' ? 'Monthly' : 'Daily'} sales</h2>
                {report.businessDays !== undefined && hasBillTotals && <p className="sales-note sales-period-note">Business days with sales or collections · <strong>{count(report.businessDays)}</strong></p>}
                {report.series.length > 0 ? <ReportTable label="Sales by business period" headings={['Business period', 'Bills', 'Net sales', 'Tax', 'Final billed', 'Recorded collections', 'Refunds']}>
                    {report.series.map(row => <tr key={row.period}><th scope="row">{period(row.period)}</th><td>{count(row.bill_count)}</td>
                        <td>{money(row.net)}</td><td>{money(row.tax)}</td><td>{money(row.billed)}</td><td>{money(row.recorded_collections)}</td><td>{money(row.refunds)}</td></tr>)}
                </ReportTable> : <p className="sales-note">No business-period totals available.</p>}
            </section>

            {!filters.branch && <section className="sales-panel">
                <h2>Branch comparison</h2>
                {scopes.length > 0 ? <ReportTable label="Sales by branch" headings={['Branch', 'Coverage', 'Bills', 'Net sales', 'Final billed', 'Recorded collections', 'Refunds', 'Unpaid']}>
                    {scopes.map(branch => <tr key={branch.id}>
                        <th scope="row"><button className="sales-branch-link" onClick={() => change({branch: branch.id})}>{branch.name}</button>
                            {(calendars.length > 1 || !branch.date_from || !branch.date_to) && <small>{range(branch.date_from, branch.date_to)}</small>}</th>
                        <td className="sales-text">{branch.bill_count == null ? 'Unknown' : branch.coverage_reasons.length ? 'Partial' : 'Current'}</td>
                        <td>{count(branch.bill_count)}</td><td>{money(branch.net)}</td><td>{money(branch.billed)}</td>
                        <td>{money(branch.recorded_collections)}</td><td>{money(branch.refunds)}</td><td>{money(branch.unpaid)}</td>
                    </tr>)}
                </ReportTable> : <p className="sales-note">No branch totals available.</p>}
            </section>}

            <section className="sales-panel">
                <h2>Which bills make up the total?</h2>
                <div className="row-actions sales-views" role="group" aria-label="Report detail views">
                    {views.map(([id, label]) => <button key={id} aria-pressed={view === id} aria-controls={detailsId}
                        onClick={() => {setView(id); setPage(0);}}>{label}</button>)}
                </div>
                <div id={detailsId} aria-busy={query.isPlaceholderData}>
                    {query.isPlaceholderData ? <p role="status" className="sales-note">Loading details…</p> : <>
                        {report.details.length ? <>
                            <p className="sales-note">{count(report.detailCount)} {view === 'bills' ? 'bills' : 'records'} · Page {page + 1} of {pageCount}</p>
                            <div className="sales-details">{report.details.map(entry => <details key={entry.branch_id + ':' + entry.kind + ':' + entry.id}>
                                <summary><span><strong>{entry.status==='Bill cancelled'?'Cancelled bill '+entry.bill_id:entry.kind==='kot-cancellation'?'KOT cancellation '+entry.order_id:entry.id}</strong><small>{entry.branch} · {period(entry.business_date)} · {entry.reason === 'Historical import' ? (entry.kind === 'bill' ? 'Imported bill' : 'Imported collection') : entry.kind}</small></span>
                                    <span>{entry.status==='Bill cancelled'?entry.reason?.split(' | ').find(line=>/^(Cancelled by |Staff )/.test(line)):entry.kind === 'bill' ? money(entry.billed) : entry.amount != null ? money(entry.amount) : ''}</span></summary>
                                <div className="sales-entry">
                                    {entry.status==='Bill cancelled'&&entry.reason?.split(' | ').map((line,index)=><div key={index} style={{overflowWrap:'anywhere'}}>{line}</div>)}
                                    <Facts rows={[
                                        ['Bill',entry.bill_id!==entry.id?entry.bill_id:null],['Order',entry.order_id],
                                        ['Record ID',entry.id],['Method',entry.method],['Status',entry.status],['Reason',entry.status==='Bill cancelled'?null:entry.reason],['Quantity',entry.quantity]
                                    ]}/>
                                    {entry.kind==='bill'&&<Facts rows={[
                                        ['Gross',money(entry.gross)],['Discount',money(entry.discount)],['Net',money(entry.net)],
                                        ['Tax',money(entry.tax)],['Charges',money(entry.charges)],['Unpaid',money(entry.unpaid)]
                                    ]}/>}
                                    {entry.kind === 'bill' && entry.reason === 'Historical import' && <ImportedBill db={db} userId={userId} restaurant={restaurant.id} branch={entry.branch_id} bill={entry.id}/>}
                                    {entry.inferred_date && <p>Business date inferred from the original timestamp and received branch settings.</p>}
                                </div>
                            </details>)}</div>
                        </> : <p className="sales-note">{!hasBillTotals && view === 'bills' ? 'Bill records unavailable for this period'
                            : views.find(([id]) => view === id)?.[2]}</p>}
                    </>}
                </div>
                {(page > 0 || pageCount > 1) && <div className="row-actions sales-pagination">
                    <button disabled={page === 0 || query.isFetching} onClick={() => setPage(value => value - 1)}>Previous</button>
                    <button disabled={page + 1 >= pageCount || query.isFetching} onClick={() => setPage(value => value + 1)}>Next</button>
                </div>}
            </section>
        </>}
    </div>;
}
