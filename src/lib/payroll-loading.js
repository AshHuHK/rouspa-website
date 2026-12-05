import { isInvalidSession } from './rpc-result.js';

// Never retry a save, activation, payment or settlement. Those operations may
// have committed even if the browser did not receive a response.
const reads = new Set(['spa_payroll_context', 'spa_payroll_preview']);
const transientCodes = new Set(['57014', '53300', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003']);
export function createPayrollReader(rpc, { retryDelayMs = 700 } = {}) {
  return async (name, args) => {
    if (!reads.has(name)) throw new Error('PAYROLL_READ_ONLY_REQUIRED');
    try { return await rpc(name, args); }
    catch (error) {
      const transient = transientCodes.has(error?.code)
        || /^(OPERATIONS_REQUEST_TIMEOUT|OPERATIONS_NETWORK_ERROR)$/.test(error?.message || '');
      if (isInvalidSession(error) || !transient) throw error;
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
      return rpc(name, args);
    }
  };
}

export function payrollLoadError(error, fallback) {
  if (isInvalidSession(error)) return fallback(error);
  if (error?.code === '57014') return '資料庫查詢逾時，請按「重新載入薪資」。參考代碼：57014。';
  if (transientCodes.has(error?.code)) return `資料庫暫時忙碌，請按「重新載入薪資」。參考代碼：${error.code}。`;
  if (error?.code === 'PGRST202') return '薪資讀取接口尚未就緒，請重新載入；若持續發生，請聯絡店主。參考代碼：PGRST202。';
  if (/^(OPERATIONS_REQUEST_TIMEOUT|OPERATIONS_NETWORK_ERROR)$/.test(error?.message || '')) return '薪資資料連線暫時中斷，請按「重新載入薪資」。';
  return fallback(error);
}
