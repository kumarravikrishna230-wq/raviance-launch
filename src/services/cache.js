// Simple LRU cache implementation using Map with TTL and in-flight dedupe
const maxItems = parseInt(process.env.CACHE_MAX_ITEMS || '500', 10);
const DEFAULT_TTL_MS = parseInt(process.env.CACHE_TTL_MS || String(1000 * 60 * 60), 10); // 1 hour

const map = new Map(); // key -> { value, expire }
const inFlight = new Map(); // key -> promise

function _trim() {
	while (map.size > maxItems) {
		const first = map.keys().next().value;
		map.delete(first);
	}
}

function _isExpired(entry) {
	return !entry || (entry.expire && Date.now() > entry.expire);
}

function get(key) {
	const entry = map.get(key);
	if (!entry || _isExpired(entry)) {
		map.delete(key);
		return undefined;
	}
	// refresh LRU
	map.delete(key);
	map.set(key, entry);
	return entry.value;
}

function set(key, val, ttl = DEFAULT_TTL_MS) {
	if (map.has(key)) map.delete(key);
	const expire = ttl ? Date.now() + ttl : null;
	map.set(key, { value: val, expire });
	_trim();
}

function del(key) { map.delete(key); }

// getOrSetPromise: if value cached, return { value, cached: true }
// if in-flight, wait for it and return { value, cached: true }
// otherwise run generator() to produce value, cache it, and return { value, cached: false }
async function getOrSetPromise(key, generator, ttl = DEFAULT_TTL_MS) {
	const cached = get(key);
	if (cached !== undefined) return { value: cached, cached: true };

	if (inFlight.has(key)) {
		// wait for existing in-flight promise
		try {
			const v = await inFlight.get(key);
			return { value: v, cached: true };
		} catch (e) {
			inFlight.delete(key);
			throw e;
		}
	}

	const p = (async () => {
		try {
			const v = await generator();
			set(key, v, ttl);
			return v;
		} finally {
			inFlight.delete(key);
		}
	})();

	inFlight.set(key, p);
	const v = await p;
	return { value: v, cached: false };
}

module.exports = { get, set, del, getOrSetPromise };
