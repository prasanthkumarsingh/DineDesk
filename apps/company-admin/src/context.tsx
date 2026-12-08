import { createContext, useContext } from 'react';
import type { Command, AdminSnapshot } from './api';
import type { CompanyRole, DemoState } from './model';
export type AdminContextValue = {
    role: CompanyRole;
    data: AdminSnapshot;
    run: (command: Command) => Promise<string>;
    notify: (message: string) => void;
    confirm: (title: string, description: string, command: Command) => void;
    pending: boolean;
};
export const AdminContext = createContext<AdminContextValue>(null!);
export const useAdmin = () => useContext(AdminContext);
