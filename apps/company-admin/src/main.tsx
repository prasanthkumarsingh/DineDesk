import { networkFailure } from './cloud-network';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter, Routes, Route} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {CloudDashboard, OwnerPortal, RecoveryPage, isRecoveryPage} from './cloud';
import './style.css';

const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: (failures, error) => failures < 2 && networkFailure(error), staleTime: 15000, refetchOnWindowFocus: false}},
});

const mode = import.meta.env.MODE;
if (!isRecoveryPage && !window.location.hash && mode !== 'development') {
    const {pathname, search} = window.location;
    const route = mode === 'owner' && !pathname.startsWith('/owner') ? '/owner' + pathname : pathname;
    window.history.replaceState(null, '', '/#' + route + search);
}

createRoot(document.getElementById('root')!).render(
    <React.StrictMode><QueryClientProvider client={queryClient}>
        {isRecoveryPage ? <RecoveryPage/> : <HashRouter><Routes>
            {mode !== 'admin' && <Route path="/owner/*" element={<OwnerPortal/>}/>}
            <Route path="*" element={mode === 'owner' ? <OwnerPortal/> : <CloudDashboard/>}/>
        </Routes></HashRouter>}
    </QueryClientProvider></React.StrictMode>,
);
