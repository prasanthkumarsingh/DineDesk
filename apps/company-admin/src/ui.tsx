import { useEffect, useState, type ReactNode } from 'react';
import { useForm, type DefaultValues } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Dialog } from '../../../packages/ui/src/index';
export { Dialog };
export function Badge({ children }: {
    children: ReactNode;
}) { return <span className={`badge ${String(children).toLowerCase().replaceAll(' ', '-')}`}>{children}</span>; }
export function Empty({ children = 'No records match your filters.' }: {
    children?: ReactNode;
}) { return <div className="empty">{children}</div>; }
export function Section({ title, description, action, children }: {
    title: string;
    description?: string;
    action?: ReactNode;
    children: ReactNode;
}) { return <section className="panel"><div className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>{children}</section>; }
export type Field = {
    name: string;
    label: string;
    type?: 'text' | 'email' | 'number' | 'date' | 'textarea' | 'select';
    options?: {
        value: string;
        label: string;
    }[];
    defaultValue?: string | number;
    hint?: string;
};
export function FieldsForm({ fields, schema, onSubmit, submit = 'Save simulation', initial = {}, busy = false, onDirty }: {
    fields: Field[];
    schema: z.ZodType<any>;
    onSubmit: (data: any) => Promise<unknown>;
    submit?: string;
    initial?: Record<string, unknown>;
    busy?: boolean;
    onDirty?: (dirty: boolean) => void;
}) {
    const { register, handleSubmit, formState: { errors, isSubmitting, isDirty } } = useForm<Record<string, unknown>>({ resolver: zodResolver(schema as z.ZodObject<any>) as any, defaultValues: initial as DefaultValues<Record<string, unknown>> });
    const [error, setError] = useState('');
    useEffect(() => { onDirty?.(isDirty); }, [isDirty, onDirty]);
    useEffect(() => { if (!isDirty)
        return; const prevent = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent); }, [isDirty]);
    return <form onSubmit={handleSubmit(async (data) => { setError(''); try {
        await onSubmit(data);
    }
    catch (e) {
        setError(e instanceof Error ? e.message : 'Request failed');
    } })} className="fields-form" noValidate><div className="form-grid">{fields.map(f => <label className={f.type === 'textarea' ? 'wide' : ''} key={f.name}><span>{f.label}</span>{f.type === 'select' ? <select {...register(f.name)} defaultValue={f.defaultValue}>{f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select> : f.type === 'textarea' ? <textarea rows={3} {...register(f.name)}/> : <input type={f.type || 'text'} {...register(f.name, { valueAsNumber: f.type === 'number' })} defaultValue={f.defaultValue} aria-invalid={!!errors[f.name]} aria-describedby={errors[f.name] ? `${f.name}-error` : undefined}/>}{f.hint && <small>{f.hint}</small>}{errors[f.name] && <small className="error-text" id={`${f.name}-error`}>{String(errors[f.name]?.message)}</small>}</label>)}</div>{error && <p role="alert" className="error-box">{error}</p>}<div className="form-footer"><small>Demo only · fictional records</small><button className="primary" disabled={busy || isSubmitting}>{isSubmitting ? 'Saving…' : submit}</button></div></form>;
}
export function Table({ headers, children }: {
    headers: string[];
    children: ReactNode;
}) { return <div className="table-wrap"><table><thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>; }
export const date = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
export const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
