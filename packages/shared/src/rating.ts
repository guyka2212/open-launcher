/** Wilson score lower bound (95%) of the positive share — ranks "Top rated" fairly for small counts. */
export function wilsonLowerBound(positive: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.96;
  const p = positive / total;
  const denom = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return Math.max(0, (centre - margin) / denom);
}

export type ReviewLabel =
  | "No reviews"
  | "Overwhelmingly Positive"
  | "Very Positive"
  | "Positive"
  | "Mostly Positive"
  | "Mixed"
  | "Mostly Negative"
  | "Negative"
  | "Very Negative"
  | "Overwhelmingly Negative";

/** Steam-style summary label from review counts. */
export function reviewLabel(positive: number, total: number): ReviewLabel {
  if (total <= 0) return "No reviews";
  const pct = (positive / total) * 100;
  if (pct >= 95 && total >= 500) return "Overwhelmingly Positive";
  if (pct >= 80) return total >= 50 ? "Very Positive" : "Positive";
  if (pct >= 70) return "Mostly Positive";
  if (pct >= 40) return "Mixed";
  if (pct >= 20) return "Mostly Negative";
  if (total >= 500) return "Overwhelmingly Negative";
  return total >= 50 ? "Very Negative" : "Negative";
}
