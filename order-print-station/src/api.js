// The plugin's REST routes over wp.apiFetch, which renews its nonce by itself.
const BASE = '/order-print-station/v1';
const TIMEOUT = 20_000;

export function createApi(apiFetch) {
	const post = async (path, data = {}) => {
		try {
			return await apiFetch({ path: BASE + path, method: 'POST', data, signal: AbortSignal.timeout?.(TIMEOUT) });
		} catch (error) {
			// No status means no usable answer: lost network, timeout, an error page.
			throw Object.assign(new Error(error?.message || 'fetch_error'), { status: error?.data?.status ?? 0, code: error?.code ?? 'fetch_error', data: error?.data });
		}
	};
	return {
		start: (data) => post('/station/start', data),
		poll: (data) => post('/station/poll', data),
		claim: (data) => post('/jobs/claim', data),
		finish: (id, data) => post(`/jobs/${id}/finish`, data),
		waitTap: (id) => post(`/jobs/${id}/wait-tap`),
		retry: (id) => post(`/jobs/${id}/retry`),
		dismiss: (id) => post(`/jobs/${id}/dismiss`),
		dismissOld: () => post('/jobs/dismiss-old'),
		print: (orderId) => post(`/orders/${orderId}/print`),
		settings: (changes) => post('/settings', changes),
	};
}
