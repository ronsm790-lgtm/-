export class ApiError extends Error {
  status: number;
  data: any;

  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function isStaticHostingApiError(err: unknown): boolean {
  return Boolean(
    err instanceof ApiError &&
      (err.data?.staticHostingFallback || err.status === 404 || err.status === 405)
  );
}
