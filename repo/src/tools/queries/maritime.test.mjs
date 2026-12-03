import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCatalog, coreTools } from '../index.js';
import { LiveSourceError } from '../../sources/live/contract.js';
import { createVesselSource } from '../../sources/live/standalone.js';
import { createToolServices } from '../services.js';
import { AISSTREAM_CACHE_MAX } from '../../../server/providers/vessels/ais-store.js';

const vessel = (id, latitude, longitude, extra = {}) => ({
  id,
  reference: id,
  latitude,
  longitude,
  name: `SHIP ${id}`,
  imo: '',
  type: 'Cargo',
  destination: '',
  speedMps: 6.17,
  courseDeg: 181.2,
  headingDeg: 180,
  observedAtMs: Date.UTC(2026, 0, 1),
  altitudeDatum: 'sea-surface',
  ...extra,
});
const records = [
  vessel('366999712', 37.81, -122.41, {
    name: 'GOLDEN BEAR',
    imo: '9123456',
    type: 'Passenger',
  }),
  vessel('538001234', 37.75, -122.3, {
    name: 'PACIFIC TRADER',
    imo: 'IMO7654321',
    type: 'Tanker',
    destination: 'OAKLAND',
  }),
  vessel('235000001', 51.5, 1.5),
];
const vessels = (extra = {}) => ({
  async getSnapshot() {
    return {
      records,
      source: 'AISStream',
      coverage: 'received AIS positions',
      observedAtMs: Date.UTC(2026, 0, 1),
      freshness: 'current',
      ...extra,
    };
  },
  async getTrack(mmsi) {
    return {
      records: [
        {
          latitude: 37.8,
          longitude: -122.4,
          observedAtMs: Date.UTC(2026, 0, 1, 1),
        },
        {
          latitude: 37.7,
          longitude: -122.5,
          observedAtMs: Date.UTC(2026, 0, 1, 0),
        },
        { latitude: 37.6, longitude: -122.6, observedAtMs: null },
      ].filter(() => mmsi === '366999712'),
      complete: false,
    };
  },
});
const bay = { lat: 37.78, lon: -122.4, radius_km: 20 };

test('vessels in an area are nearest first and filterable by type', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: vessels() },
  });
  const all = await catalog.call('vessels_in_area', { area: bay });
  assert.equal(all.summary, '2 vessels in 20 km around 37.780, -122.400.');
  assert.deepEqual(
    all.data.rows.map((row) => row.mmsi),
    ['366999712', '538001234'],
  );
  assert.deepEqual(all.data.rows[0], {
    mmsi: '366999712',
    name: 'GOLDEN BEAR',
    imo: '9123456',
    type: 'Passenger',
    destination: null,
    lat: 37.81,
    lon: -122.41,
    speed_mps: 6.2,
    course_deg: 181,
    heading_deg: 180,
    observed_at: '2026-01-01T00:00:00.000Z',
    distance_km: 3.4,
  });
  assert.equal(all.data.source, 'AISStream');
  const tankers = await catalog.call('vessels_in_area', {
    area: bay,
    type: 'tanker',
  });
  assert.equal(
    tankers.summary,
    '1 tanker vessel in 20 km around 37.780, -122.400.',
  );
  const stale = composeCatalog({
    tools: coreTools,
    services: { vessels: vessels({ freshness: 'stale' }) },
  });
  assert.match(
    (await stale.call('vessels_in_area', { area: bay })).summary,
    /\(data may be stale\)\.$/,
  );
});

test('vessels are found by exactly one identifier', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: vessels() },
  });
  assert.deepEqual(
    (await catalog.call('find_vessel', { mmsi: '366999712' })).data.rows.map(
      (row) => row.name,
    ),
    ['GOLDEN BEAR'],
  );
  assert.deepEqual(
    (await catalog.call('find_vessel', { imo: '7654321' })).data.rows.map(
      (row) => row.mmsi,
    ),
    ['538001234'],
  );
  const byName = await catalog.call('find_vessel', { name: 'trader' });
  assert.equal(byName.summary, 'Found 1 vessel with name trader.');
  assert.equal(
    (await catalog.call('find_vessel', { mmsi: '99999' })).summary,
    'No vessel with mmsi 99999 is currently reported.',
  );
  await assert.rejects(
    catalog.call('find_vessel', { mmsi: '366999712', name: 'xy' }),
    /exactly one/,
  );
  await assert.rejects(
    catalog.call('find_vessel', { mmsi: 'abc' }),
    /must match/,
  );
});

test('vessel tracks are ordered and drop untimed positions', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: vessels() },
  });
  const track = await catalog.call('get_vessel_track', { mmsi: '366999712' });
  assert.equal(
    track.summary,
    '2 positions for 366999712 from 2026-01-01T00:00:00.000Z to 2026-01-01T01:00:00.000Z.',
  );
  assert.deepEqual(
    track.data.points.map((point) => point.lat),
    [37.7, 37.8],
  );
  assert.equal(
    (await catalog.call('get_vessel_track', { mmsi: '235000001' })).summary,
    'No recent track is available for 235000001.',
  );
});

test('a missing AIS key surfaces as an unavailable feed', async () => {
  const keyless = {
    getSnapshot: async () => {
      throw new LiveSourceError('unavailable', 'AISSTREAM_API_KEY not set');
    },
  };
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: keyless },
  });
  await assert.rejects(
    catalog.call('vessels_in_area', { area: bay }),
    (error) =>
      error.code === 'unavailable' &&
      error.message === 'AISSTREAM_API_KEY not set',
  );
});

const kaohsiung = { lat: 22.6, lon: 120.3, radius_km: 20 };
const keylessAis = {
  getSnapshot: async () => {
    throw new LiveSourceError('unavailable', 'AISSTREAM_API_KEY not set');
  },
};
const taiwan = (rows) => ({
  getSnapshot: async () => ({
    rows,
    source: 'MOTC Taiwan MPB',
    observedAtMs: Date.UTC(2026, 0, 1),
    freshness: 'live',
  }),
});
const taiwanShip = vessel('416000001', 22.6, 120.3);
const unavailable = (error) =>
  error.code === 'unavailable' && error.message === 'AISSTREAM_API_KEY not set';
const PARTIAL = /\(global AIS unavailable; Taiwan MPB data only\)\.$/;
const fallback = (rows = [taiwanShip], ais = keylessAis) =>
  composeCatalog({
    tools: coreTools,
    services: { vessels: ais, taiwanVessels: taiwan(rows) },
  });

test('without global AIS, a covered area answers from Taiwan data', async () => {
  const cargo = await fallback().call('vessels_in_area', {
    area: kaohsiung,
    type: 'cargo',
  });
  assert.equal(cargo.data.total, 1);
  const tanker = await fallback().call('vessels_in_area', {
    area: kaohsiung,
    type: 'tanker',
  });
  assert.equal(tanker.data.total, 0);
  const found = await fallback().call('find_vessel', { mmsi: '416000001' });
  assert.equal(found.data.total, 1);
});

test('answers from Taiwan data alone say global AIS is missing', async () => {
  const area = await fallback().call('vessels_in_area', { area: kaohsiung });
  assert.match(area.summary, PARTIAL);
  const found = await fallback().call('find_vessel', { mmsi: '416000001' });
  assert.match(found.summary, PARTIAL);
  const healthy = fallback([taiwanShip], vessels());
  const normal = await healthy.call('vessels_in_area', { area: bay });
  assert.doesNotMatch(normal.summary, /global AIS unavailable/);
});

test('without global AIS, an uncovered area is unavailable', async () => {
  await assert.rejects(
    fallback().call('vessels_in_area', { area: bay }),
    unavailable,
  );
  await assert.rejects(
    fallback([]).call('vessels_in_area', { area: kaohsiung }),
    unavailable,
  );
});

test('without global AIS, an unmatched vessel search is unavailable', async () => {
  await assert.rejects(
    fallback().call('find_vessel', { mmsi: '366999712' }),
    unavailable,
  );
});

test('an aborted vessel query rejects instead of answering', async () => {
  for (const aborted of ['vessels', 'taiwanVessels']) {
    const controller = new AbortController();
    const services = { vessels: vessels(), taiwanVessels: taiwan([]) };
    services[aborted] = {
      getSnapshot: async () => {
        controller.abort();
        throw controller.signal.reason;
      },
    };
    await assert.rejects(
      composeCatalog({ tools: coreTools, services }).call(
        'vessels_in_area',
        { area: bay },
        { signal: controller.signal },
      ),
      { name: 'AbortError' },
      aborted,
    );
  }
});

// The real Taiwan adapter over a fake `/api/taiwan-vessels` answer.
const mpb = (status, ships = ['416000001']) =>
  createToolServices({
    appUrl: 'http://localhost',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          rows: ships.map((mmsi) => ({
            mmsi,
            lat: 22.6,
            lon: 120.3,
            type: 'Cargo',
            categoryKey: 'cargo',
            name: 'TW ONE',
          })),
          data_health: { status },
          lastUpdated: new Date(0).toISOString(),
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  }).taiwanVessels;
const queries = (taiwanVessels, ais = vessels()) =>
  composeCatalog({
    tools: coreTools,
    services: { vessels: ais, ...(taiwanVessels ? { taiwanVessels } : {}) },
  });
const STALE = /\(data may be stale\)\.$/;
const silentAis = vessels({ records: [], freshness: 'stale' });

test('a healthy Taiwan feed reads as live', async () => {
  const answer = await queries(mpb('ok')).call('taiwan_vessels_in_area', {});
  assert.equal(answer.data.freshness, 'live');
  assert.doesNotMatch(answer.summary, STALE);
});

test('a Taiwan feed that never answered is unavailable', async () => {
  await assert.rejects(
    queries(mpb('source_error', [])).call('taiwan_vessels_in_area', {}),
    { code: 'unavailable' },
  );
});

test('retained Taiwan ships read as stale', async () => {
  const catalog = queries(mpb('stale'));
  for (const [tool, args] of [
    ['taiwan_vessels_in_area', {}],
    ['vessels_in_area', { area: kaohsiung }],
    ['find_vessel', { mmsi: '416000001' }],
  ]) {
    const answer = await catalog.call(tool, args);
    assert.equal(answer.data.freshness, 'stale', tool);
    assert.match(answer.summary, STALE, tool);
  }
});

test('stale Taiwan data does not age an area it has no ship in', async () => {
  const answer = await queries(mpb('stale')).call('vessels_in_area', {
    area: bay,
  });
  assert.equal(answer.data.freshness, 'current');
  assert.doesNotMatch(answer.summary, STALE);
});

test('a global feed that delivers nothing counts as failed', async () => {
  const catalog = queries(mpb('ok'), silentAis);
  await assert.rejects(catalog.call('vessels_in_area', { area: bay }), {
    code: 'unavailable',
  });
  const answer = await catalog.call('vessels_in_area', { area: kaohsiung });
  assert.match(answer.summary, PARTIAL);
  assert.deepEqual(answer.data.unavailable_feeds, ['global AIS']);
});

test('retained global positions stay stale beside live Taiwan data', async () => {
  const catalog = queries(mpb('ok'), vessels({ freshness: 'stale' }));
  const answer = await catalog.call('vessels_in_area', { area: bay });
  assert.equal(answer.data.freshness, 'stale');
  assert.match(answer.summary, STALE);
});

test('a missing feed is named, and only when one is missing', async () => {
  const healthy = await queries(mpb('ok')).call('vessels_in_area', {
    area: bay,
  });
  assert.equal(healthy.data.unavailable_feeds, undefined);
  const alone = await queries(null).call('vessels_in_area', { area: bay });
  assert.equal(alone.data.unavailable_feeds, undefined);
  for (const [tool, args] of [
    ['vessels_in_area', { area: bay }],
    ['find_vessel', { mmsi: '366999712' }],
  ]) {
    const answer = await queries(mpb('source_error', [])).call(tool, args);
    assert.deepEqual(answer.data.unavailable_feeds, ['Taiwan MPB'], tool);
  }
  const keyless = await fallback().call('find_vessel', { mmsi: '416000001' });
  assert.deepEqual(keyless.data.unavailable_feeds, ['global AIS']);
});

test('an unmatched search rests on every feed it searched', async () => {
  const answer = await queries(mpb('stale')).call('find_vessel', {
    mmsi: '999999999',
  });
  assert.equal(answer.data.total, 0);
  assert.equal(answer.data.freshness, 'stale');
  assert.match(answer.summary, STALE);
});

test('an area answered with fresh Taiwan ships reads as live', async () => {
  const answer = await queries(mpb('ok')).call('vessels_in_area', {
    area: kaohsiung,
  });
  assert.equal(answer.data.freshness, 'live');
});

test('vessel searches ask for every vessel the server retains', async () => {
  const requested = [];
  const source = createVesselSource({
    origin: () => 'http://localhost',
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams.get('maxRows'));
      return Response.json({ rows: [], source: 'AISStream', status: 'live' });
    },
  });
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: source },
  });
  await catalog.call('find_vessel', { mmsi: '366999712' });
  await catalog.call('vessels_in_area', { area: bay });
  assert.equal(requested.length, 2);
  for (const maxRows of requested)
    assert.ok(Number(maxRows) >= AISSTREAM_CACHE_MAX, maxRows);
});

test('an area search names its area to the server; a vessel lookup asks for every vessel', async () => {
  const requested = [];
  const source = createVesselSource({
    origin: () => 'http://localhost',
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams);
      return Response.json({ rows: [], source: 'AISStream', status: 'live' });
    },
  });
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: source },
  });
  await catalog.call('vessels_in_area', { area: bay });
  await catalog.call('find_vessel', { mmsi: '366999712' });
  const [area, lookup] = requested;
  assert.equal(area.get('lat'), '37.78000');
  assert.equal(area.get('lon'), '-122.40000');
  assert.equal(area.get('radius_km'), '20.0');
  assert.equal(lookup.has('lat'), false);
  assert.equal(lookup.has('radius_km'), false);
});

test('AIS type 0 (not available) is counted as unknown, not as a type', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      vessels: vessels({
        records: [
          vessel('366000001', 37.78, -122.4, { type: '0' }),
          vessel('366000002', 37.79, -122.41, { type: '0' }),
          vessel('366000003', 37.77, -122.39, { type: 'Cargo' }),
          vessel('366000004', 37.76, -122.38, { type: 'Tanker' }),
        ],
      }),
    },
  });
  const result = await catalog.call('vessels_in_area', {
    area: bay,
    group_by: 'type',
  });
  assert.deepEqual(result.data.breakdown, {
    field: 'type',
    groups: [
      { value: 'Cargo', count: 1 },
      { value: 'Tanker', count: 1 },
    ],
    other_count: 0,
    unknown_count: 2,
  });
  assert.match(
    result.summary,
    /most by type: Cargo \(1\), Tanker \(1\); 2 unknown\./,
  );
  assert.doesNotMatch(result.summary, /0 \(/);
  assert.equal(
    result.data.rows.find((row) => row.mmsi === '366000001').type,
    null,
  );
});

test('numeric AIS ship-type codes group and filter by their family', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      vessels: vessels({
        records: [
          vessel('366000001', 37.78, -122.4, { type: '70' }),
          vessel('366000002', 37.79, -122.41, { type: '74' }),
          vessel('366000003', 37.77, -122.39, { type: '79' }),
          vessel('366000004', 37.76, -122.38, { type: '80' }),
          vessel('366000005', 37.75, -122.37, { type: '52' }),
        ],
      }),
    },
  });
  const grouped = await catalog.call('vessels_in_area', {
    area: bay,
    group_by: 'type',
  });
  assert.deepEqual(grouped.data.breakdown.groups, [
    { value: 'CARGO', count: 3 },
    { value: 'TANKER', count: 1 },
    { value: 'TUG', count: 1 },
  ]);
  const tankers = await catalog.call('vessels_in_area', {
    area: bay,
    type: 'tanker',
  });
  assert.deepEqual(
    tankers.data.rows.map((row) => [row.mmsi, row.type]),
    [['366000004', 'TANKER']],
  );
});

test('reserved AIS ship-type codes 100 to 255 count as unknown', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      vessels: vessels({
        records: [
          vessel('366000001', 37.78, -122.4, { type: '100' }),
          vessel('366000002', 37.79, -122.41, { type: '255' }),
          vessel('366000003', 37.77, -122.39, { type: '70' }),
        ],
      }),
    },
  });
  const result = await catalog.call('vessels_in_area', {
    area: bay,
    group_by: 'type',
  });
  assert.deepEqual(result.data.breakdown.groups, [
    { value: 'CARGO', count: 1 },
  ]);
  assert.equal(result.data.breakdown.unknown_count, 2);
  assert.doesNotMatch(result.summary, /\b(100|255) \(/);
});

test('find_vessel answers carry normalized types and destinations', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      vessels: vessels({
        records: [
          vessel('366000001', 37.78, -122.4, {
            type: '71',
            destination: '---',
          }),
          vessel('366000002', 37.79, -122.41, {
            type: '0',
            destination: 'NLRTM',
          }),
        ],
      }),
    },
  });
  const cargo = await catalog.call('find_vessel', { mmsi: '366000001' });
  assert.deepEqual(
    cargo.data.rows.map((row) => [row.type, row.destination]),
    [['CARGO', null]],
  );
  const unknown = await catalog.call('find_vessel', { mmsi: '366000002' });
  assert.deepEqual(
    unknown.data.rows.map((row) => [row.type, row.destination]),
    [[null, 'NLRTM']],
  );
});

test('a destination with no letters counts as unknown', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      vessels: vessels({
        records: [
          vessel('366000001', 37.78, -122.4, { destination: '0' }),
          vessel('366000002', 37.79, -122.41, { destination: '---' }),
          vessel('366000003', 37.77, -122.39, { destination: 'NLRTM' }),
        ],
      }),
    },
  });
  const result = await catalog.call('vessels_in_area', {
    area: bay,
    group_by: 'destination',
  });
  assert.deepEqual(result.data.breakdown.groups, [
    { value: 'NLRTM', count: 1 },
  ]);
  assert.equal(result.data.breakdown.unknown_count, 2);
});

test('vessels in an area can be counted by destination with a speed summary', async () => {
  const catalog = composeCatalog({
    tools: coreTools,
    services: { vessels: vessels() },
  });
  const result = await catalog.call('vessels_in_area', {
    area: bay,
    group_by: 'destination',
    stats: true,
  });
  assert.equal(
    result.summary,
    '2 vessels in 20 km around 37.780, -122.400; most by destination: OAKLAND (1); 1 unknown.',
  );
  assert.deepEqual(result.data.breakdown, {
    field: 'destination',
    groups: [{ value: 'OAKLAND', count: 1 }],
    other_count: 0,
    unknown_count: 1,
  });
  assert.deepEqual(result.data.stats, {
    speed_mps: { count: 2, min: 6.2, median: 6.2, mean: 6.2, max: 6.2 },
  });
});

test('taiwan_vessel_track reports stats, loiter flag and requests the hours window', async () => {
  const requested = [];
  const stored = {
    mmsi: '416460000',
    name: 'DER YUN',
    thinned: false,
    points: [
      { t: Date.UTC(2026, 10, 4, 2), lat: 22.6, lon: 120.2, s: 0.2, c: 10 },
      { t: Date.UTC(2026, 10, 4, 1), lat: 22.5, lon: 120.1, s: 1.5, c: null },
    ],
    stats: {
      distanceKm: 12.345,
      avgSpeedKn: 0.85,
      maxSpeedKn: 1.5,
      spanMs: 3_600_000,
      netDisplacementKm: 1,
      straightness: 0.081,
      loiter: true,
    },
  };
  const catalog = composeCatalog({
    tools: coreTools,
    services: {
      taiwanVessels: {
        async getTrack(mmsi, options) {
          requested.push([mmsi, options.hours]);
          return stored;
        },
      },
    },
  });
  const result = await catalog.call('taiwan_vessel_track', {
    mmsi: '416460000',
    hours: 6,
  });
  assert.deepEqual(requested, [['416460000', 6]]);
  assert.match(
    result.summary,
    /2 positions for 416460000 \(DER YUN\).*12\.3 km; possible loitering/,
  );
  assert.equal(result.data.stats.loiter, true);
  assert.equal(result.data.stats.span_minutes, 60);
  assert.deepEqual(
    result.data.points.map((p) => p.time),
    ['2026-11-04T01:00:00.000Z', '2026-11-04T02:00:00.000Z'],
  );
  await assert.rejects(
    catalog.call('taiwan_vessel_track', { mmsi: '416460000', hours: 5 }),
  );
});
