/**
 * Taiwan MND (國防部) Daily "PLA Activities" Official Summary Provider
 *
 * Scrapes the Ministry of National Defense's official English press-release
 * list for cross-strait military activity:
 * https://www.mnd.gov.tw/en/news/plaactlist
 *
 * This is a once-a-day official aggregate (aircraft sorties / PLAN ships /
 * official ships / ADIZ entries / median-line crossings for the prior 6am-
 * to-6am Taiwan-time window), not a live feed — the latest entry is always
 * roughly a day old. See sdd/taiwan-mnd-daily/proposal.md for the real
 * wording samples this parser is built from.
 */

const MONTH_INDEX = Object.freeze({
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
});

/** 6am Taiwan time (UTC+8) on the given UTC calendar (month, day) in `year`, as epoch ms. */
function taiwan6amEpoch(year, monthIndex, day) {
  return Date.UTC(year, monthIndex, day, 6 - 8, 0, 0);
}

/**
 * Resolve the "Mon. D" pair from the Date section into a concrete epoch,
 * inferring the year from `now` (the page text carries no year). If the
 * naive same-year guess lands more than 3 days in the future — the one
 * realistic case being a Dec/Jan boundary — fall back to the previous year.
 */
function resolveWindowEpoch(monthName, day, now) {
  const monthIndex = MONTH_INDEX[monthName.slice(0, 3).toLowerCase()];
  if (monthIndex === undefined) return null;
  const dayNum = Number(day);
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return null;
  const nowDate = new Date(now);
  let year = nowDate.getUTCFullYear();
  let epoch = taiwan6amEpoch(year, monthIndex, dayNum);
  if (epoch - now > 3 * 24 * 60 * 60 * 1000) {
    year -= 1;
    epoch = taiwan6amEpoch(year, monthIndex, dayNum);
  }
  return epoch;
}

/**
 * Pure text parser for one MND "PLA activities" detail page. Takes the raw
 * HTML (or plain text — it only ever looks inside the "1.Date:" and
 * "2.PLA activities:" paragraphs, which carry no nested tags in every
 * sample seen) and returns the aggregate numbers, or `null` per field when
 * that field's sentence isn't found — never throws, since this is scraping
 * a page that can change wording without notice.
 * @param {string} html
 * @param {number} [now] - epoch ms, for resolving the year-less "Mon. D" dates.
 */
export function parsePlaActivityDetail(html, now = Date.now()) {
  const text = String(html || '');

  const result = {
    windowStart: null,
    windowEnd: null,
    aircraftSorties: null,
    planShips: null,
    officialShips: null,
    adizEntries: null,
    medianLineCrossings: null,
  };

  const dateMatch = text.match(
    /1\.\s*Date:\s*(?:<br\s*\/?>)?\s*6\s*a\.m\.\s+([A-Za-z]+)\.?\s+(\d{1,2})\s*\([A-Za-z]+\.?\)\s+to\s+6\s*a\.m\.\s+([A-Za-z]+)\.?\s+(\d{1,2})\s*\([A-Za-z]+\.?\)\s*\(UTC\+8\)/i,
  );
  if (dateMatch) {
    const [, startMonth, startDay, endMonth, endDay] = dateMatch;
    result.windowStart = resolveWindowEpoch(startMonth, startDay, now);
    result.windowEnd = resolveWindowEpoch(endMonth, endDay, now);
  }

  // Stop at the first tag after the lead-in, whatever it is (a trailing
  // `<br />` before an embedded image is common, not just `</p>`) — that
  // boundary alone is enough to isolate the sentence from the rest of the
  // page without needing to anchor on which tag closes the paragraph.
  const activitiesMatch = text.match(
    /2\.\s*PLA activities:\s*(?:<br\s*\/?>)?\s*([^<]+)/i,
  );
  const activitiesText = activitiesMatch ? activitiesMatch[1] : text;

  const countsMatch = activitiesText.match(
    /(\d+)\s+sorties?\s+of\s+PLA\s+aircraft,?\s*(?:and\s+)?(\d+)\s+PLAN\s+ships?(?:\s+and\s+(\d+)\s+official\s+ships?)?\s+operating\s+around\s+Taiwan\s+were\s+detected/i,
  );
  if (countsMatch) {
    result.aircraftSorties = Number(countsMatch[1]);
    result.planShips = Number(countsMatch[2]);
    result.officialShips = countsMatch[3] !== undefined ? Number(countsMatch[3]) : null;
  }

  const adizMatch = activitiesText.match(
    /(\d+)\s+out of\s+(\d+)\s+sorties?\s+(crossed the median line of the Taiwan Strait and\s+)?entered Taiwan.s\s+[a-z, ]+?\s+ADIZ/i,
  );
  if (adizMatch) {
    const entries = Number(adizMatch[1]);
    result.adizEntries = entries;
    result.medianLineCrossings = adizMatch[3] ? entries : 0;
  }

  return result;
}

const LIST_URL = 'https://www.mnd.gov.tw/en/news/plaactlist';
const DETAIL_URL_BASE = 'https://www.mnd.gov.tw/en/News/PLAAct/';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // once a day — the source itself only updates daily

const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)',
  Accept: 'text/html',
};

async function fetchText(url) {
  const res = await fetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

/** The newest entry's numeric id from the list page, or `null` if none is found. */
export function findLatestEntryId(listHtml) {
  const match = String(listHtml || '').match(/\/en\/News\/PLAAct\/(\d+)/i);
  return match ? match[1] : null;
}

let _cached = null;
let _lastFetchTime = 0;
let _fetchingPromise = null;
let _sourceError = false;

export async function getTaiwanMndDaily() {
  const now = Date.now();
  if (_lastFetchTime > 0 && now - _lastFetchTime < CACHE_TTL_MS) return _cached;
  if (_fetchingPromise) return _fetchingPromise;

  _fetchingPromise = (async () => {
    try {
      const listHtml = await fetchText(LIST_URL);
      const id = findLatestEntryId(listHtml);
      if (!id) throw new Error('No PLA activity entry link found on list page');

      const sourceUrl = `${DETAIL_URL_BASE}${id}`;
      const detailHtml = await fetchText(sourceUrl);
      const parsed = parsePlaActivityDetail(detailHtml, now);

      _sourceError = false;
      _cached = {
        ...parsed,
        sourceUrl,
        fetchedAt: new Date(now).toISOString(),
      };
      _lastFetchTime = now;
      return _cached;
    } catch (err) {
      _sourceError = true;
      console.warn('[Taiwan MND Daily] Fetch failed:', err.message);
      return _cached;
    } finally {
      _fetchingPromise = null;
    }
  })();

  return _fetchingPromise;
}

/**
 * Vite plugin: Taiwan MND Daily PLA Activity Summary Proxy
 * Mounts at `/api/taiwan-mnd-daily`
 */
export function taiwanMndDailyProxy() {
  function install(middlewares) {
    middlewares.use('/api/taiwan-mnd-daily', async (req, res) => {
      res.setHeader('X-Feed-Source', 'MND-Taiwan-PLA-Activities');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');

      const data = await getTaiwanMndDaily();
      if (!data) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: null, sourceError: _sourceError }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({ data, sourceError: _sourceError }));
    });
  }

  return {
    name: 'taiwan-mnd-daily-proxy',
    configureServer(server) {
      install(server.middlewares);
    },
    configurePreviewServer(server) {
      install(server.middlewares);
    },
  };
}
