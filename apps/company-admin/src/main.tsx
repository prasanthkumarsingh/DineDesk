import React from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter, Routes, Route} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {CloudDashboard, OwnerPortal, RecoveryPage, isRecoveryPage} from './cloud';
import './style.css';

const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false, staleTime: 15000, refetchOnWindowFocus: false}},
});

createRoot(document.getElementById('root')!).render(
    <React.StrictMode><QueryClientProvider client={queryClient}>
        {isRecoveryPage ? <RecoveryPage/> : <HashRouter><Routes>
            <Route path="/owner/*" element={<OwnerPortal/>}/>
            <Route path="*" element={<CloudDashboard/>}/>
        </Routes></HashRouter>}
    </QueryClientProvider></React.StrictMode>,
);
