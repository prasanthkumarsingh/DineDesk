import {useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {RequestState} from './Operations';
import {officeTemplate, readOfficeFile, type ImportIssue, type ImportTables} from './historical-office';
import type {Rpc} from './operations-model';
import './historical-sales.css';

type Target = {restaurantId: string; restaurant: string; branchId: string; branch: string};
type Preview = {
    branch: string; from: string; to: string; days: number; menuItems: number; orders: number; bills: number;
    net: number; tax: number; total: number; collected: number;
    payments: {method: string; amount: number}[];
    menu: {id: string; name: string}[];
    confirmation?: string; alreadyImported?: boolean; importId?: string; importedAt?: string;
};
type Response = Preview | {errors: ImportIssue[]};
const currency = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});

function download(format: 'xlsx' | 'docx', sample = false) {
    const blob = new Blob([new Uint8Array(officeTemplate(format, sample))], {type: format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dinedesk-historical-sales-' + (sample ? 'sample' : 'template') + '.' + format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function HistoricalSales({rpc, userId}: {rpc: Rpc; userId: string}) {
    const queryClient = useQueryClient();
    const targets = useQuery({queryKey: ['historical-sales-targets', userId],
        queryFn: () => rpc<Target[]>('historical_sales_targets')});
    const [restaurant, setRestaurant] = useState('');
    const [branch, setBranch] = useState('');
    const [file, setFile] = useState<File>();
    const [review, setReview] = useState<{preview: Preview; tables: ImportTables}>();
    const [errors, setErrors] = useState<ImportIssue[]>([]);
    const [failure, setFailure] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState(false);
    const restaurants = new Map(targets.data?.map(t => [t.restaurantId, t.restaurant]));
    const branches = targets.data?.filter(t => t.restaurantId === restaurant) ?? [];
    const selected = branches.find(t => t.branchId === branch);

    function clearPreview() {
        setReview(undefined);
        setErrors([]);
        setFailure('');
        setConfirmed(false);
    }

    async function submit(save: boolean) {
        if (!selected || !file || busy || (save && (!confirmed || !review?.preview.confirmation))) return;
        setBusy(true);
        if (!save) clearPreview();
        else { setErrors([]); setFailure(''); }
        try {
            const parsed = save && review ? {tables: review.tables, errors: []} : await readOfficeFile(file);
            if (parsed.errors.length) { setErrors(parsed.errors); return; }
            const response = await rpc<Response>('historical_sales_import', {
                target_restaurant: selected.restaurantId,
                target_branch: selected.branchId,
                tables: parsed.tables,
                confirmation: save ? review?.preview.confirmation : null,
            });
            if ('errors' in response) {
                setReview(undefined);
                setConfirmed(false);
                setErrors(response.errors);
                return;
            }
            setReview({preview: response, tables: parsed.tables});
            setConfirmed(false);
            if (save) void queryClient.invalidateQueries({queryKey: ['owner-sales']});
        } catch (error) {
            setFailure(error instanceof Error ? error.message : 'Unable to process the import.');
        } finally {
            setBusy(false);
        }
    }

    return <section className="historical-sales">
        <h2>Import historical sales</h2>
        <p>Choose a restaurant and branch, then upload an Excel workbook or a Word document with the same labeled tables. Keep the template headers and use rupees for amounts. The optional Daily table cross-checks orders, bills and payments.</p>
        <div className="historical-actions">
            <button type="button" className="secondary" onClick={() => download('xlsx')}>Excel template</button>
            <button type="button" className="secondary" onClick={() => download('xlsx', true)}>Excel sample</button>
            <button type="button" className="secondary" onClick={() => download('docx')}>Word template</button>
            <button type="button" className="secondary" onClick={() => download('docx', true)}>Word sample</button>
        </div>
        <RequestState query={targets} label="import permissions"/>
        {targets.isSuccess && !restaurants.size && <p role="status">Your account has no branches authorized for historical sales imports.</p>}
        {!!restaurants.size && <form onSubmit={event => { event.preventDefault(); void submit(false); }}>
            <fieldset disabled={busy}>
                <label>Restaurant<select required value={restaurant} onChange={event => {
                    setRestaurant(event.target.value); setBranch(''); clearPreview();
                }}>
                    <option value="">Select a restaurant</option>
                    {Array.from(restaurants, ([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select></label>
                <label>Branch<select required value={branch} disabled={!restaurant} onChange={event => {
                    setBranch(event.target.value); clearPreview();
                }}>
                    <option value="">Select a branch</option>
                    {branches.map(b => <option key={b.branchId} value={b.branchId}>{b.branch}</option>)}
                </select></label>
                <label>Historical sales file<input required type="file" accept=".xlsx,.docx" onChange={event => {
                    setFile(event.target.files?.[0]); clearPreview();
                }}/></label>
                <button className="primary" disabled={!selected || !file}>Preview import</button>
            </fieldset>
        </form>}
        {busy && <p role="status">Processing historical sales…</p>}
        {failure && <p className="error-box" role="alert">{failure}</p>}
        {!!errors.length && <div className="error-box" role="alert">
            <h3>Fix these issues before importing</h3>
            {errors.length >= 100 && <p>Showing the first 100 issues. Preview again after making corrections.</p>}
            <ul>{errors.map((error, i) => <li key={i}>{error.section}, row {error.row}, {error.field} — {error.message}</li>)}</ul>
        </div>}
        {selected && review && <ImportPreview preview={review.preview} target={selected} confirmed={confirmed}
            setConfirmed={setConfirmed} busy={busy} save={() => void submit(true)}/>}
    </section>;
}

function ImportPreview({preview, target, confirmed, setConfirmed, busy, save}: {
    preview: Preview; target: Target; confirmed: boolean; setConfirmed: (value: boolean) => void;
    busy: boolean; save: () => void;
}) {
    return <section className="historical-preview">
        <h3>{preview.alreadyImported ? 'Already imported' : preview.importId ? 'Import saved' : 'Import preview'}</h3>
        <p>{target.restaurant} / {target.branch} · {preview.from} through {preview.to}</p>
        <dl>
            <dt>Business days</dt><dd>{preview.days}</dd>
            <dt>Historical menu items</dt><dd>{preview.menuItems}</dd>
            <dt>Orders</dt><dd>{preview.orders}</dd>
            <dt>Bills</dt><dd>{preview.bills}</dd>
            <dt>Net sales</dt><dd>{currency.format(preview.net)}</dd>
            <dt>Tax</dt><dd>{currency.format(preview.tax)}</dd>
            <dt>Bill total</dt><dd>{currency.format(preview.total)}</dd>
            <dt>Collected</dt><dd>{currency.format(preview.collected)}</dd>
        </dl>
        <h4>Payments by method</h4>
        <dl>{preview.payments.map(p => <div key={p.method}><dt>{p.method}</dt><dd>{currency.format(p.amount)}</dd></div>)}</dl>
        <details><summary>Historical menu items ({preview.menuItems})</summary>
            <ul>{preview.menu.map(item => <li key={item.id}>{item.name} ({item.id})</li>)}</ul>
        </details>
        {preview.importId && <p role="status">Import reference {preview.importId} · {new Date(preview.importedAt!).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata'})} IST</p>}
        {preview.confirmation && <div className="historical-confirm">
            <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)}/>
                I confirm these sales should be imported into {target.branch}.</label>
            <button type="button" className="primary" disabled={!confirmed || busy} onClick={save}>Confirm and import</button>
        </div>}
    </section>;
}
