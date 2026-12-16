import {useState} from 'react';
import {useMutation, useQuery} from '@tanstack/react-query';
import {stamp} from './Operations';

type Details = {
    device: string | null; activated: string; approval: string | null;
    contact: string; synced: string; pending: number | null; invalid: number | null; complete: boolean | null;
    history: {id:string; occurred_at:string; action:string; reason:string; actor_id:string; device_id:string}[];
};
type Props = {
    restaurant:string; branch:string; active:boolean;
    rpc:<T>(name:string,args:Record<string,unknown>)=>Promise<T>;
    refresh:()=>Promise<unknown>;
};

export function ActivationManagement({restaurant,branch,active,rpc,refresh}:Props) {
    const scope = {target_restaurant:restaurant,target_branch:branch};
    const details = useQuery({
        queryKey:['cloud','activation',restaurant,branch,active], refetchInterval:10000,
        queryFn:()=>rpc<Details>('company_pos_details',scope),
    });
    const data = details.data;
    if (details.isError || !data) return <p role="status">{details.isPending ? 'Loading activation...' :
        'Activation history unavailable. Check your connection and the cloud recovery migration.'}</p>;
    return <>
        {active && data.device && <Device key={data.device} data={data} submit={async args=>{
            try {
                const result = await rpc<{released:boolean}>('company_pos_release',{...scope,...args,expected_device:data.device});
                if (result.released !== args.accept_loss) throw new Error('Release could not be confirmed.');
            } finally { await Promise.all([details.refetch(),refresh()]); }
        }}/>}
        <details className="pos-history"><summary>View activation history</summary>
            {data.history.length===0 && <p>No recorded activity.</p>}
            {data.history.map(item=><p key={item.id}><strong>{item.action}</strong> / {stamp(item.occurred_at)}<br/>
                Admin {item.actor_id || 'unknown'}{item.device_id && <> / Device {item.device_id}</>}
                {item.reason && <><br/>{item.reason}</>}</p>)}
        </details>
    </>;
}

function Device({data,submit}:{data:Details;submit:(args:Record<string,unknown>)=>Promise<void>}) {
    const [operation,choose] = useState<'release'|'replace'>();
    const [lost,setLost] = useState(false);
    const request = useMutation({mutationFn:submit,onSuccess:()=>{choose(undefined);setLost(false);}});
    const authorized = data.approval && Date.parse(data.approval)>Date.now();
    return <div className="pos-device">
        <dl>
            <div><dt>Device ID</dt><dd>{data.device}</dd></div>
            <div><dt>Activated</dt><dd>{stamp(data.activated)}</dd></div>
            <div><dt>Last synchronization</dt><dd>{stamp(data.synced)}</dd></div>
            <div><dt>Last hub contact</dt><dd>{stamp(data.contact)}</dd></div>
            <div><dt>Last reported delivery</dt><dd>{data.pending==null ? 'Unknown' :
                data.pending+' pending / '+(data.invalid ?? 'unknown')+' rejected'+(data.complete?'':' / backfill incomplete')}</dd></div>
        </dl>
        {authorized && <p role="status">Authorized until {stamp(data.approval)}. On the assigned PC, uninstall and select Remove local data. The assignment remains active until release succeeds.</p>}
        {!operation ? <div className="row-actions">
            <button onClick={()=>choose('release')}>Release POS</button>
            <button onClick={()=>choose('replace')}>Replace primary PC</button>
        </div> : <form onSubmit={event=>{
            event.preventDefault();
            const form=new FormData(event.currentTarget);
            request.mutate({operation,reason:String(form.get('reason')).trim(),confirmed:form.has('confirm'),accept_loss:lost && form.has('risk')});
        }}>
            <h4>{operation==='replace'?'Replace primary PC':'Release POS'}</h4>
            <fieldset disabled={request.isPending}>
                <label><input type="radio" checked={!lost} onChange={()=>setLost(false)}/> PC available</label>
                <label><input type="radio" checked={lost} onChange={()=>setLost(true)}/> Lost, damaged or unavailable</label>
                {lost ? <div className="pos-risk" role="alert">
                    <strong>This immediately revokes cloud access.</strong> Offline sales, payments and open work may be lost.
                    The old PC can still operate offline. Stop its use and reconcile any backup before resuming sales.
                    <label><input type="checkbox" name="risk" required/> I accept the risk of unsynchronized data.</label>
                </div> : <p>Close orders and shifts and resolve payments. Within 30 minutes, uninstall on the assigned PC and select Remove local data. The hub checks synchronization and verifies a backup before release.</p>}
                {operation==='replace' && <p>After release, generate a one-time code here for the new PC.</p>}
                <label>Reason<input name="reason" type="text" required minLength={3} maxLength={500} pattern=".*\S.*"/></label>
                <label key={String(lost)}><input type="checkbox" name="confirm" required/> I confirm {lost?'immediate release':'release authorization'} for this device.</label>
                <div className="row-actions">
                    <button type="submit" className="primary">{lost?'Revoke access and release':'Authorize release'}</button>
                    <button type="button" onClick={()=>{choose(undefined);setLost(false);request.reset();}}>Cancel</button>
                </div>
            </fieldset>
            {request.isError && <p role="alert">{request.error.message}</p>}
        </form>}
    </div>;
}
