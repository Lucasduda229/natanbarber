const normalize = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const FREE_SERVICE_KEYWORDS = ["corte", "barba", "pezinho"];

/**
 * Amount actually charged for an appointment that used a reward, read from the notes that the
 * booking page writes: a coupon ("Cupom: ... (-R$10.00)") or a free service ("Prêmio: Corte Grátis").
 */
export const getTotalAfterReward = (
  services: { name: string; price: number }[],
  extras: number,
  notes: string | null | undefined
): number => {
  const freeService = normalize(notes?.match(/Prêmio:\s*([^\n]+)/)?.[1] ?? "");
  const isFree = (name: string) =>
    FREE_SERVICE_KEYWORDS.some((word) => freeService.includes(word) && normalize(name).includes(word));

  const servicesTotal = services.reduce((sum, s) => sum + (isFree(s.name) ? 0 : s.price || 0), 0);
  const discount = parseFloat(notes?.match(/Cupom:.*?\(-R\$(\d+(?:\.\d+)?)\)/)?.[1] ?? "0");

  return Math.max(0, servicesTotal + extras - discount);
};
