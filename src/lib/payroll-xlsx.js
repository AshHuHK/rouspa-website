import { saveDownload } from './native-platform.js';

export async function exportPayrollXlsx({rows,from,to,rule,rates=[],tiers=[],profiles=[]}){
 const notice=rule?.calculation_engine==='notice_v1';
 const module=await import('exceljs');
 const ExcelJS=module.default||module;
 const workbook=new ExcelJS.Workbook();
 workbook.creator='ROU SPA';workbook.created=new Date();workbook.modified=new Date();workbook.properties={date1904:false};
 const sheet=workbook.addWorksheet('薪資明細',{views:[{state:'frozen',ySplit:2}]});
 const headers=['員工','任職狀態','離職日','職稱','聘僱類型','薪酬基準','出勤分鐘','完成堂數','已結帳堂數','待結帳堂數','退款堂數','服務分鐘','服務業績','商品訂單','商品業績','本薪','療程提成','商品提成','指定客服務業績','指定客加成','課程券獎金淨額','加班分鐘','加班費','其他獎金','津貼','扣款','應發合計','警示'];
 sheet.mergeCells(1,1,1,headers.length);sheet.getCell('A1').value=`柔療髮浴 薪資明細 ${from} ～ ${to}`;
 sheet.getCell('A1').font={bold:true,size:16,color:{argb:'FF6B4F2A'}};sheet.getCell('A1').alignment={horizontal:'center'};
 sheet.addRow(headers);sheet.getRow(2).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(2).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF8A7045'}};
 for(const row of rows)sheet.addRow([row.employee,{active:'在職',departed:'已離職',inactive:'停用／未任職'}[row.employment_status]||row.employment_status,row.departed_on||'',row.role,row.employment_type,row.pay_basis,row.work_minutes,row.completed_count,row.service_count,row.unsettled_completed_count,row.refunded_service_count,row.service_minutes,Number(row.service_sales_cents)/100,row.product_order_count,Number(row.product_sales_cents)/100,Number(row.base_cents)/100,Number(row.service_commission_cents)/100,Number(row.product_commission_cents)/100,Number(row.designated_service_sales_cents||0)/100,Number(row.designated_bonus_cents)/100,Number(row.package_bonus_cents||0)/100,row.overtime_minutes,Number(row.overtime_cents)/100,Number(row.entered_bonus_cents??row.bonus_cents)/100,Number(row.allowance_cents)/100,Number(row.deduction_cents)/100,Number(row.total_cents)/100,[row.commission_warning,row.overtime_warning].filter(Boolean).join('；')]);
 const sum=key=>rows.reduce((n,r)=>n+Number(key==='entered_bonus_cents'?(r.entered_bonus_cents??r.bonus_cents??0):(r[key]||0)),0);
 const totalRow=sheet.addRow(['合計','','','','','',sum('work_minutes'),sum('completed_count'),sum('service_count'),sum('unsettled_completed_count'),sum('refunded_service_count'),sum('service_minutes'),sum('service_sales_cents')/100,sum('product_order_count'),sum('product_sales_cents')/100,sum('base_cents')/100,sum('service_commission_cents')/100,sum('product_commission_cents')/100,sum('designated_service_sales_cents')/100,sum('designated_bonus_cents')/100,sum('package_bonus_cents')/100,sum('overtime_minutes'),sum('overtime_cents')/100,sum('entered_bonus_cents')/100,sum('allowance_cents')/100,sum('deduction_cents')/100,sum('total_cents')/100,'']);
 totalRow.font={bold:true};totalRow.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF2E8D5'}};
 [13,15,16,17,18,19,20,21,23,24,25,26,27].forEach(index=>{sheet.getColumn(index).numFmt='NT$#,##0.00;[Red]-NT$#,##0.00';});
 sheet.columns.forEach((column,index)=>{column.width=index===0?16:index===headers.length-1?24:14;});sheet.autoFilter={from:'A2',to:{row:2,column:headers.length}};
 sheet.eachRow((row,rowNumber)=>{row.alignment={vertical:'middle',wrapText:true};if(rowNumber>1)row.height=22;row.eachCell(cell=>{cell.border={bottom:{style:'hair',color:{argb:'FFD8CAB1'}}};});});
 const rules=workbook.addWorksheet('規則與倍率');
 rules.addRow(['規則版本',rule?`v${rule.version_no} · ${rule.name}`:'']);rules.addRow(['生效日',rule?.effective_from||'']);rules.addRow(['療程計算',notice?'實際技師；完成單計時，已結帳未退款實收計抽':'實際服務技師＋已完成＋已結帳＋未退款']);rules.addRow(['月薪換算時薪除數',rule?.hourly_divisor??'']);rules.addRow(['包含固定提成',rule?.include_regular_commission?'是':'否']);rules.addRow(['一般月加班上限（分鐘）',rule?.monthly_overtime_limit_minutes??'']);rules.addRow(['勞資會議月上限（分鐘）',rule?.agreed_monthly_limit_minutes??'']);rules.addRow(['季度上限（分鐘）',rule?.quarterly_overtime_limit_minutes??'']);rules.addRow(['計算方式',notice?'03-1 四類技師；服務時數依完成單；承攬依保存制度日期調整':rule?.calculation_engine==='ordered_v2'?'逐堂累進；服務按自然月重置；承攬依設定累計':'歷史制度算法']);rules.addRow(['商品抽成',notice?'四類技師均實收 5%，退貨扣回':'依成交明細比例快照，設定變更不追溯']);rules.addRow([]);rules.addRow(['聘僱類型','加班類型','起始分鐘','結束分鐘','倍率']);
 for(const rate of rates.filter(item=>!rule||item.rule_version_id===rule.id)){const row=rules.addRow([rate.employment_type_code,rate.overtime_type,rate.start_minute,rate.end_minute,Number(rate.multiplier_bps)/10000]);row.getCell(5).numFmt='0.00"x"';}
 rules.addRow([]);rules.addRow(['職稱','聘僱類型','指標（單位）','算法','起點','終點','提成比例']);
 for(const tier of (notice?[]:tiers).filter(item=>!rule||item.rule_version_id===rule.id))rules.addRow([tier.job_title_name||tier.job_title_id,tier.employment_type_name||tier.employment_type_code,({service_minutes:'服務小時',service_count:'服務堂數',service_sales_cents:'服務 NT$ 元',product_sales_cents:'商品 NT$ 元'}[tier.metric]||tier.metric),tier.calculation_mode,Number(tier.threshold_from)/(tier.metric==='service_minutes'?60:tier.metric.endsWith('_cents')?100:1),tier.threshold_to==null?'以上':Number(tier.threshold_to)/(tier.metric==='service_minutes'?60:tier.metric.endsWith('_cents')?100:1),Number(tier.rate_bps)/10000]);
 rules.getRow(12).font={bold:true};rules.getColumn(7).numFmt='0.00%';rules.columns.forEach(column=>column.width=24);
 const settings=workbook.addWorksheet('版本職稱設定');
 if(notice){
  settings.addRow(['員工','薪資類別','職級','本薪／時薪 NT$','起抽 %','服務門檻小時','每段小時','承攬調升日期','承攬年資起算']);
  for(const row of rows.filter(item=>item.notice_category))settings.addRow([row.employee,row.role,row.notice_rank||'',Number(row.base_pay_rate_cents)/100,Number(row.service_commission_bps)/100,Number(row.calculation?.threshold_minutes||0)/60,Number(row.calculation?.step_minutes||0)/60,row.calculation?.contract_anniversary||'',row.calculation?.contract_credited_from||'']);
 }else{
 settings.addRow(['職稱','聘僱類型','計薪方式','本薪 NT$','商品比例 %','指定加成 %','出勤門檻 小時','服務門檻 小時','普通服務方式','自帶客 %','承攬累計範圍','啟用']);
 for(const profile of profiles.filter(item=>!rule||item.rule_version_id===rule.id))settings.addRow([profile.job_title_name||profile.job_title_id,profile.employment_type_name||profile.employment_type_code,profile.pay_basis,Number(profile.base_pay_cents)/100,Number(profile.product_commission_bps)/100,Number(profile.designated_client_bonus_bps)/100,Number(profile.minimum_attendance_minutes)/60,Number(profile.minimum_service_minutes)/60,profile.service_commission_mode,Number(profile.self_sourced_commission_bps)/100,profile.contractor_count_scope||'不適用',profile.active?'是':'否']);
 }
 const segments=rows.flatMap(row=>(row.calculation?.base_segments||[]).map(segment=>({employee:row.employee,...segment})));
 if(segments.length){const detail=workbook.addWorksheet('人事分段本薪');detail.addRow(['員工','起日','迄日','類別','職級','方式','月薪／時薪 NT$','計入天數','當月天數','核准分鐘','本薪 NT$']);for(const row of segments)detail.addRow([row.employee,row.from_date,row.to_date,row.category||'其他職務',row.rank_no||'',row.basis,row.rate/100,row.day_count,row.month_days,row.work_minutes,row.amount_cents/100]);detail.getRow(1).font={bold:true};detail.columns.forEach(column=>column.width=20);}
 settings.getRow(1).font={bold:true};settings.columns.forEach(column=>column.width=24);
 const buffer=await workbook.xlsx.writeBuffer();
 await saveDownload(`柔療髮浴_薪資_${from}_${to}.xlsx`,buffer,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
