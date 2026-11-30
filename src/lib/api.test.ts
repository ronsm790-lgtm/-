import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, isStaticHostingApiError, resolveApiUrl } from './api';

test('resolveApiUrl leaves relative paths intact when VITE_API_BASE_URL is unset', () => {
  assert.equal(resolveApiUrl('/api/public/bootstrap'), '/api/public/bootstrap');
  assert.equal(resolveApiUrl('/assets/logo.png'), '/assets/logo.png');
});

test('isStaticHostingApiError identifies 404, 405, and staticHostingFallback ApiErrors', () => {
  assert.equal(
    isStaticHostingApiError(new ApiError('missing', 404, { staticHostingFallback: true })),
    true
  );
  assert.equal(isStaticHostingApiError(new ApiError('not found', 404)), true);
  assert.equal(isStaticHostingApiError(new ApiError('method not allowed', 405)), true);
  assert.equal(isStaticHostingApiError(new ApiError('unauthorized', 401)), false);
  assert.equal(isStaticHostingApiError(new Error('network error')), false);
});
