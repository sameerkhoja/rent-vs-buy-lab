const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 4174);
const ROOT = __dirname;

const ZHVI_URL =
  "https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv";
const ZORI_URL = "https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv";

const cache = new Map();

const bedroomRentColumns = {
  0: "B25031002",
  1: "B25031003",
  2: "B25031004",
  3: "B25031005",
  4: "B25031006",
  5: "B25031007",
};

const climateInsuranceMultipliers = {
  FL: 2.25,
  LA: 2.1,
  TX: 1.75,
  OK: 1.65,
  MS: 1.55,
  AL: 1.5,
  CA: 1.45,
  CO: 1.35,
  NJ: 1.3,
  NY: 1.25,
};

function send(res, status, body, type = "application/json") {
  const cacheControl =
    type === "application/json" || type.includes("text/html") || type.includes("text/css") || type.includes("javascript")
      ? "no-store"
      : "public, max-age=300";
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": cacheControl,
  });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (response) => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Request failed with ${response.statusCode}`));
          response.resume();
          return;
        }
        let data = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          data += chunk;
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

function parseCsvLine(line) {
  const cells = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];
    if (char === '"' && quoted && next === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(value);
      value = "";
    } else {
      value += char;
    }
  }
  cells.push(value);
  return cells;
}

function findZillowRow(url, zip) {
  const cacheKey = `${url}:${zip}`;
  if (cache.has(cacheKey)) return Promise.resolve(cache.get(cacheKey));

  return new Promise((resolve, reject) => {
    let header;
    let settled = false;
    const request = https.get(url, (response) => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error(`Zillow CSV failed with ${response.statusCode}`));
        response.resume();
        return;
      }

      const lines = readline.createInterface({ input: response });
      lines.on("line", (line) => {
        if (!header) {
          header = parseCsvLine(line);
          return;
        }
        if (!line.includes(`,${zip},zip,`)) return;
        const row = parseCsvLine(line);
        const result = { header, row };
        cache.set(cacheKey, result);
        settled = true;
        lines.close();
        request.destroy();
        resolve(result);
      });
      lines.on("close", () => {
        if (!settled) {
          settled = true;
          cache.set(cacheKey, null);
          resolve(null);
        }
      });
    });
    request.on("error", (error) => {
      if (!settled) reject(error);
    });
  });
}

function cleanEstimate(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function annualizedGrowth(rowData, lookbackMonths = 60) {
  if (!rowData) return null;
  const { header, row } = rowData;
  const dateIndexes = header
    .map((column, index) => (/^\d{4}-\d{2}-\d{2}$/.test(column) ? index : -1))
    .filter((index) => index >= 0);
  const latestIndex = [...dateIndexes].reverse().find((index) => cleanEstimate(row[index]));
  if (!latestIndex) return null;

  const targetIndex = Math.max(dateIndexes[0], latestIndex - lookbackMonths);
  let startIndex = targetIndex;
  while (startIndex < latestIndex && !cleanEstimate(row[startIndex])) startIndex += 1;

  const latest = cleanEstimate(row[latestIndex]);
  const start = cleanEstimate(row[startIndex]);
  const months = latestIndex - startIndex;
  if (!latest || !start || months < 12) return null;

  return {
    latest,
    start,
    months,
    latestDate: header[latestIndex],
    startDate: header[startIndex],
    annualPct: ((latest / start) ** (12 / months) - 1) * 100,
  };
}

function chooseBedroomRent(table, beds) {
  const estimates = table?.estimate || {};
  const normalizedBeds = Math.min(5, Math.max(0, Math.round(Number(beds) || 2)));
  return cleanEstimate(estimates[bedroomRentColumns[normalizedBeds]]) || cleanEstimate(estimates.B25031001);
}

function stateFromZillow(rowData, acsName) {
  if (rowData?.header && rowData?.row) {
    const stateIndex = rowData.header.indexOf("State");
    if (stateIndex >= 0 && rowData.row[stateIndex]) return rowData.row[stateIndex];
  }
  const match = acsName?.match(/,\s*([A-Z]{2})$/);
  return match ? match[1] : "";
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function estimateInsuranceMonthly(homeValue, state) {
  const baseRate = 0.0038;
  const multiplier = climateInsuranceMultipliers[state] || 1;
  return Math.round(((homeValue * baseRate * multiplier) / 12) / 10) * 10;
}

function estimateInsuranceGrowthPct(state) {
  if (["FL", "LA", "TX", "OK", "MS", "AL", "CA", "CO"].includes(state)) return 6.5;
  if (["NY", "NJ", "MA", "WA"].includes(state)) return 4.8;
  return 3.8;
}

function estimatePropertyTaxGrowthPct(state, homeGrowthPct) {
  if (state === "CA") return Math.min(2, Math.max(0, homeGrowthPct));
  if (["TX", "FL", "NJ", "IL"].includes(state)) return Math.min(6, Math.max(1.5, homeGrowthPct * 0.75));
  return Math.min(5, Math.max(1.5, homeGrowthPct * 0.65));
}

function estimateHoaMonthly(homeValue, state) {
  const expensiveMarketBump = ["CA", "NY", "NJ", "MA", "WA"].includes(state) ? 1.25 : 1;
  const monthly = homeValue * 0.00024 * expensiveMarketBump;
  return Math.max(75, Math.min(750, Math.round(monthly / 25) * 25));
}

function fallbackMarket(zip) {
  const seed = Number(zip || 90210);
  return {
    name: `${zip || "Custom"} ZIP estimate`,
    homePrice: 420000 + (seed % 85) * 9500,
    monthlyRent: 1700 + (seed % 45) * 65,
    propertyTaxPct: 1.25 + (seed % 60) / 100,
    insuranceMonthly: 180 + (seed % 14) * 15,
    hoaMonthly: 90 + (seed % 9) * 35,
    homeAppreciationPct: 2.3 + (seed % 24) / 10,
    rentGrowthPct: 2.4 + (seed % 20) / 10,
    propertyTaxGrowthPct: 3,
    insuranceGrowthPct: 4.5,
    source: "Fallback estimate",
    sourceText: "Public data fetch failed; values are deterministic local estimates.",
  };
}

async function buildMarket(zip, beds) {
  const digits = String(zip || "").replace(/\D/g, "");
  if (digits.length !== 5) throw new Error("Enter a 5 digit ZIP code.");

  const geoId = `86000US${digits}`;
  const acsUrl = `https://api.censusreporter.org/1.0/data/show/latest?table_ids=B25077,B25031,B25103,B25090,B25081&geo_ids=${geoId}`;
  const [acs, zhviRow, zoriRow] = await Promise.all([
    fetchJson(acsUrl),
    findZillowRow(ZHVI_URL, digits).catch(() => null),
    findZillowRow(ZORI_URL, digits).catch(() => null),
  ]);

  const geo = acs.geography?.[geoId];
  const tables = acs.data?.[geoId];
  const acsHomePrice = cleanEstimate(tables?.B25077?.estimate?.B25077001);
  const acsBedroomRent = chooseBedroomRent(tables?.B25031, beds);
  if (!acsHomePrice || !acsBedroomRent) throw new Error("ACS did not return usable home price and rent estimates.");

  const homeGrowth = annualizedGrowth(zhviRow);
  const rentGrowth = annualizedGrowth(zoriRow);
  const state = stateFromZillow(zhviRow || zoriRow, geo?.name);
  const homePrice = homeGrowth?.latest || acsHomePrice;
  const zoriRent = rentGrowth?.latest;
  const monthlyRent = zoriRent ? (zoriRent * acsBedroomRent) / cleanEstimate(tables?.B25031?.estimate?.B25031001) : acsBedroomRent;
  const taxEstimate = tables?.B25090?.estimate || {};
  const mortgageEstimate = tables?.B25081?.estimate || {};
  const mortgageTaxPerOwner =
    cleanEstimate(taxEstimate.B25090002) && cleanEstimate(mortgageEstimate.B25081002)
      ? cleanEstimate(taxEstimate.B25090002) / cleanEstimate(mortgageEstimate.B25081002)
      : null;
  const allTaxPerOwner =
    cleanEstimate(taxEstimate.B25090001) && cleanEstimate(mortgageEstimate.B25081001)
      ? cleanEstimate(taxEstimate.B25090001) / cleanEstimate(mortgageEstimate.B25081001)
      : null;
  const medianTax = cleanEstimate(tables?.B25103?.estimate?.B25103002) || cleanEstimate(tables?.B25103?.estimate?.B25103001);
  const annualTax = mortgageTaxPerOwner || allTaxPerOwner || medianTax;
  const propertyTaxPct = annualTax ? clamp((annualTax / acsHomePrice) * 100, 0.15, 3.8) : 1.2;

  return {
    name: geo?.name || digits,
    release: acs.release?.name || "ACS latest",
    source: "ACS + Zillow Research",
    sourceText: `${acs.release?.name || "ACS latest"} for taxes/bedroom rent; Zillow ZIP history for current value and growth.`,
    homePrice: Math.round(homePrice / 10000) * 10000,
    monthlyRent: Math.round(monthlyRent / 100) * 100,
    propertyTaxPct: Number(propertyTaxPct.toFixed(2)),
    insuranceMonthly: estimateInsuranceMonthly(homePrice, state),
    hoaMonthly: estimateHoaMonthly(homePrice, state),
    homeAppreciationPct: Number(clamp(homeGrowth?.annualPct ?? 3.0, -5, 12).toFixed(1)),
    rentGrowthPct: Number(clamp(rentGrowth?.annualPct ?? 3.0, -5, 12).toFixed(1)),
    propertyTaxGrowthPct: Number(estimatePropertyTaxGrowthPct(state, homeGrowth?.annualPct ?? 3.0).toFixed(1)),
    insuranceGrowthPct: estimateInsuranceGrowthPct(state),
    details: {
      state,
      acsHomePrice,
      acsBedroomRent,
      zillowHomeValue: homeGrowth?.latest || null,
      zillowRentIndex: rentGrowth?.latest || null,
      homeGrowthWindow: homeGrowth ? `${homeGrowth.startDate} to ${homeGrowth.latestDate}` : null,
      rentGrowthWindow: rentGrowth ? `${rentGrowth.startDate} to ${rentGrowth.latestDate}` : null,
      estimatedAnnualPropertyTax: annualTax || null,
    },
  };
}

async function handleApi(req, res, url) {
  const zip = url.searchParams.get("zip");
  const beds = Number(url.searchParams.get("beds") || 2);
  const key = `market:${zip}:${beds}`;
  if (cache.has(key)) {
    send(res, 200, cache.get(key));
    return;
  }

  try {
    const market = await buildMarket(zip, beds);
    cache.set(key, market);
    send(res, 200, market);
  } catch (error) {
    const fallback = fallbackMarket(String(zip || "").replace(/\D/g, ""));
    fallback.error = error.message;
    send(res, 200, fallback);
  }
}

function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(ROOT, requested));
  if (!filePath.startsWith(ROOT)) {
    send(res, 403, "Forbidden", "text/plain");
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      send(res, 404, "Not found", "text/plain");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type =
      {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".png": "image/png",
      }[ext] || "application/octet-stream";
    send(res, 200, data, type);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === "/api/market") {
    handleApi(req, res, url);
    return;
  }
  serveStatic(req, res, url);
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Rent vs Buy Lab running at http://127.0.0.1:${PORT}/`);
  });
}

module.exports = { buildMarket, fallbackMarket };
