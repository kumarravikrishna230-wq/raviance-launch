const express = require('express');
const axios = require('axios');
const { LRUCache } = require('lru-cache');
const aiAdapter = require('../services/aiAdapter');

const router = express.Router();

const cache = new LRUCache({ max: 1000, ttl: 1000 * 60 * 10 });
const inFlight = new Map();

function cToF(c) {
  return (c * 9) / 5 + 32;
}

function findNearestHourlyIndex(hourlyTimes, referenceIso) {
  if (!hourlyTimes?.length) return -1;
  const ref = referenceIso ? new Date(referenceIso).getTime() : Date.now();
  let idx = 0;
  let minDiff = Infinity;
  for (let i = 0; i < hourlyTimes.length; i++) {
    const diff = Math.abs(new Date(hourlyTimes[i]).getTime() - ref);
    if (diff < minDiff) {
      minDiff = diff;
      idx = i;
    }
  }
  return idx;
}

function mapOpenMeteoToResponse(data, lat, lon) {
  const currentWx = data.current_weather || {};
  const current = data.current || {};
  const observedAt = current.time || currentWx.time || null;

  const hourly = [];
  if (data.hourly?.time && data.hourly.temperature_2m) {
    for (let i = 0; i < data.hourly.time.length && hourly.length < 24; i++) {
      hourly.push({
        dt: new Date(data.hourly.time[i]).getTime(),
        temp: data.hourly.temperature_2m[i],
        apparent: data.hourly.apparent_temperature?.[i] ?? null,
        humidity: data.hourly.relative_humidity_2m?.[i] ?? null,
      });
    }
  }

  const daily = (data.daily?.time || []).map((time, i) => ({
    day: new Date(time).toLocaleDateString('en-US', { weekday: 'short' }),
    max: data.daily.temperature_2m_max?.[i] != null
      ? Math.round(data.daily.temperature_2m_max[i])
      : null,
    min: data.daily.temperature_2m_min?.[i] != null
      ? Math.round(data.daily.temperature_2m_min[i])
      : null,
    icon:
      data.daily.weather_code?.[i] ??
      data.daily.weathercode?.[i] ??
      null,
  }));

  const hourIdx = findNearestHourlyIndex(data.hourly?.time, observedAt);
  const hourSlot = hourIdx >= 0 ? hourly[hourIdx] : null;

  let tempC = null;
  if (typeof current.temperature_2m === 'number') {
    tempC = Math.round(current.temperature_2m * 10) / 10;
  } else if (typeof currentWx.temperature === 'number') {
    tempC = Math.round(currentWx.temperature * 10) / 10;
  } else if (hourSlot && typeof hourSlot.temp === 'number') {
    tempC = Math.round(hourSlot.temp * 10) / 10;
  }

  let realFeelC = null;
  if (typeof current.apparent_temperature === 'number') {
    realFeelC = Math.round(current.apparent_temperature * 10) / 10;
  } else if (hourSlot?.apparent != null) {
    realFeelC = Math.round(hourSlot.apparent * 10) / 10;
  }

  let humidity = null;
  if (typeof current.relative_humidity_2m === 'number') {
    humidity = Math.round(current.relative_humidity_2m);
  } else if (hourSlot?.humidity != null) {
    humidity = Math.round(hourSlot.humidity);
  }

  let windKmh = null;
  if (typeof current.wind_speed_10m === 'number') {
    windKmh = Math.round(current.wind_speed_10m * 10) / 10;
  } else if (typeof currentWx.windspeed === 'number') {
    windKmh = Math.round(currentWx.windspeed * 10) / 10;
  }

  const pressure =
    typeof current.pressure_msl === 'number'
      ? Math.round(current.pressure_msl)
      : null;

  const weatherCode =
    current.weather_code ??
    currentWx.weathercode ??
    (hourIdx >= 0 && data.hourly?.weather_code
      ? data.hourly.weather_code[hourIdx]
      : null);

  const todayHighC =
    data.daily?.temperature_2m_max?.[0] != null
      ? Math.round(data.daily.temperature_2m_max[0] * 10) / 10
      : null;
  const todayLowC =
    data.daily?.temperature_2m_min?.[0] != null
      ? Math.round(data.daily.temperature_2m_min[0] * 10) / 10
      : null;

  return {
    provider: 'open-meteo',
    lat: parseFloat(lat),
    lon: parseFloat(lon),
    observedAt,
    tempC,
    tempF: tempC != null ? Math.round(cToF(tempC)) : null,
    todayHighC,
    todayLowC,
    humidity,
    wind: windKmh,
    pressure,
    realFeelC,
    realFeelF: realFeelC != null ? Math.round(cToF(realFeelC)) : null,
    weather: weatherCode != null
      ? { id: weatherCode, main: `code:${weatherCode}`, description: '' }
      : null,
    aqi: null,
    daily,
    hourly,
  };
}

async function reverseGeocode(lat, lon) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=12&addressdetails=1`;
  const resp = await axios.get(url, {
    headers: { 'User-Agent': 'raviance-weather/1.0' },
    timeout: 8000,
  });
  const addr = resp.data?.address || {};
  const name =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.suburb ||
    addr.county ||
    addr.state ||
    resp.data?.display_name;
  return {
    name,
    displayName: resp.data?.display_name || name,
  };
}

function openMeteoUrl(lat, lon) {
  return (
    'https://api.open-meteo.com/v1/forecast?' +
    `latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}` +
    '&temperature_unit=celsius&wind_speed_unit=kmh' +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,pressure_msl,weather_code,is_day' +
    '&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min,weather_code' +
    '&forecast_days=7&timezone=auto'
  );
}

router.get('/', async (req, res) => {
  try {
    const { lat, lon, refresh } = req.query;
    if (!lat || !lon) return res.status(400).json({ error: 'lat and lon are required' });

    const latN = parseFloat(lat);
    const lonN = parseFloat(lon);
    if (Number.isNaN(latN) || Number.isNaN(lonN)) {
      return res.status(400).json({ error: 'Invalid lat or lon' });
    }

    const key = `weather:${latN.toFixed(5)}:${lonN.toFixed(5)}`;
    if (refresh === '1') cache.delete(key);

    if (cache.has(key)) {
      return res.json({ ...cache.get(key), fromCache: true });
    }

    if (inFlight.has(key)) {
      const result = await inFlight.get(key);
      return res.json({ ...result, fromCache: false });
    }

    const promise = (async () => {
      const resp = await axios.get(openMeteoUrl(latN, lonN), { timeout: 12000 });
      const mapped = mapOpenMeteoToResponse(resp.data, latN, lonN);

      try {
        const place = await reverseGeocode(latN, lonN);
        mapped.locationName = place.name;
        mapped.locationDisplay = place.displayName;
      } catch (geoErr) {
        console.warn('[weather] reverse geocode failed:', geoErr.message);
      }

      cache.set(key, mapped);
      return mapped;
    })();

    inFlight.set(key, promise);
    try {
      const result = await promise;
      return res.json({ ...result, fromCache: false });
    } finally {
      inFlight.delete(key);
    }
  } catch (err) {
    console.error('[weather] error:', err?.stack || err);
    const upstream = err.response?.data;
    return res.status(502).json({
      error: 'Failed to fetch weather data',
      message: err.message,
      upstream,
    });
  }
});

router.get('/reverse', async (req, res, next) => {
  try {
    const { lat, lon } = req.query;
    if (!lat || !lon) return res.status(400).json({ error: 'lat and lon are required' });
    const place = await reverseGeocode(parseFloat(lat), parseFloat(lon));
    return res.json(place);
  } catch (err) {
    next(err);
  }
});

router.get('/geocode', async (req, res, next) => {
  try {
    const { city } = req.query;
    if (!city) return res.status(400).json({ error: 'city is required' });
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(city)}&limit=1`;
    const resp = await axios.get(url, {
      headers: { 'User-Agent': 'raviance-weather/1.0' },
    });
    const data = resp.data;
    if (Array.isArray(data) && data.length > 0) {
      return res.json({
        lat: parseFloat(data[0].lat),
        lon: parseFloat(data[0].lon),
        name: data[0].display_name,
      });
    }
    return res.status(404).json({ error: 'Location not found' });
  } catch (err) {
    next(err);
  }
});

router.get('/explain', async (req, res, next) => {
  try {
    const { lat, lon } = req.query;
    if (!lat || !lon) return res.status(400).json({ error: 'lat and lon are required' });

    const latN = parseFloat(lat);
    const lonN = parseFloat(lon);
    const key = `weather:${latN.toFixed(5)}:${lonN.toFixed(5)}`;
    let weather = cache.get(key);
    if (!weather) {
      const resp = await axios.get(openMeteoUrl(latN, lonN), { timeout: 12000 });
      weather = mapOpenMeteoToResponse(resp.data, latN, lonN);
      cache.set(key, weather);
    }

    const lines = [];
    lines.push(`Current temperature: ${weather.tempC != null ? weather.tempC + '°C' : 'N/A'}`);
    if (weather.todayHighC != null) lines.push(`Today's high: ${weather.todayHighC}°C`);
    if (weather.realFeelC != null) lines.push(`Feels like: ${weather.realFeelC}°C`);
    if (weather.humidity != null) lines.push(`Humidity: ${weather.humidity}%`);
    if (weather.wind != null) lines.push(`Wind: ${weather.wind} km/h`);
    (weather.daily || []).slice(0, 5).forEach((d) => {
      lines.push(`${d.day}: high ${d.max ?? 'N/A'}°C, low ${d.min ?? 'N/A'}°C`);
    });

    const prompt = `Summarize this local weather for the user:\n${lines.join('\n')}`;
    let full = '';
    try {
      await aiAdapter.answer({ query: prompt, isChat: true, onDelta: (chunk) => { full += chunk; } });
    } catch (aiErr) {
      return res.status(503).json({ error: 'AI unavailable', message: aiErr.message });
    }
    return res.json({ explanation: full });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
