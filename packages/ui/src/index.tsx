import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {cva} from 'class-variance-authority';
import {clsx,type ClassValue} from 'clsx';
import {twMerge} from 'tailwind-merge';
import {X} from 'lucide-react';
export function cn(...inputs:ClassValue[]){return twMerge(clsx(inputs));}
const variants=cva('button',{variants:{variant:{default:'primary',secondary:'secondary',ghost:'ghost',destructive:'danger'}},defaultVariants:{variant:'default'}});
export function Button({className,variant,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'default'|'secondary'|'ghost'|'destructive'}){return <button className={cn(variants({variant}),className)} {...props}/>;}
export function Dialog({open,onClose,title,children}:{open:boolean;onClose:()=>void;title:string;children:React.ReactNode}){return <DialogPrimitive.Root open={open} onOpenChange={v=>!v&&onClose()}><DialogPrimitive.Portal><DialogPrimitive.Overlay className="dialog-overlay"/><DialogPrimitive.Content className="dialog-content" aria-describedby={undefined}><DialogPrimitive.Title>{title}</DialogPrimitive.Title><DialogPrimitive.Close className="dialog-close" aria-label="Close dialog"><X size={20}/></DialogPrimitive.Close>{children}</DialogPrimitive.Content></DialogPrimitive.Portal></DialogPrimitive.Root>;}
