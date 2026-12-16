import {randomUUID} from 'node:crypto';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import {ticketReceiptRows,ticketText} from '../../../packages/printer-adapters/src/index';
import {WindowsQueues,type WindowsPrinter} from '../../../packages/printer-adapters/src/windows';
export class PrintWorker {
 private running=false;
 private requested=false;
 constructor(private store:SQLiteStore,readonly printer:WindowsPrinter=new WindowsQueues()){}
 private update(jobId:string,result:string,extra:Record<string,unknown>={}){const s=this.store.read();this.store.execute({id:randomUUID(),revision:s.revision,type:'print',payload:{jobId,result,internal:true,...extra}});}
 recover(){for(const j of this.store.read().jobs)if(j.status==='submitting')this.update(j.id,'delivery-unknown',{error:'Hub stopped during Windows submission. Outcome unknown. Inspect paper and Windows queue before an audited manual reprint.'});}
 async tick(){
  this.requested=true;
  if(this.running)return;
  this.running=true;
  try{
   do{
    this.requested=false;
    await this.drain();
   }while(this.requested);
  }finally{this.running=false;}
 }
 private async drain(){
  const initial=this.store.read();
  for(const candidate of initial.jobs){
   const state=this.store.read(),job=state.jobs.find(j=>j.id===candidate.id)!;
   if(job.printingMode==='simulation'&&job.status==='queued'){this.update(job.id,'simulated',{error:'Simulation only. No Windows job submitted.'});continue;}
   if(job.printingMode!=='physical'||state.settings.printingMode!=='physical'||!['queued','failed'].includes(job.status)||job.nextAttempt&&Date.parse(job.nextAttempt)>Date.now())continue;
   const ticket=state.tickets.find(t=>t.id===job.ticketId)!;
   // Keep the selected queue pinned after an attempt. Changing settings never reroutes a pending copy silently.
   const queue=job.printer||(job.copy==='KITCHEN'?(state.settings.printerRoutes?.[ticket.station]?.kitchen||state.settings.kitchenPrinter):(state.settings.printerRoutes?.[ticket.station]?.counter||state.settings.counterPrinter));
   this.update(job.id,'submitting',{printer:queue});
   let result;
   try{if(!queue)result={status:'failed',error:'No '+job.copy+' queue saved. Select a Windows printer in Printer Settings.'};else result=await this.printer.submit(queue,ticketText(ticket,job,state.settings.timezone),ticket.number+' '+job.copy+' '+job.id,ticketReceiptRows(ticket,job,state.settings.timezone),job.copy);}
   catch(error){result={status:'delivery-unknown',error:String(error)+' Outcome unknown; inspect Windows queue and paper before manual reprint.'};}
   this.update(job.id,result.status,{error:result.error,nextAttempt:result.status==='failed'?new Date(Date.now()+15000).toISOString():undefined});
  }
 }
 async idle(){while(this.running)await new Promise(resolve=>setTimeout(resolve,25));}
}
