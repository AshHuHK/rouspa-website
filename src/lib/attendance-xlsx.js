import {saveDownload} from './native-platform.js';
import {attendanceMinutes,attendanceStatuses} from './attendance.js';
const dateTime=value=>new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'short',hour12:false}).format(new Date(value));

export function attendanceExportRows(rows,breaks=[]){
 return rows.map(row=>{const rests=breaks.filter(item=>item.attendance_id===row.id).sort((a,b)=>a.starts_at.localeCompare(b.starts_at));return [
  row.employee||'本人',row.work_date,row.effective_start?dateTime(row.effective_start):row.clock_in?dateTime(row.clock_in):'',row.effective_end?dateTime(row.effective_end):row.clock_out?dateTime(row.clock_out):'',
  rests.map(item=>dateTime(item.starts_at)).join('\n'),rests.map(item=>dateTime(item.ends_at)).join('\n'),Number(row.break_minutes||0),attendanceMinutes(row),attendanceStatuses[row.status]||row.status,row.id,
 ];});
}
export async function exportAttendanceXlsx({rows,breaks,from,to}){
 const module=await import('exceljs'),ExcelJS=module.default||module,book=new ExcelJS.Workbook(),sheet=book.addWorksheet('半月出勤',{views:[{state:'frozen',ySplit:1}]});
 sheet.addRow(['人員','營業日期','上班時間','下班時間','休息時間開始','休息時間結束','休息分鐘','淨工時分鐘','狀態','出勤紀錄 ID']);
 const values=attendanceExportRows(rows,breaks);for(const value of values)sheet.addRow(value);
 sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF78543C'}};
 sheet.columns.forEach((column,index)=>{column.width=[16,16,25,25,25,25,14,14,16,38][index];});
 sheet.eachRow((row,index)=>{row.alignment={vertical:'top',wrapText:true};row.height=index===1?26:Math.max(26,20*String(row.getCell(5).value||'').split('\n').length);});
 sheet.autoFilter={from:'A1',to:'J1'};
 await saveDownload(`出勤紀錄_${from||'本期'}_${to||''}.xlsx`,await book.xlsx.writeBuffer(),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
