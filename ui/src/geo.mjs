/* Automatic location, weather (shoot day + next day), and nearest hospital lookup.
 * Uses free, key-less public web APIs (OpenStreetMap Nominatim, Open-Meteo, Overpass)
 * so everything works out of the box on the static Vercel site with zero API keys. */

const WMO_LABELS = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  80: 'Rain showers',
  81: 'Moderate showers',
  82: 'Heavy showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm & hail',
  99: 'Heavy thunderstorm',
};

const isUrl = (s) => /^https?:\/\//i.test(String(s ?? '').trim());

export function parseMapsInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { lat: null, lng: null, query: '', mapsLink: '' };

  if (isUrl(text)) {
    // Match @lat,lng
    let m = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]), query: '', mapsLink: text };
    // Match ?q=lat,lng or &query=lat,lng or ll=lat,lng
    m = text.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+),(-?\d+\.\d+)/i);
    if (m) return { lat: Number(m[1]), lng: Number(m[2]), query: '', mapsLink: text };
    // Match /place/Some+Place+Name/
    m = text.match(/\/place\/([^/@?]+)/i);
    if (m) {
      const q = decodeURIComponent(m[1].replace(/\+/g, ' '));
      return { lat: null, lng: null, query: q, mapsLink: text };
    }
    // Match ?q=address
    m = text.match(/[?&](?:q|query)=([^&]+)/i);
    if (m) {
      const q = decodeURIComponent(m[1].replace(/\+/g, ' '));
      return { lat: null, lng: null, query: q, mapsLink: text };
    }
    return { lat: null, lng: null, query: '', mapsLink: text };
  }

  // Raw "lat, lng"
  const coords = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coords) {
    const lat = Number(coords[1]);
    const lng = Number(coords[2]);
    return {
      lat,
      lng,
      query: '',
      mapsLink: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
    };
  }

  return {
    lat: null,
    lng: null,
    query: text,
    mapsLink: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`,
  };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function addDaysIso(dateStr, days) {
  const d = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function hhmmFromIso(iso) {
  const m = String(iso ?? '').match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function fmtWeatherDay(daily, i) {
  if (!daily || !daily.time?.[i]) return '';
  const code = daily.weathercode?.[i];
  const label = WMO_LABELS[code] || 'Mixed conditions';
  const hi = daily.temperature_2m_max?.[i];
  const lo = daily.temperature_2m_min?.[i];
  const rain = daily.precipitation_probability_max?.[i];
  const temp = hi != null && lo != null ? `${Math.round(hi)}°/${Math.round(lo)}°C` : '';
  const rainTxt = rain != null ? `${Math.round(rain)}% rain` : '';
  return [label, temp, rainTxt].filter(Boolean).join(' · ');
}

async function fetchJson(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupLocationIntel(rawInput, shootDate = '') {
  const parsed = parseMapsInput(rawInput);
  const warnings = [];
  let lat = parsed.lat;
  let lng = parsed.lng;
  let address = parsed.query || '';
  let locationName = '';

  // 1. Geocode / reverse-geocode via OpenStreetMap Nominatim
  if (lat != null && lng != null) {
    try {
      const rev = await fetchJson(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=17&addressdetails=1`,
        { headers: { Accept: 'application/json' } },
      );
      if (rev?.display_name) {
        address = rev.display_name;
        locationName = rev.name || rev.display_name.split(',')[0] || '';
      }
    } catch {
      warnings.push('Could not resolve street address from coordinates.');
    }
  } else if (parsed.query) {
    try {
      const list = await fetchJson(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(parsed.query)}`,
        { headers: { Accept: 'application/json' } },
      );
      if (list?.[0]) {
        lat = Number(list[0].lat);
        lng = Number(list[0].lon);
        address = list[0].display_name || parsed.query;
        locationName = list[0].name || address.split(',')[0] || '';
      } else {
        warnings.push('Address not found on map. Try adding a city or pasting coordinates.');
      }
    } catch {
      warnings.push('Map geocoding service unavailable right now.');
    }
  } else if (isUrl(rawInput)) {
    warnings.push('Short Google Maps links cannot be expanded in the browser — paste the full URL (with @lat,lng) or type the address.');
  }

  const mapsLink = parsed.mapsLink || (lat != null && lng != null
    ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
    : '');

  let weather = '';
  let nextDayWeather = '';
  let sunrise = '';
  let sunset = '';
  let hospital = null;

  // 2. Weather (shoot day + next day) + sunrise/sunset via Open-Meteo
  if (lat != null && lng != null) {
    const start = shootDate || new Date().toISOString().slice(0, 10);
    const end = addDaysIso(start, 1);
    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      `&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset` +
      `&timezone=auto&start_date=${start}&end_date=${end}`;
    const weatherPromise = fetchJson(forecastUrl)
      .then((data) => {
        if (data?.daily) {
          weather = fmtWeatherDay(data.daily, 0);
          nextDayWeather = fmtWeatherDay(data.daily, 1);
          sunrise = hhmmFromIso(data.daily.sunrise?.[0]);
          sunset = hhmmFromIso(data.daily.sunset?.[0]);
        }
      })
      .catch(() => {
        // If requested date is outside Open-Meteo's forecast window, fall back to today/tomorrow.
        return fetchJson(
          `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
            `&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset` +
            `&timezone=auto&forecast_days=2`,
        )
          .then((data) => {
            if (data?.daily) {
              weather = fmtWeatherDay(data.daily, 0);
              nextDayWeather = fmtWeatherDay(data.daily, 1);
              sunrise = hhmmFromIso(data.daily.sunrise?.[0]);
              sunset = hhmmFromIso(data.daily.sunset?.[0]);
              if (shootDate) warnings.push('Date outside forecast range — showing current 2-day forecast.');
            }
          })
          .catch(() => { warnings.push('Weather forecast unavailable right now.'); });
      });

    // 3. Nearest hospital via OpenStreetMap Overpass API
    const overpassQuery = `[out:json][timeout:10];(node["amenity"="hospital"](around:10000,${lat},${lng});way["amenity"="hospital"](around:10000,${lat},${lng}););out center 15;`;
    const hospitalPromise = fetchJson('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: `data=${encodeURIComponent(overpassQuery)}`,
    }, 10000)
      .then((data) => {
        const els = data?.elements || [];
        let best = null;
        for (const el of els) {
          const hLat = el.lat ?? el.center?.lat;
          const hLng = el.lon ?? el.center?.lon;
          const name = el.tags?.name;
          if (hLat == null || hLng == null || !name) continue;
          const dist = haversineKm(lat, lng, hLat, hLng);
          if (!best || dist < best.distanceKm) {
            const addrParts = [
              el.tags?.['addr:housenumber'],
              el.tags?.['addr:street'],
              el.tags?.['addr:suburb'],
              el.tags?.['addr:city'],
            ].filter(Boolean);
            best = {
              name,
              address: el.tags?.['addr:full'] || addrParts.join(', ') || `${hLat.toFixed(5)}, ${hLng.toFixed(5)}`,
              phone: el.tags?.phone || el.tags?.['contact:phone'] || '',
              distanceKm: Number(dist.toFixed(1)),
              mapsUrl: `https://www.google.com/maps/dir/?api=1&origin=${lat},${lng}&destination=${hLat},${hLng}`,
            };
          }
        }
        hospital = best;
        if (!best) warnings.push('No hospital found within 10 km on OpenStreetMap.');
      })
      .catch(() => { warnings.push('Nearest hospital lookup unavailable right now.'); });

    await Promise.all([weatherPromise, hospitalPromise]);
  }

  return {
    lat,
    lng,
    locationName,
    address,
    mapsLink,
    weather,
    nextDayWeather,
    sunrise,
    sunset,
    hospital,
    warnings,
  };
}
