import {DietMark} from '../../../packages/ui/src/DietMark';
import {foodTypes} from './menu-diet';
import {useMemo, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {RequestState} from './Operations';
import {readOfficeFile, setupColumns, type ImportIssue, type ImportTables} from './historical-office';
import type {Rpc} from './operations-model';

type Target = {restaurantId: string; restaurant: string; branchId: string; branch: string; setupAllowed?: boolean; historyAllowed: boolean};
type Change = {section: string; row: number; code: string; label: string; action: 'added' | 'updated' | 'unchanged' | 'rejected'};
type Review = {
    changes: Change[];
    errors: ImportIssue[];
    history?: {from: string; to: string; days: number; bills: number; net: number; tax: number; collected: number; importId?: string};
    historyCounts?: Record<string, {added: number; unchanged: number}>;
    confirmation?: string;
    saved?: boolean;
    fingerprint?: string;
    policyVersion?: number;
    floorVersion?: number;
};
const currency = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});
const actions = ['added', 'updated', 'unchanged', 'rejected'] as const;

export function BranchWorkbook({rpc, userId}: {rpc: Rpc; userId: string}) {
    const queryClient = useQueryClient();
    const targets = useQuery({queryKey: ['branch-workbook-targets', userId],
        queryFn: () => rpc<Target[]>('branch_workbook_targets')});
    const [restaurant, setRestaurant] = useState('');
    const [branch, setBranch] = useState('');
    const [fullWorkbook, setFullWorkbook] = useState(false);
    const [file, setFile] = useState<File>();
    const [tables, setTables] = useState<ImportTables>();
    const [review, setReview] = useState<Review>();
    const [failure, setFailure] = useState('');
    const [busy, setBusy] = useState(false);
    const restaurants = new Map(targets.data?.map(target => [target.restaurantId, target.restaurant]));
    const branches = targets.data?.filter(target => target.restaurantId === restaurant) ?? [];
    const selected = branches.find(target => target.branchId === branch);
    const proposedRows = useMemo(() => new Map((Object.keys(setupColumns) as (keyof typeof setupColumns)[])
        .flatMap(sheet => (tables?.[sheet] ?? []).map(row => [sheet + '/' + row.row, row.fields] as const))), [tables]);
    const delivery = useQuery({
        queryKey: ['branch-workbook-status', userId, restaurant, branch, review?.fingerprint],
        enabled: !!review?.saved && !!(review.policyVersion || review.floorVersion),
        queryFn: () => rpc<{applied: boolean; error: string}>('branch_workbook_status', {
            target_restaurant: restaurant, target_branch: branch,
            fingerprint: review?.fingerprint,
        }),
        refetchInterval: query => query.state.data?.applied ? false : 5000,
    });

    function changeDestination(id: string, branchId: string) {
        setFullWorkbook(false);
        setRestaurant(id);
        setBranch(branchId);
        setFile(undefined);
        setTables(undefined);
        reset();
    }

    function reset() {
        setReview(undefined);
        setFailure('');
    }

    async function submit(save: boolean) {
        if (!selected || busy || !file || (save && !review?.confirmation)) return;
        if (fullWorkbook && !selected.setupAllowed) {
            setFailure('Branch setup access changed. Select the branch again.');
            return;
        }
        setBusy(true);
        setFailure('');
        if (!save) setReview(undefined);
        try {
            let payload = tables;
            if (!payload) {
                const parsed = await readOfficeFile(file, fullWorkbook ? true : 'menu');
                if (parsed.errors.length) {
                    setReview({changes: [], errors: parsed.errors});
                    return;
                }
                payload = parsed.tables;
                setTables(payload);
            }
            const result = await rpc<Review>('import_branch_workbook', {
                target_restaurant: restaurant, target_branch: branch,
                tables: payload, confirmation: save ? review?.confirmation : null,
            });
            setReview(result);
            if (result.saved) void queryClient.invalidateQueries({queryKey: ['owner-sales']});
        } catch (error) {
            setFailure(error instanceof Error ? error.message : 'Unable to process the branch workbook.');
        } finally {
            setBusy(false);
        }
    }

    return <section className="historical-sales branch-workbook">
        <div className="import-heading">
            <h2>Menu and branch setup</h2>
            <button type="button" disabled={busy || targets.isFetching} onClick={() => void targets.refetch()}>
                {targets.isFetching ? 'Refreshing...' : 'Refresh restaurants'}
            </button>
        </div>
        <p>List each category once in Categories. In Menu Setup, enter one dish per row, price in rupees and Yes or No under available. Choose Veg, Non-Veg or Egg under food_type. Leave it blank to preserve an existing diet.</p>
        <div className="historical-actions">
            <a href={import.meta.env.BASE_URL + 'workbooks/DineDesk_Branch_Template.xlsx'} download>Blank Excel template</a>
            <a href={import.meta.env.BASE_URL + 'workbooks/DineDesk_Branch_Six_Months.xlsx'} download>Six-month test workbook</a>
        </div>
        <RequestState query={targets} label="branch workbook permissions"/>
        {targets.isSuccess && !restaurants.size && <p role="status">No branches available. Check your company admin access or create a branch, then refresh.</p>}
        {!!restaurants.size && <form onSubmit={event => {event.preventDefault(); void submit(false);}}>
            <fieldset disabled={busy}>
                <label>Restaurant<select required value={restaurant} onChange={event => {
                    const id = event.target.value;
                    const matches = targets.data?.filter(t => t.restaurantId === id);
                    changeDestination(id, matches?.length === 1 ? matches[0].branchId : '');
                }}>
                    <option value="">Select a restaurant ({restaurants.size})</option>
                    {Array.from(restaurants, ([id, name]) => <option key={id} value={id}>{name}{[...restaurants.values()].filter(n => n === name).length > 1 && ' - ' + id.slice(-8)}</option>)}
                </select></label>
                <label>Branch<select required value={branch} disabled={!restaurant} onChange={event => {
                    changeDestination(restaurant, event.target.value);
                }}>
                    <option value="">Select a branch</option>
                    {branches.map(target => <option key={target.branchId} value={target.branchId}>
                        {target.branch}{branches.some(b => b.branch === target.branch && b.branchId !== target.branchId) && ' - ' + target.branchId.slice(-8)}
                    </option>)}
                </select></label>
                <label>Excel workbook (.xlsx)<input key={restaurant + branch} disabled={!selected} required type="file" accept=".xlsx" onChange={event => {
                    setFile(event.target.files?.[0]); setTables(undefined); reset();
                }}/></label>
                <button className="primary" disabled={!selected || !file}>Preview workbook</button>
                {selected?.setupAllowed && <label style={{gridColumn: '1 / -1'}}>Import type
                    <select name="workbook-scope" value={fullWorkbook ? 'full' : 'menu'} onChange={event => {
                        setFullWorkbook(event.target.value === 'full');
                        setTables(undefined);
                        reset();
                    }}>
                        <option value="menu">Menu only</option>
                        <option value="full">Full branch workbook (includes setup and any sales sheets)</option>
                    </select>
                </label>}
            </fieldset>
        </form>}
        {selected && !fullWorkbook ? <p role="status">Menu only for {selected.restaurant} / {selected.branch}. Only Categories and Menu Setup will be imported. Branch details, floor layouts and sales sheets are skipped.</p> : selected && !selected.historyAllowed && <p>This branch is authorized for setup imports. Historical sales require a separate grant.</p>}
        {busy && <p role="status">Processing branch workbook…</p>}
        {failure && <p className="error-box" role="alert">{failure}</p>}
        {review && selected && <section className="historical-preview">
            <h3>{review.saved ? 'Branch workbook saved' : 'Branch workbook preview'}</h3>
            <p>{selected.restaurant} / {selected.branch}</p>
            {!!review.changes.length && <>
                <h4>{fullWorkbook ? 'Branch setup' : 'Menu only'}</h4>
                <p>{!review.saved && 'Proposed changes (including categories): '}{actions.map(action => review.changes.filter(change => change.action === action).length + ' ' + action).join(' · ')}</p>
                <details><summary>Setup rows</summary>
                    <div className="cloud-table-wrap"><table><thead><tr><th>Sheet</th><th>Row</th><th>Code</th><th>Name</th><th>Workbook values</th><th>Result</th></tr></thead>
                    <tbody>{review.changes.map((change, index) => <tr key={index}>
                        <td>{change.section}</td><td>{change.row}</td><td>{change.code}</td>
                        <td>{change.label}</td><td>{describeRow(change, proposedRows.get(change.section + '/' + change.row))}</td>
                        <td>{change.action}</td>
                    </tr>)}</tbody></table></div>
                </details>
            </>}
            {review.history && <>
                <h4>Historical sales</h4>
                <p>{review.history.from} through {review.history.to}</p>
                <dl>
                    <dt>Business days</dt><dd>{review.history.days}</dd>
                    <dt>Bills</dt><dd>{review.history.bills}</dd>
                    <dt>Net sales</dt><dd>{currency.format(review.history.net)}</dd>
                    <dt>Tax</dt><dd>{currency.format(review.history.tax)}</dd>
                    <dt>Collected</dt><dd>{currency.format(review.history.collected)}</dd>
                </dl>
                {review.historyCounts && <ul>{Object.entries(review.historyCounts).map(([sheet, counts]) =>
                    <li key={sheet}>{sheet} · {counts.added} added · {counts.unchanged} unchanged</li>)}</ul>}
                {review.history.importId && <p>Historical import reference {review.history.importId}</p>}
            </>}
            {!!review.errors.length && <div className="error-box" role="alert">
                <h4>Preview only. Resolve these errors before saving.</h4>
                <ul>{review.errors.map((issue, index) =>
                    <li key={index}>{issue.section}, row {issue.row}, {issue.field} — {issue.message}</li>)}</ul>
            </div>}
            {review.confirmation && <button type="button" className="primary" disabled={busy} onClick={() => void submit(true)}>
                Confirm import into {selected.restaurant} / {selected.branch}
            </button>}
            {review.saved && !!(review.policyVersion || review.floorVersion) && <p role="status">
                {delivery.data?.applied ? 'Applied at counter' : 'Waiting for counter'}
                {!!delivery.data?.error && ' · ' + delivery.data.error}
            </p>}
        </section>}
    </section>;
}

function describeRow(change: Change, fields?: Record<string, string>) {
    if (!fields) return '';
    if (change.section === 'Tables') return fields.section + ' · ' + fields.seats + ' seats';
    if (change.section === 'Menu Setup') {
        const price = fields.price_inr !== '' && Number.isFinite(Number(fields.price_inr))
            ? currency.format(Number(fields.price_inr)) : fields.price_inr;
        const diet = foodTypes.find(type => type === fields.food_type);
        return <>{diet && <><DietMark diet={diet}/> </>}{[fields.category, fields.food_type, price, fields.available && 'Available: ' + fields.available].filter(Boolean).join(' · ')}</>;
    }
    return '';
}
