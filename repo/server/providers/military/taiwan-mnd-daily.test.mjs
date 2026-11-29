import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlaActivityDetail } from './taiwan-mnd-daily.js';

// The three snippets below are the literal "1.Date:" / "2.PLA activities:"
// paragraphs as actually served by https://www.mnd.gov.tw on 2026-11-29,
// fetched with curl for sdd/taiwan-mnd-daily/proposal.md — not fabricated.
// The NOW epoch is fixed so the year-less "Mon. D" dates resolve the same
// way every run.
const NOW = Date.parse('2026-11-29T01:00:00Z');

const DETAIL_1128 = `<p>PLA activities in the waters and airspace around Taiwan</p>

<p>1.Date:<br />
6 a.m. Nov. 27 (Fri.) to 6 a.m. Nov. 28 (Sat.) (UTC+8)</p>

<p>2.PLA activities:<br />
33 sorties of PLA aircraft, 8 PLAN ships and 4 official ships operating around Taiwan were detected as of 6 a.m. (UTC+8) today. 27 out of 33 sorties crossed the median line of the Taiwan Strait and entered Taiwan’s northern, central, southwestern and eastern ADIZ. ROC Armed Forces have monitored the situation and employed CAP aircraft, Navy ships, and coastal missile systems in response to detected activities.</p>`;

// 11-27 and 11-26 both carry a trailing <br /><img .../> inside the same
// paragraph before </p> — this is the real shape that broke the first
// version of the parser's paragraph-boundary regex (it anchored on </p>
// directly and silently fell back to scanning the whole page).
const DETAIL_1127 = `<p>1.Date:<br />
6 a.m. Nov. 26 (Thu.) to 6 a.m. Nov. 27 (Fri.) (UTC+8)</p>

<p>2.PLA activities:<br />
1 sortie of PLA aircraft and 7 PLAN ships operating around Taiwan were detected as of 6 a.m. (UTC+8) today. 1 out of 1 sortie entered Taiwan’s southwestern and eastern ADIZ. ROC Armed Forces have monitored the situation and employed CAP aircraft, Navy ships, and coastal missile systems in response to detected activities.<br />
<img alt="" src="https://www.mnd.gov.tw/NewUpload/202611/1151127_PLA_air_activities_in_the_vicinity_of_Taiwan_240908.jpg" /></p>`;

const DETAIL_1126 = `<p>1.Date:<br />
6 a.m. Nov. 25 (Wed.) to 6 a.m. Nov. 26 (Thu.) (UTC+8)</p>

<p>2.PLA activities:<br />
2 sorties of PLA aircraft and 6 PLAN ships operating around Taiwan were detected as of 6 a.m. (UTC+8) today. 1 out of 2 sorties entered Taiwan’s southwestern ADIZ. ROC Armed Forces have monitored the situation and employed CAP aircraft, Navy ships, and coastal missile systems in response to detected activities.<br />
<img alt="" src="https://www.mnd.gov.tw/NewUpload/example.jpg" /></p>`;

test('2026-11-28: three-item list (aircraft, PLAN ships, official ships) with a median-line crossing', () => {
  const result = parsePlaActivityDetail(DETAIL_1128, NOW);
  assert.equal(result.aircraftSorties, 33);
  assert.equal(result.planShips, 8);
  assert.equal(result.officialShips, 4);
  assert.equal(result.adizEntries, 27);
  assert.equal(result.medianLineCrossings, 27);
  assert.equal(new Date(result.windowStart).toISOString(), '2026-11-26T22:00:00.000Z');
  assert.equal(new Date(result.windowEnd).toISOString(), '2026-11-27T22:00:00.000Z');
});

test('2026-11-27: two-item list (no official ships), no median-line crossing, trailing <br/><img> in paragraph', () => {
  const result = parsePlaActivityDetail(DETAIL_1127, NOW);
  assert.equal(result.aircraftSorties, 1);
  assert.equal(result.planShips, 7);
  assert.equal(result.officialShips, null);
  assert.equal(result.adizEntries, 1);
  assert.equal(result.medianLineCrossings, 0);
  assert.equal(new Date(result.windowStart).toISOString(), '2026-11-25T22:00:00.000Z');
  assert.equal(new Date(result.windowEnd).toISOString(), '2026-11-26T22:00:00.000Z');
});

test('2026-11-26: two-item list, partial ADIZ entry count distinct from sortie count', () => {
  const result = parsePlaActivityDetail(DETAIL_1126, NOW);
  assert.equal(result.aircraftSorties, 2);
  assert.equal(result.planShips, 6);
  assert.equal(result.officialShips, null);
  assert.equal(result.adizEntries, 1);
  assert.equal(result.medianLineCrossings, 0);
});

test('unparseable input returns all-null fields instead of throwing', () => {
  assert.doesNotThrow(() => parsePlaActivityDetail('<p>unexpected page layout</p>', NOW));
  const result = parsePlaActivityDetail('<p>unexpected page layout</p>', NOW);
  assert.deepEqual(result, {
    windowStart: null,
    windowEnd: null,
    aircraftSorties: null,
    planShips: null,
    officialShips: null,
    adizEntries: null,
    medianLineCrossings: null,
  });
});

test('empty/missing input does not throw', () => {
  assert.doesNotThrow(() => parsePlaActivityDetail(undefined, NOW));
  assert.doesNotThrow(() => parsePlaActivityDetail(null, NOW));
  assert.doesNotThrow(() => parsePlaActivityDetail('', NOW));
});
