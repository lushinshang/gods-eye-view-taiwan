import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCwaTyphoons } from './cyclonesCwa.js';

// Fixture trimmed from a real CWA W-C0034-005 response (curled 2026-11-30,
// typhoon CEMPAKA 查帕卡, Year 2026 CwaTyNo 31) — real field names/values,
// just fewer AnalysisData.Fix / ForecastData.Fix entries than the live feed.
const LAST_FIX_TIME = '2026-11-11T14:00:00+08:00'; // -> 2026-11-11T06:00:00.000Z
const LAST_FIX_UTC_MS = Date.parse('2026-11-11T06:00:00.000Z');
const HOUR = 3600_000;

function analysisFix(overrides = {}) {
  return {
    DateTime: '2026-11-10T20:00:00+08:00',
    CoordinateLongitude: '141.7',
    CoordinateLatitude: '26.0',
    MaxWindSpeed: '38',
    MaxGustSpeed: '48',
    Pressure: '960',
    MovingSpeed: '31',
    MovingDirection: 'ENE',
    Circle15ms: {
      Radius: '180',
      QuadrantRadii: {
        Radius: [
          { value: '160', dir: 'NE' },
          { value: '190', dir: 'SE' },
          { value: '190', dir: 'SW' },
          { value: '160', dir: 'NW' },
        ],
      },
    },
    ...overrides,
  };
}
function lastFix(overrides = {}) {
  return {
    DateTime: LAST_FIX_TIME,
    CoordinateLongitude: '149.9',
    CoordinateLatitude: '28.9',
    MaxWindSpeed: '30',
    MaxGustSpeed: '38',
    Pressure: '975',
    MovingSpeed: '54',
    MovingDirection: 'ENE',
    Circle15ms: {
      Radius: '150',
      QuadrantRadii: {
        Radius: [
          { value: '180', dir: 'NE' },
          { value: '120', dir: 'SE' },
          { value: '120', dir: 'SW' },
          { value: '160', dir: 'NW' },
        ],
      },
    },
    Circle25ms: {
      Radius: '50',
      QuadrantRadii: {
        Radius: [
          { value: '60', dir: 'NE' },
          { value: '40', dir: 'SE' },
          { value: '40', dir: 'SW' },
          { value: '50', dir: 'NW' },
        ],
      },
    },
    ...overrides,
  };
}
function forecastFix(overrides = {}) {
  return {
    InitialTime: LAST_FIX_TIME,
    ForecastHour: '6',
    CoordinateLongitude: '153.7',
    CoordinateLatitude: '30.2',
    MaxWindSpeed: '25',
    MaxGustSpeed: '33',
    Pressure: '985',
    MovingSpeed: '66',
    MovingDirection: 'ENE',
    Circle15ms: { Radius: '150' },
    Radius70PercentProbability: '40',
    ...overrides,
  };
}
function typhoon(overrides = {}) {
  return {
    Year: '2026',
    TyphoonName: 'CEMPAKA',
    CwaTyphoonName: '查帕卡',
    CwaTdNo: '35',
    CwaTyNo: '31',
    AnalysisData: { Fix: [analysisFix(), lastFix()] },
    ForecastData: {
      Fix: [
        forecastFix(),
        // Real feed: a later forecast fix with no MaxWindSpeed/MaxGustSpeed
        // (storm forecast to become extratropical) — optional, must not throw.
        forecastFix({
          ForecastHour: '12',
          CoordinateLongitude: '157.7',
          CoordinateLatitude: '31.6',
          MaxWindSpeed: undefined,
          MaxGustSpeed: undefined,
          MovingSpeed: '69',
        }),
      ],
    },
    ...overrides,
  };
}
function payload(overrides = {}, typhoonOverrides = {}) {
  return {
    success: 'true',
    records: {
      dataid: 'C0034-005',
      TropicalCyclones: { TropicalCyclone: [typhoon(typhoonOverrides)] },
    },
    ...overrides,
  };
}
// forecastFix() spreads undefined values as explicit keys; strip them so the
// fixture matches what JSON.parse of a real response would actually produce
// (no key at all, not a key holding undefined).
function dropUndefined(value) {
  return JSON.parse(JSON.stringify(value));
}

test('real CWA shape parses: id, unit conversions, track, forecastPoints, classification', () => {
  const [storm] = parseCwaTyphoons(dropUndefined(payload()), LAST_FIX_UTC_MS);
  assert.equal(storm.id, 'wp312026');
  assert.equal(storm.name, '查帕卡');
  assert.equal(storm.nameEnglish, 'CEMPAKA');
  assert.equal(storm.basin, 'WP');
  assert.equal(storm.advisoryNumber, null);
  // Last AnalysisData.Fix: MaxWindSpeed 30 m/s -> 58 kt (round(30*1.94384)).
  assert.equal(storm.windKt, 58);
  assert.equal(storm.classification, 'TY1'); // 17.2 <= 30 <= 32.6
  assert.equal(storm.pressureHpa, 975);
  // MovingSpeed 54 km/h -> 29 kt (round(54*0.539957)).
  assert.deepEqual(storm.movement, { directionDegrees: 67.5, speedKt: 29 });
  assert.deepEqual(storm.position, { longitude: 149.9, latitude: 28.9 });
  assert.equal(storm.positionAt, '2026-11-11T06:00:00.000Z');
  assert.equal(storm.issuedAt, '2026-11-11T06:00:00.000Z');
  assert.deepEqual(storm.track, {
    type: 'LineString',
    coordinates: [
      [141.7, 26.0],
      [149.9, 28.9],
    ],
  });
  assert.equal(storm.forecastPoints.length, 2);
  assert.deepEqual(storm.forecastPoints[0], {
    position: { longitude: 153.7, latitude: 30.2 },
    tauHours: 6,
    windKt: 49, // 25 m/s -> round(25*1.94384) = 49
    gustKt: 64, // 33 m/s -> round(33*1.94384) = 64
  });
  // Second forecast fix has no MaxWindSpeed/MaxGustSpeed in the real feed.
  assert.deepEqual(storm.forecastPoints[1], {
    position: { longitude: 157.7, latitude: 31.6 },
    tauHours: 12,
    windKt: null,
    gustKt: null,
  });
  assert.equal(storm.cone, null);
  assert.equal(storm.advisoryUrl, null);
  assert.equal(storm.outlookUrl, null);
});

test('classification thresholds map windMs to CWA 4-tier scale', () => {
  const classify = (windMs) =>
    parseCwaTyphoons(
      dropUndefined(
        payload({}, { AnalysisData: { Fix: [lastFix({ MaxWindSpeed: String(windMs) })] } }),
      ),
      LAST_FIX_UTC_MS,
    )[0].classification;
  assert.equal(classify(17.1), 'TD');
  assert.equal(classify(17.2), 'TY1');
  assert.equal(classify(32.6), 'TY1');
  assert.equal(classify(32.7), 'TY2');
  assert.equal(classify(50.9), 'TY2');
  assert.equal(classify(51.0), 'TY3');
});

test('active reflects whether the last fix is at most 12 hours old at nowMs', () => {
  const [freshAtExactly12h] = parseCwaTyphoons(
    dropUndefined(payload()),
    LAST_FIX_UTC_MS + 12 * HOUR,
  );
  assert.equal(freshAtExactly12h.active, true);
  const [staleJustOver12h] = parseCwaTyphoons(
    dropUndefined(payload()),
    LAST_FIX_UTC_MS + 12 * HOUR + 1,
  );
  assert.equal(staleJustOver12h.active, false);
});

test('single AnalysisData.Fix yields no track (need at least 2 points for a line)', () => {
  const [storm] = parseCwaTyphoons(
    dropUndefined(payload({}, { AnalysisData: { Fix: [lastFix()] } })),
    LAST_FIX_UTC_MS,
  );
  assert.equal(storm.track, null);
});

test('optional Circle15ms/Circle25ms/ForecastData missing entirely does not throw', () => {
  const raw = payload();
  delete raw.records.TropicalCyclones.TropicalCyclone[0].ForecastData;
  for (const fix of raw.records.TropicalCyclones.TropicalCyclone[0].AnalysisData
    .Fix) {
    delete fix.Circle15ms;
    delete fix.Circle25ms;
  }
  const [storm] = parseCwaTyphoons(dropUndefined(raw), LAST_FIX_UTC_MS);
  assert.deepEqual(storm.forecastPoints, []);
  assert.equal(storm.track.type, 'LineString');
});

test('success not exactly the string "true" is rejected', () => {
  for (const success of [true, 'True', 1, undefined, null, 'false'])
    assert.throws(() =>
      parseCwaTyphoons(dropUndefined(payload({ success })), LAST_FIX_UTC_MS),
    );
});

test('malformed or oversized TropicalCyclone list is rejected', () => {
  for (const list of [
    null,
    {},
    'x',
    Array.from({ length: 65 }, () => typhoon()),
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined({
          success: 'true',
          records: { TropicalCyclones: { TropicalCyclone: list } },
        }),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('missing/malformed Year or CwaTyNo is rejected', () => {
  for (const overrides of [
    { Year: 2026 },
    { Year: '26' },
    { Year: '' },
    { CwaTyNo: 31 },
    { CwaTyNo: '' },
    { CwaTyNo: '1234' },
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(payload({}, overrides)),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('duplicate storm ids within one response are rejected', () => {
  const raw = payload();
  raw.records.TropicalCyclones.TropicalCyclone.push(typhoon());
  assert.throws(() => parseCwaTyphoons(dropUndefined(raw), LAST_FIX_UTC_MS));
});

test('empty or oversized AnalysisData.Fix is rejected', () => {
  for (const fix of [null, [], 'x', Array.from({ length: 513 }, lastFix)])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(payload({}, { AnalysisData: { Fix: fix } })),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('coordinates out of range or malformed on the last fix are rejected', () => {
  for (const overrides of [
    { CoordinateLongitude: '181' },
    { CoordinateLongitude: '-181' },
    { CoordinateLatitude: '91' },
    { CoordinateLatitude: '-91' },
    { CoordinateLongitude: 150 }, // not a string
    { CoordinateLongitude: 'abc' },
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(
          payload({}, { AnalysisData: { Fix: [lastFix(overrides)] } }),
        ),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('malformed DateTime shape or calendar-invalid date on the last fix is rejected', () => {
  for (const DateTime of [
    '2026-11-11T14:00:00Z', // missing explicit +HH:MM offset
    '2026-11-11 14:00:00+08:00', // missing T separator
    '2026-13-01T14:00:00+08:00', // month 13
    '2026-02-30T14:00:00+08:00', // Feb 30 does not exist
    '2026-11-11T25:00:00+08:00', // hour 25
    'not-a-date',
    123,
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(
          payload({}, { AnalysisData: { Fix: [lastFix({ DateTime })] } }),
        ),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('required numeric fields out of range on the last fix are rejected', () => {
  for (const overrides of [
    { MaxWindSpeed: '151' }, // > 150
    { MaxWindSpeed: null },
    { MaxWindSpeed: '' },
    { Pressure: '799' }, // < 800
    { Pressure: '1101' }, // > 1100
    { MovingSpeed: '301' }, // > 300
    { MovingSpeed: '-1' },
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(payload({}, { AnalysisData: { Fix: [lastFix(overrides)] } })),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('unrecognized MovingDirection compass abbreviation is rejected', () => {
  for (const MovingDirection of ['north', 'NNEE', '', 45, null])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(
          payload({}, { AnalysisData: { Fix: [lastFix({ MovingDirection })] } }),
        ),
        LAST_FIX_UTC_MS,
      ),
    );
});

test('missing or invalid name (CwaTyphoonName/TyphoonName both absent) is rejected', () => {
  assert.throws(() =>
    parseCwaTyphoons(
      dropUndefined(
        payload({}, { CwaTyphoonName: undefined, TyphoonName: undefined }),
      ),
      LAST_FIX_UTC_MS,
    ),
  );
});

test('malformed ForecastData.Fix (bad ForecastHour or coordinates) is rejected', () => {
  for (const overrides of [
    { ForecastHour: '241' }, // > 240
    { ForecastHour: null },
    { CoordinateLongitude: '181' },
  ])
    assert.throws(() =>
      parseCwaTyphoons(
        dropUndefined(
          payload({}, { ForecastData: { Fix: [forecastFix(overrides)] } }),
        ),
        LAST_FIX_UTC_MS,
      ),
    );
});
