import {expect,it} from 'vitest';
import {unzipSync,strFromU8} from 'fflate';
import {seed} from '../packages/domain/src/seed';
import {businessDate} from '../packages/domain/src/reports';
import {reportSheets} from '../apps/pos-desktop/src/reportData';
import {historicalSheets,workbookHistory} from '../apps/pos-desktop/src/workbookHistory';
import type {ImportTables} from '../apps/company-admin/src/historical-office';
import {workbook} from '../apps/pos-desktop/src/reportWorkbook';

it('separates invoice discounts and tips and excludes void bills',()=>{
 const s=seed(),i=s.invoices[0],d=businessDate(i.time,s.settings);
 i.payments[0].amount-=500;
 i.payments[0].tip=100;
 i.credits=[{id:'credit',time:i.time,net:500,tax:0,charges:0,settlementDiscount:true,lines:[],reason:'Settlement discount',staff:'Test'}];
 s.invoices.push({...i,id:'void',status:'void'});
 const [sales,payments]=reportSheets(s,'sales',d,d,'00:00','23:59');
 expect(sales.rows).toHaveLength(1);
 expect(sales.rows[0]).toMatchObject({Discount:500,Billed:29425,Due:0,Tip:100});
 expect(payments.rows[0]).toMatchObject({Applied:29425,Tip:100,Collected:29525});
});
it('groups identical item codes and respects time boundaries',()=>{
 const s=seed(),i=s.invoices[0];
 i.time='2026-12-14T07:00:00Z';s.settings.timezone='Asia/Kolkata';
 s.invoices.push({...i,id:'second'});
 const items=(a:string,b:string)=>reportSheets(s,'item','2026-12-14','2026-12-14',a,b)[0].rows;
 expect(items('12:30','12:30')[0]).toMatchObject({Qty:2,Net:57000});
 expect(items('12:31','23:59')).toHaveLength(0);
});
it('exports numeric cells and literal text without spreadsheet formulas',()=>{
 const xml=unzipSync(workbook([{name:'Items',rows:[['=SUM(A1)','Tea & coffee',42.75]]}]));
 const sheet=strFromU8(xml['xl/worksheets/sheet1.xml']);
 expect(sheet).toContain('<v>42.75</v>');
 expect(sheet).toContain('Tea &amp; coffee');
 expect(sheet).not.toContain('<f>');
});


function historicalFixture():ImportTables{
 const row=(fields:Record<string,string>)=>({fields,row:2});
 return {
  Menu:[row({item_id:'tea',category:'Drinks'})],
  Orders:[row({order_id:'O',status:'Closed',business_date:'2026-09-30',opened_at_local:'2026-09-30 23:30',operator_code:'A',channel:'Takeaway',table_code:''})],
  Lines:[row({line_id:'L',order_id:'O',item_id:'tea',item_name_at_sale:'Tea',qty:'2',unit_price_inr:'50',line_total_inr:'100'})],
  Bills:[row({bill_id:'I',order_id:'O',status:'Paid',business_date:'2026-09-30',issued_at_local:'2026-10-01 00:01',subtotal_inr:'100',discount_inr:'5',net_sales_inr:'95',tax_inr:'4.75',bill_total_inr:'99.75'})],
  Payments:['50','49.75'].map((amount_inr,i)=>row({payment_id:'P'+i,bill_id:'I',method:i?'Cash':'UPI',paid_at_local:'2026-10-01 00:02',amount_inr}))
 };
}
it('keeps historical issue business dates separate from payment dates and preserves split amounts',()=>{
 const history=workbookHistory(historicalFixture());
 const september=historicalSheets(history,'sales','2026-09-01','2026-09-30','23:00','01:00');
 expect(september[0].rows).toMatchObject([{Date:'2026-09-30',Gross:10000,Discount:500,Tax:475,Billed:9975}]);
 expect(september[1].rows).toHaveLength(0);
 const october=historicalSheets(history,'counter','2026-10-01','2026-10-31','00:00','23:59');
 expect(october[0].rows).toMatchObject([{Method:'UPI',Collected:5000},{Method:'Cash',Collected:4975}]);
 expect(history.details.get('I')?.lines).toHaveLength(1);
});
it('rejects duplicate bills, inconsistent payments and missing order references before displaying any history',()=>{
 const fixture=historicalFixture();
 fixture.Bills!.push(fixture.Bills![0]);
 expect(()=>workbookHistory(fixture)).toThrow(/duplicate/);
 fixture.Bills!.pop();
 fixture.Payments![0].fields.amount_inr='51';
 expect(()=>workbookHistory(fixture)).toThrow(/reconcile/);
 fixture.Lines![0].fields.order_id='missing';
 expect(()=>workbookHistory(fixture)).toThrow(/unknown order/);
});
