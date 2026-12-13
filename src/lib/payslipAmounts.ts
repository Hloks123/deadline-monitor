const maxAmountCents = 100_000_000_000;

export function parsePayslipAmountToCents(value: string): number | null {
  if (value.length > 64) return null;
  let text = value.trim().replace(/^R\s*/i, "");
  if (!text || !/^[\d.,\s\u00a0\u202f]+$/.test(text)) return null;
  text = text.replace(/[\u00a0\u202f]/g, " ");

  const commaCount = (text.match(/,/g) ?? []).length;
  const dotCount = (text.match(/\./g) ?? []).length;
  let whole = text;
  let fraction = "";

  if (commaCount && dotCount) {
    const decimalSeparator = text.lastIndexOf(",") > text.lastIndexOf(".") ? "," : ".";
    const decimalIndex = text.lastIndexOf(decimalSeparator);
    fraction = text.slice(decimalIndex + 1);
    whole = text.slice(0, decimalIndex);
    if (!/^\d{1,2}$/.test(fraction)) return null;
    const groupingSeparator = decimalSeparator === "," ? "." : ",";
    if (whole.includes(decimalSeparator) || !validGroupedWhole(whole, groupingSeparator)) return null;
  } else if (commaCount || dotCount) {
    const separator = commaCount ? "," : ".";
    const count = commaCount || dotCount;
    if (count > 1) {
      if (!validGroupedWhole(text, separator)) return null;
      whole = text;
    } else {
      const index = text.indexOf(separator);
      const candidateWhole = text.slice(0, index);
      const candidateFraction = text.slice(index + 1);
      if (/^\d{1,2}$/.test(candidateFraction)) {
        whole = candidateWhole;
        fraction = candidateFraction;
        if (!validGroupedWhole(whole, " ")) return null;
      } else {
        return null;
      }
    }
  }

  if (!validGroupedWhole(whole, " ,.")) return null;
  const integerDigits = whole.replace(/[ ,.]/g, "");
  if (!integerDigits || !/^\d+$/.test(integerDigits)) return null;
  const wholeAmount = Number(integerDigits);
  const cents = wholeAmount * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) && cents <= maxAmountCents ? cents : null;
}

export function parsePayslipAmount(value: string): number | null {
  const cents = parsePayslipAmountToCents(value);
  return cents === null ? null : cents / 100;
}

export function formatRandCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) return "—";
  const whole = Math.floor(Math.abs(cents) / 100);
  const fraction = Math.abs(cents) % 100;
  const prefix = cents < 0 ? "-R " : "R ";
  return `${prefix}${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(fraction).padStart(2, "0")}`;
}

export function amountToCents(amount: number): number | null {
  if (!Number.isFinite(amount) || amount < 0 || amount > maxAmountCents / 100) return null;
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function validGroupedWhole(value: string, separators: string): boolean {
  if (/^\d+$/.test(value)) return true;
  const allowed = separators === " ,."
    ? "[ ,.]"
    : separators === " "
      ? " "
      : separators.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^\\d{1,3}(?:${allowed}\\d{3})+$`);
  const matches = [...value.matchAll(new RegExp(allowed, "g"))];
  return pattern.test(value) && matches.every((match) => match[0] === matches[0]?.[0]);
}
