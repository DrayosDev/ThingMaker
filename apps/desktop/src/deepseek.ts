/** DeepSeek in the renderer: what the key and balance commands answer, and how money is shown. */

export type DeepseekKey = { available: boolean; stored: boolean; endsWith?: string };

export type DeepseekMoney = {
  currency: string;
  total: number;
  granted: number;
  toppedUp: number;
  available: boolean;
  spent: number;
  held: number;
  /** 0 to 1: how much of what the account held has been used. */
  usedFraction: number;
};

const SYMBOLS: Record<string, string> = { USD: "$", CNY: "¥" };

/** 9.4 -> "$9.40"; amounts under a cent keep a third decimal so small spending is not shown as zero. */
export function money(amount: number, currency: string): string {
  const symbol = SYMBOLS[currency] ?? `${currency} `;
  const digits = amount > 0 && amount < 0.01 ? 3 : 2;
  return `${symbol}${amount.toFixed(digits)}`;
}

/** A key as typed or pasted: no spaces or line breaks around it. */
export function cleanKey(text: string): string {
  return text.trim();
}
