export const posDiscounts = [
  { code: 'none', label: '不折扣', payableBps: 10000 },
  { code: 'trial80', label: '試營運 8 折', payableBps: 8000 },
  { code: 'member90', label: '會員 9 折', payableBps: 9000 },
];

export function posDiscountCents(subtotal, code) {
  const choice = posDiscounts.find(item => item.code === code);
  if (!choice || !Number.isSafeInteger(subtotal) || subtotal < 0) throw new Error('POS_DISCOUNT_INVALID');
  // Round the payable total to the nearest cent, matching PostgreSQL numeric
  // round(). Integer arithmetic also handles half-cent ties consistently.
  const payable = (BigInt(subtotal) * BigInt(choice.payableBps) + 5000n) / 10000n;
  return subtotal - Number(payable);
}
