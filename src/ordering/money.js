/** Round to centavos so sums of decimal prices never show float drift. */
export const roundMoney = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** 1234 -> "₱1,234", 1234.5 -> "₱1,234.50". Garbage becomes "₱0". */
export function peso(value) {
  const n = roundMoney(Number.isFinite(Number(value)) ? Number(value) : 0);
  const whole = Number.isInteger(n);
  const text = n.toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
  return `₱${text}`;
}
