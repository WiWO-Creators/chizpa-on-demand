/** Centésimas de crédito por crédito. */
export const HUNDREDTHS = 100;

/**
 * Convierte créditos (número o `numeric` de Postgres) a centésimas enteras.
 * @param credits Créditos, por ejemplo `"1.67"` o `2.5`.
 * @returns Centésimas redondeadas al entero más cercano.
 * @throws RangeError si el valor no es finito o es negativo.
 */
export function toHundredths(credits: number | string): number {
  const value = typeof credits === "string" ? Number(credits) : credits;
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`Monto de créditos inválido: ${credits}`);
  return Math.round(value * HUNDREDTHS);
}

/**
 * Convierte centésimas a créditos para mostrar.
 * @param hundredths Centésimas enteras.
 */
export function fromHundredths(hundredths: number): number {
  return hundredths / HUNDREDTHS;
}

/**
 * Costo de una operación en centésimas. Redondea hacia arriba para no cobrar
 * de menos con unidades fraccionarias (por ejemplo 7,5 s de video).
 * @param costPerUnit Costo por unidad en créditos (`credit_costs.cost`).
 * @param units Unidades (1 para operaciones `each`, segundos para video).
 * @param multiplier Multiplicador de experimento (1 por defecto).
 * @returns Centésimas a reservar (mínimo 0).
 * @throws RangeError si las unidades o el multiplicador no son válidos.
 */
export function operationCost(costPerUnit: number | string, units = 1, multiplier = 1): number {
  if (!Number.isFinite(units) || units <= 0) throw new RangeError(`Unidades inválidas: ${units}`);
  if (!Number.isFinite(multiplier) || multiplier < 0) throw new RangeError(`Multiplicador inválido: ${multiplier}`);
  // Se redondea el producto a 6 decimales antes del ceil para evitar 1.67*3 = 5.0100000001.
  const exact = Number((toHundredths(costPerUnit) * units * multiplier).toFixed(6));
  return Math.ceil(exact);
}
