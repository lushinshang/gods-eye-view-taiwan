// CWA (中央氣象署) western Pacific tropical cyclone parsing — isolated from
// server/providers/cyclones.js (NHC): pure parsing, not a route handler.
// Imported and merged into /api/cyclones by cyclones.js's refresh().
//
// Source: GET https://opendata.cwa.gov.tw/api/v1/rest/datastore/W-C0034-005
// Authorization via the CWA_API_KEY env var already used for the radar layer.

const HOUR = 3600_000;

function invalid() {
  return new Error('invalid_cwa_cyclone_data');
}

function text(value, max = 80) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f<>]/.test(value)
  )
    throw invalid();
  return value.trim();
}

// Like cyclones.js's number(): absent/unparseable optional numeric fields
// resolve to null rather than throwing. Used only where CWA data may
// legitimately omit a value (ForecastData wind/gust on a transitioning fix).
function optionalNumber(value, min, max) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    !['string', 'number'].includes(typeof value)
  )
    return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

// Required numeric field: throws rather than silently degrading, per the
// fail-closed rule (missing/out-of-range required fields must not pass
// through as partial data).
function requiredNumber(value, min, max) {
  const n = optionalNumber(value, min, max);
  if (n === null) throw invalid();
  return n;
}

function position(longitudeStr, latitudeStr) {
  const longitude = Number(longitudeStr);
  const latitude = Number(latitudeStr);
  if (
    typeof longitudeStr !== 'string' ||
    typeof latitudeStr !== 'string' ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    Math.abs(longitude) > 180 ||
    Math.abs(latitude) > 90
  )
    throw invalid();
  return { longitude, latitude };
}

// CWA stamps fix times as local +08:00 (e.g. "2026-11-11T14:00:00+08:00").
// Validate the exact shape and calendar validity before trusting Date
// parsing, then convert to UTC.
function isoFromCwa(value) {
  const match =
    typeof value === 'string' &&
    value.match(
      /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)([+-])(\d\d):(\d\d)$/,
    );
  if (!match) throw invalid();
  const [, yStr, moStr, dStr, hStr, miStr, sStr, sign, offHStr, offMStr] =
    match;
  const year = Number(yStr);
  const month = Number(moStr);
  const day = Number(dStr);
  const hour = Number(hStr);
  const minute = Number(miStr);
  const second = Number(sStr);
  const offsetMinutes =
    (sign === '-' ? -1 : 1) * (Number(offHStr) * 60 + Number(offMStr));
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59)
    throw invalid();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) throw invalid();
  const ms =
    Date.UTC(year, month - 1, day, hour, minute, second) -
    offsetMinutes * 60_000;
  if (!Number.isFinite(ms)) throw invalid();
  return new Date(ms).toISOString();
}

// 16-point compass → degrees. CWA's MovingDirection uses these abbreviations.
const COMPASS_DEGREES = {
  N: 0,
  NNE: 22.5,
  NE: 45,
  ENE: 67.5,
  E: 90,
  ESE: 112.5,
  SE: 135,
  SSE: 157.5,
  S: 180,
  SSW: 202.5,
  SW: 225,
  WSW: 247.5,
  W: 270,
  WNW: 292.5,
  NW: 315,
  NNW: 337.5,
};
function directionDegrees(value) {
  if (typeof value !== 'string' || !(value in COMPASS_DEGREES)) throw invalid();
  return COMPASS_DEGREES[value];
}

// CWA MaxWindSpeed is metres/second; NHC-shaped windKt is knots.
// 1 m/s = 1.94384 kt.
function knotsFromMs(ms) {
  return ms === null ? null : Math.round(ms * 1.94384);
}
// CWA MovingSpeed is km/h; movement.speedKt is knots. 1 km/h = 0.539957 kt.
function knotsFromKmh(kmh) {
  return kmh === null ? null : Math.round(kmh * 0.539957);
}

// CWA's official windMs→classification thresholds (近中心最大平均風速):
//   熱帶性低氣壓 TD  : < 17.2 m/s
//   輕度颱風     TY1 : 17.2 - 32.6 m/s
//   中度颱風     TY2 : 32.7 - 50.9 m/s
//   強烈颱風     TY3 : >= 51.0 m/s
// Verified against multiple independent secondary sources reporting CWA's
// published figures (no single authoritative cwa.gov.tw page was reachable
// at lookup time; see report for sources). Code names are our own, chosen to
// parallel NHC's PC/PTC/HU/TS/TD/STS/STD style without colliding with it.
function classify(windMs) {
  if (windMs < 17.2) return 'TD';
  if (windMs <= 32.6) return 'TY1';
  if (windMs <= 50.9) return 'TY2';
  return 'TY3';
}

function analysisFix(raw) {
  const { longitude, latitude } = position(
    raw?.CoordinateLongitude,
    raw?.CoordinateLatitude,
  );
  return {
    dateTimeIso: isoFromCwa(raw?.DateTime),
    longitude,
    latitude,
  };
}

function forecastFix(raw) {
  const { longitude, latitude } = position(
    raw?.CoordinateLongitude,
    raw?.CoordinateLatitude,
  );
  const tauHours = requiredNumber(raw?.ForecastHour, 0, 240);
  const windMs = optionalNumber(raw?.MaxWindSpeed, 0, 150);
  const gustMs = optionalNumber(raw?.MaxGustSpeed, 0, 200);
  return {
    position: { longitude, latitude },
    tauHours,
    windKt: knotsFromMs(windMs),
    gustKt: knotsFromMs(gustMs),
  };
}

/**
 * Parse CWA W-C0034-005 into storms shaped like NHC's parseCycloneStatus()
 * output (see server/providers/cyclones.js). Fail-closed: any required field
 * missing, out of range, or malformed throws; optional fields (Circle15ms /
 * Circle25ms / ForecastData / per-forecast wind-gust) are skipped when absent.
 *
 * `active` reflects CWA's own stale-listing behaviour: a cyclone whose last
 * AnalysisData.Fix is more than 12h old relative to `nowMs` is marked
 * active:false. Filtering on that flag is left to the caller (merge logic).
 */
export function parseCwaTyphoons(json, nowMs = Date.now()) {
  if (json?.success !== 'true') throw invalid();
  const list = json?.records?.TropicalCyclones?.TropicalCyclone;
  if (!Array.isArray(list) || list.length > 64) throw invalid();

  const seen = new Set();
  return list.map((raw) => {
    if (typeof raw?.Year !== 'string' || !/^\d{4}$/.test(raw.Year))
      throw invalid();
    if (typeof raw?.CwaTyNo !== 'string' || !/^\d{1,3}$/.test(raw.CwaTyNo))
      throw invalid();
    const id = `wp${raw.CwaTyNo.padStart(2, '0')}${raw.Year}`;
    if (seen.has(id)) throw invalid();
    seen.add(id);

    const fixes = raw?.AnalysisData?.Fix;
    if (!Array.isArray(fixes) || !fixes.length || fixes.length > 512)
      throw invalid();
    const parsedFixes = fixes.map(analysisFix);
    const last = fixes[fixes.length - 1];
    const lastParsed = parsedFixes[parsedFixes.length - 1];

    const windMs = requiredNumber(last?.MaxWindSpeed, 0, 150);
    const pressureHpa = requiredNumber(last?.Pressure, 800, 1100);
    const movingKmh = requiredNumber(last?.MovingSpeed, 0, 300);
    const movingDir = directionDegrees(last?.MovingDirection);

    const forecastFixes = raw?.ForecastData?.Fix;
    const forecastPoints = Array.isArray(forecastFixes)
      ? forecastFixes.map(forecastFix)
      : [];

    const track =
      parsedFixes.length > 1
        ? {
            type: 'LineString',
            coordinates: parsedFixes.map((f) => [f.longitude, f.latitude]),
          }
        : null;

    return {
      id,
      name: text(raw.CwaTyphoonName ?? raw.TyphoonName, 40),
      nameEnglish: typeof raw.TyphoonName === 'string' ? text(raw.TyphoonName, 40) : null,
      classification: classify(windMs),
      basin: 'WP',
      position: { longitude: lastParsed.longitude, latitude: lastParsed.latitude },
      positionAt: lastParsed.dateTimeIso,
      advisoryNumber: null,
      issuedAt: lastParsed.dateTimeIso,
      windKt: knotsFromMs(windMs),
      pressureHpa,
      movement: {
        directionDegrees: movingDir,
        speedKt: knotsFromKmh(movingKmh),
      },
      advisoryUrl: null,
      outlookUrl: null,
      geometryStatus: 'current',
      geometryAdvisoryNumber: null,
      forecastPoints,
      track,
      cone: null,
      active: nowMs - Date.parse(lastParsed.dateTimeIso) <= 12 * HOUR,
    };
  });
}
