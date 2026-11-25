/** Contexto de errores de colas (BullMQ), sin depender de la librería. */

/** Subconjunto de `Job` de BullMQ que se necesita. */
export interface JobLike {
  id?: string | undefined;
  name?: string;
  attemptsMade?: number;
  opts?: { attempts?: number };
}

export interface JobFailureReport {
  /** El job no tendrá más reintentos. */
  final: boolean;
  /** Contexto seguro: cola, id, nombre e intentos; nunca el payload del job. */
  context: Record<string, unknown>;
}

/**
 * Resume el fallo de un job para capturarlo solo cuando agotó sus intentos
 * (o es irrecuperable); los reintentos intermedios generarían ruido.
 * @param queue Nombre de la cola.
 * @param job Job fallido (puede faltar en errores de stalled).
 * @param error Error lanzado por el procesador.
 * @returns Si es el fallo final y el contexto a guardar.
 */
export function describeJobFailure(queue: string, job: JobLike | undefined, error: unknown): JobFailureReport {
  const attempts = job?.opts?.attempts ?? 1;
  const unrecoverable = error instanceof Error && error.name === "UnrecoverableError";
  return {
    final: unrecoverable || (job?.attemptsMade ?? attempts) >= attempts,
    context: { queue, jobId: job?.id, jobName: job?.name, attemptsMade: job?.attemptsMade },
  };
}
