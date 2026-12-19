/** Error de aplicación con código estable para decidir mensajes y estados de UI. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    override message: string,
    readonly status?: number,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function toAppError(error: unknown, fallbackCode = 'UNKNOWN', fallbackMessage = 'Ocurrió un error inesperado.'): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error) {
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? String((error as { code?: string }).code)
        : fallbackCode;
    return new AppError(code, error.message || fallbackMessage, undefined, error);
  }
  return new AppError(fallbackCode, fallbackMessage, undefined, error);
}

export function messageOf(error: unknown, fallback = 'Ocurrió un error inesperado.'): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}
