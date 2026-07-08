const form = document.querySelector("#scenarioForm");
const chart = document.querySelector("#netWorthChart");
const ctx = chart.getContext("2d");

const fields = [
  "zip",
  "beds",
  "years",
  "homePrice",
  "monthlyRent",
  "downPaymentPct",
  "mortgageRate",
  "propertyTaxPct",
  "insuranceMonthly",
  "maintenancePct",
  "hoaMonthly",
  "buyClosingPct",
  "sellCostPct",
  "pmiPct",
  "ownerUtilityMonthly",
  "stockReturnPct",
  "stockTaxDragPct",
  "homeAppreciationPct",
  "rentGrowthPct",
  "renterInsuranceMonthly",
  "mortgageTermYears",
  "propertyTaxGrowthPct",
  "insuranceGrowthPct",
  "refiEnabled",
  "refiYear",
  "refiRate",
  "refiCostPct",
  "marginalTaxRatePct",
  "standardDeduction",
  "otherItemizedDeductions",
  "saltCap",
  "stockCapGainsTaxPct",
  "homeGainExclusion",
  "homeCapGainsTaxPct",
  "repairShockYear",
  "repairShockAmount",
  "assessmentYear",
  "assessmentAmount",
  "renovationYear",
  "renovationAmount",
  "renovationRecoupPct",
  "renterMovingAnnual",
  "renterFlexibilityMonthly",
];

let marketData = {
  name: "ZIP estimate",
  release: "Waiting for ZIP",
  source: "User input",
  sourceText: "Enter a ZIP to fetch market assumptions.",
};

let fetchTimer;

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const compactCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

function value(id) {
  const input = document.querySelector(`#${id}`);
  return id === "zip" ? input.value.trim() : Number(input.value);
}

function dollars(n) {
  return currency.format(Math.round(n));
}

function compact(n) {
  return compactCurrency.format(Math.round(n));
}

function monthlyPayment(principal, annualRate, termYears) {
  const months = termYears * 12;
  const rate = annualRate / 100 / 12;
  if (rate === 0) return principal / months;
  return (principal * rate * (1 + rate) ** months) / ((1 + rate) ** months - 1);
}

function getScenario() {
  return Object.fromEntries(fields.map((id) => [id, value(id)]));
}

function setDataSource(title, text, isLoading = false) {
  document.querySelector("#dataSourceTitle").textContent = title;
  document.querySelector("#dataSourceText").textContent = text;
  document.querySelector("#refreshMarket").disabled = isLoading;
}

async function fetchMarketData(zip, beds) {
  const digits = zip.replace(/\D/g, "");
  if (digits.length !== 5) {
    setDataSource("Market data", "Enter a 5 digit ZIP to fetch market assumptions.");
    render();
    return;
  }

  setDataSource("Fetching market data", "Pulling ACS, Zillow Research history, and derived local cost assumptions.", true);
  try {
    const url = `/api/market?zip=${encodeURIComponent(digits)}&beds=${encodeURIComponent(beds)}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Market API returned ${response.status}`);
    marketData = await response.json();

    document.querySelector("#homePrice").value = marketData.homePrice;
    document.querySelector("#monthlyRent").value = marketData.monthlyRent;
    document.querySelector("#propertyTaxPct").value = marketData.propertyTaxPct;
    document.querySelector("#insuranceMonthly").value = marketData.insuranceMonthly;
    document.querySelector("#hoaMonthly").value = marketData.hoaMonthly;
    document.querySelector("#homeAppreciationPct").value = marketData.homeAppreciationPct;
    document.querySelector("#rentGrowthPct").value = marketData.rentGrowthPct;
    document.querySelector("#propertyTaxGrowthPct").value = marketData.propertyTaxGrowthPct;
    document.querySelector("#insuranceGrowthPct").value = marketData.insuranceGrowthPct;
    setDataSource(marketData.error ? "Using fallback" : "Fetched assumptions", marketData.sourceText);
  } catch (error) {
    setDataSource("Market fetch failed", `${error.message} Edit assumptions manually or refresh later.`);
  }

  render();
}

function simulate(s) {
  const months = Math.max(1, Math.round(s.years * 12));
  const downPayment = s.homePrice * (s.downPaymentPct / 100);
  const buyClosing = s.homePrice * (s.buyClosingPct / 100);
  const loan = Math.max(0, s.homePrice - downPayment);
  const refiMonth = s.refiEnabled ? Math.round(s.refiYear * 12) : 0;
  const stockMonthly = ((s.stockReturnPct - s.stockTaxDragPct) / 100) / 12;
  const homeMonthly = s.homeAppreciationPct / 100 / 12;
  const rentGrowthMonthly = s.rentGrowthPct / 100 / 12;
  const propertyTaxGrowthMonthly = s.propertyTaxGrowthPct / 100 / 12;
  const insuranceGrowthMonthly = s.insuranceGrowthPct / 100 / 12;
  const taxRate = s.marginalTaxRatePct / 100;

  let balance = loan;
  let mortgageRate = s.mortgageRate;
  let payment = monthlyPayment(balance, mortgageRate, s.mortgageTermYears);
  const initialPayment = payment;
  let homeValue = s.homePrice;
  let taxableValue = s.homePrice;
  let insuranceMonthly = s.insuranceMonthly;
  let hoaMonthly = s.hoaMonthly;
  let renterPortfolio = downPayment + buyClosing;
  let renterBasis = renterPortfolio;
  let ownerSidePortfolio = 0;
  let ownerSideBasis = 0;
  let rent = s.monthlyRent;
  let totalRent = 0;
  let totalOwnerOutflow = downPayment + buyClosing;
  let totalInterest = 0;
  let totalPrincipal = 0;
  let totalTaxInsuranceMaintenanceHoa = 0;
  let totalPmi = 0;
  let totalTaxBenefit = 0;
  let totalRefiCosts = 0;
  let totalRepairShocks = 0;
  let totalRenovations = 0;
  let totalRenterMoving = 0;
  let totalOwnerUtility = 0;
  let totalRenterFlexibility = 0;
  let homeBasis = s.homePrice;
  const annual = [];

  for (let month = 1; month <= months; month += 1) {
    let refiCostThisMonth = 0;
    if (refiMonth > 0 && month === refiMonth && balance > 0) {
      refiCostThisMonth = balance * (s.refiCostPct / 100);
      totalRefiCosts += refiCostThisMonth;
      mortgageRate = s.refiRate;
      payment = monthlyPayment(balance, mortgageRate, s.mortgageTermYears);
    }

    const mortgageRateMonthly = mortgageRate / 100 / 12;
    const interest = balance * mortgageRateMonthly;
    const principal = Math.min(balance, Math.max(0, payment - interest));
    balance = Math.max(0, balance - principal);

    const propertyTaxMonthly = taxableValue * (s.propertyTaxPct / 100) / 12;
    const maintenanceMonthly = homeValue * (s.maintenancePct / 100) / 12;
    const ltv = homeValue > 0 ? balance / homeValue : 0;
    const pmiMonthly = s.downPaymentPct < 20 && ltv > 0.78 ? loan * (s.pmiPct / 100) / 12 : 0;
    const itemizedAnnual = interest * 12 + Math.min(propertyTaxMonthly * 12, s.saltCap) + s.otherItemizedDeductions;
    const taxBenefitMonthly = Math.max(0, itemizedAnnual - s.standardDeduction) * taxRate / 12;
    const repairShock = s.repairShockYear > 0 && month === Math.round(s.repairShockYear * 12) ? s.repairShockAmount : 0;
    const assessment = s.assessmentYear > 0 && month === Math.round(s.assessmentYear * 12) ? s.assessmentAmount : 0;
    const renovation = s.renovationYear > 0 && month === Math.round(s.renovationYear * 12) ? s.renovationAmount : 0;

    if (renovation > 0) {
      homeBasis += renovation;
      homeValue += renovation * (s.renovationRecoupPct / 100);
    }

    const fixedOwnerMonthly = propertyTaxMonthly + maintenanceMonthly + insuranceMonthly + hoaMonthly + pmiMonthly;
    const ownerUtility = s.ownerUtilityMonthly;
    const ownerCashPaid = payment + fixedOwnerMonthly + refiCostThisMonth + repairShock + assessment + renovation - taxBenefitMonthly;
    const ownerCash = ownerCashPaid - ownerUtility;
    const renterMoveCost = month % 12 === 0 ? s.renterMovingAnnual : 0;
    const renterCashPaid = rent + s.renterInsuranceMonthly + renterMoveCost;
    const renterCash = renterCashPaid - s.renterFlexibilityMonthly;
    const monthlyDelta = ownerCash - renterCash;

    renterPortfolio *= 1 + stockMonthly;
    ownerSidePortfolio *= 1 + stockMonthly;
    if (monthlyDelta > 0) {
      renterPortfolio += monthlyDelta;
      renterBasis += monthlyDelta;
    }
    if (monthlyDelta < 0) {
      ownerSidePortfolio += Math.abs(monthlyDelta);
      ownerSideBasis += Math.abs(monthlyDelta);
    }

    totalRent += renterCashPaid;
    totalOwnerOutflow += Math.max(0, ownerCashPaid);
    totalInterest += interest;
    totalPrincipal += principal;
    totalTaxInsuranceMaintenanceHoa += fixedOwnerMonthly;
    totalPmi += pmiMonthly;
    totalTaxBenefit += taxBenefitMonthly;
    totalRepairShocks += repairShock + assessment;
    totalRenovations += renovation;
    totalRenterMoving += renterMoveCost;
    totalOwnerUtility += ownerUtility;
    totalRenterFlexibility += s.renterFlexibilityMonthly;

    homeValue *= 1 + homeMonthly;
    taxableValue *= 1 + propertyTaxGrowthMonthly;
    insuranceMonthly *= 1 + insuranceGrowthMonthly;
    hoaMonthly *= 1 + propertyTaxGrowthMonthly;
    rent *= 1 + rentGrowthMonthly;

    if (month % 12 === 0 || month === months) {
      const sellCost = homeValue * (s.sellCostPct / 100);
      const homeGainTax = Math.max(0, homeValue - homeBasis - s.homeGainExclusion) * (s.homeCapGainsTaxPct / 100);
      const ownerStockTax = Math.max(0, ownerSidePortfolio - ownerSideBasis) * (s.stockCapGainsTaxPct / 100);
      const renterStockTax = Math.max(0, renterPortfolio - renterBasis) * (s.stockCapGainsTaxPct / 100);
      const homeEquityAfterSale = Math.max(0, homeValue - balance - sellCost - homeGainTax);
      annual.push({
        year: month / 12,
        buyNetWorth: homeEquityAfterSale + Math.max(0, ownerSidePortfolio - ownerStockTax),
        rentNetWorth: Math.max(0, renterPortfolio - renterStockTax),
        homeValue,
        balance,
        renterPortfolio: Math.max(0, renterPortfolio - renterStockTax),
        homeGainTax,
        ownerStockTax,
        renterStockTax,
      });
    }
  }

  const final = annual[annual.length - 1];
  const sellCost = final.homeValue * (s.sellCostPct / 100);
  return {
    annual,
    downPayment,
    buyClosing,
    loan,
    payment,
    initialPayment,
    totalRent,
    totalOwnerOutflow,
    totalInterest,
    totalPrincipal,
    totalTaxInsuranceMaintenanceHoa,
    totalPmi,
    totalTaxBenefit,
    totalRefiCosts,
    totalRepairShocks,
    totalRenovations,
    totalRenterMoving,
    totalOwnerUtility,
    totalRenterFlexibility,
    sellCost,
    homeGainTax: final.homeGainTax,
    ownerStockTax: final.ownerStockTax,
    renterStockTax: final.renterStockTax,
    final,
    gap: final.buyNetWorth - final.rentNetWorth,
    ownerSidePortfolio,
  };
}

function drawChart(points) {
  const dpr = window.devicePixelRatio || 1;
  const rect = chart.getBoundingClientRect();
  chart.width = Math.max(1, Math.floor(rect.width * dpr));
  chart.height = Math.floor((rect.width * 0.44) * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const width = chart.width / dpr;
  const height = chart.height / dpr;
  ctx.clearRect(0, 0, width, height);

  const pad = { left: 64, right: 22, top: 24, bottom: 42 };
  const maxValue = Math.max(...points.flatMap((p) => [p.buyNetWorth, p.rentNetWorth]), 1);
  const minValue = Math.min(0, ...points.flatMap((p) => [p.buyNetWorth, p.rentNetWorth]));
  const range = maxValue - minValue || 1;
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const x = (i) => pad.left + (points.length === 1 ? 0 : (i / (points.length - 1)) * plotW);
  const y = (v) => pad.top + plotH - ((v - minValue) / range) * plotH;

  ctx.strokeStyle = "#d8ded9";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#62706b";
  ctx.font = "12px Inter, system-ui, sans-serif";
  for (let i = 0; i <= 4; i += 1) {
    const val = minValue + (range * i) / 4;
    const yy = y(val);
    ctx.beginPath();
    ctx.moveTo(pad.left, yy);
    ctx.lineTo(width - pad.right, yy);
    ctx.stroke();
    ctx.fillText(compact(val), 8, yy + 4);
  }

  function line(key, color) {
    ctx.beginPath();
    points.forEach((p, i) => {
      const xx = x(i);
      const yy = y(p[key]);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  line("buyNetWorth", "#0f766e");
  line("rentNetWorth", "#4056a1");

  ctx.fillStyle = "#0f766e";
  ctx.fillRect(pad.left, height - 18, 12, 4);
  ctx.fillStyle = "#18201d";
  ctx.fillText("Buy", pad.left + 18, height - 13);
  ctx.fillStyle = "#4056a1";
  ctx.fillRect(pad.left + 78, height - 18, 12, 4);
  ctx.fillStyle = "#18201d";
  ctx.fillText("Rent + invest", pad.left + 96, height - 13);
}

function renderListings(s, preset) {
  const beds = Math.max(1, s.beds);
  const basePrice = s.homePrice;
  const baseRent = s.monthlyRent;
  const listings = [
    {
      title: `${beds} bed condo near transit`,
      price: basePrice * 0.86,
      rent: baseRent * 0.93,
      detail: "Lower upkeep, likely HOA, easier ownership cash flow.",
    },
    {
      title: `${beds} bed single-family home`,
      price: basePrice,
      rent: baseRent,
      detail: "Matches the active scenario and anchors the calculator.",
    },
    {
      title: `${beds + 1} bed upgraded home`,
      price: basePrice * 1.18,
      rent: baseRent * 1.16,
      detail: "More space, larger down payment, higher opportunity cost.",
    },
  ];

  document.querySelector("#listings").innerHTML = listings
    .map(
      (item) => `
        <article class="listing">
          <div class="listing-visual" aria-hidden="true"></div>
          <div>
            <h4>${item.title}</h4>
            <p>${dollars(item.price)} buy estimate · ${dollars(item.rent)}/mo rent in ${preset.name}</p>
            <p>${item.detail}</p>
          </div>
        </article>
      `,
    )
    .join("");
}

function renderBreakdown(result) {
  const items = [
    ["Down payment invested if renting", result.downPayment],
    ["Buyer closing costs", result.buyClosing],
    ["Mortgage interest paid", result.totalInterest],
    ["Taxes, insurance, maintenance, HOA, PMI", result.totalTaxInsuranceMaintenanceHoa],
    ["PMI included above", result.totalPmi],
    ["Refinance costs", result.totalRefiCosts],
    ["Tax benefit from itemizing", -result.totalTaxBenefit],
    ["Repair shocks and assessments", result.totalRepairShocks],
    ["Renovations", result.totalRenovations],
    ["Ownership utility credit", -result.totalOwnerUtility],
    ["Principal converted to equity", result.totalPrincipal],
    ["Estimated selling costs", result.sellCost],
    ["Home sale capital gains tax", result.homeGainTax],
    ["Rent and renter insurance paid", result.totalRent],
    ["Renter moving costs included above", result.totalRenterMoving],
    ["Renter flexibility credit", -result.totalRenterFlexibility],
    ["Renter stock liquidation tax", result.renterStockTax],
    ["Final renter stock portfolio", result.final.renterPortfolio],
  ];
  document.querySelector("#cashBreakdown").innerHTML = items
    .map(([label, amount]) => `<div class="row"><span>${label}</span><strong>${dollars(amount)}</strong></div>`)
    .join("");
}

function renderInsights(s, result) {
  const initialPmi = s.downPaymentPct < 20 ? result.loan * (s.pmiPct / 100) / 12 : 0;
  const ownerMonthly =
    result.initialPayment +
    s.homePrice * (s.propertyTaxPct / 100) / 12 +
    s.homePrice * (s.maintenancePct / 100) / 12 +
    s.insuranceMonthly +
    s.hoaMonthly +
    initialPmi -
    s.ownerUtilityMonthly;
  const renterMonthly = s.monthlyRent + s.renterInsuranceMonthly - s.renterFlexibilityMonthly;
  const premium = ownerMonthly - renterMonthly;
  const gapAbs = Math.abs(result.gap);
  const winner = result.gap >= 0 ? "buying" : "renting and investing";
  const insights = [
    {
      text: `${winner} leads by ${dollars(gapAbs)} after ${s.years} years under these assumptions.`,
      kind: "primary",
    },
    {
      text: `Utility-adjusted monthly ownership starts at ${dollars(ownerMonthly)} versus renting at ${dollars(renterMonthly)}. ${premium >= 0 ? "The renter invests the monthly difference." : "The owner invests the monthly savings."}`,
      kind: premium > 0 ? "warning" : "primary",
    },
    {
      text: `The stock case assumes ${(s.stockReturnPct - s.stockTaxDragPct).toFixed(1)}% annual after tax drag, while the home appreciates at ${s.homeAppreciationPct.toFixed(1)}% before selling costs.`,
      kind: "primary",
    },
    {
      text: `${s.refiEnabled ? `Refinancing is modeled in year ${s.refiYear} at ${s.refiRate.toFixed(2)}% with ${s.refiCostPct.toFixed(1)}% closing costs.` : "Refinancing is off; the mortgage stays at the original rate for the full scenario."} Itemized tax benefits, SALT cap, PMI, and final capital-gains taxes are included.`,
      kind: s.refiEnabled ? "primary" : "warning",
    },
    {
      text: `Ownership utility is valued at ${dollars(s.ownerUtilityMonthly)}/mo and renter flexibility at ${dollars(s.renterFlexibilityMonthly)}/mo. Repair shocks total ${dollars(result.totalRepairShocks)}, and renovations total ${dollars(result.totalRenovations)} with ${s.renovationRecoupPct}% resale recapture.`,
      kind: result.totalRepairShocks + result.totalRenovations > 0 || s.ownerUtilityMonthly > 0 ? "warning" : "primary",
    },
    {
      text: "Home price and rent are fetched market estimates, while listings remain modeled examples. Replace them with actual offers, quoted rents, lender fees, and local taxes before making a decision.",
      kind: "risk",
    },
  ];
  document.querySelector("#insights").innerHTML = insights
    .map((item) => `<div class="insight ${item.kind === "primary" ? "" : item.kind}">${item.text}</div>`)
    .join("");
}

function render() {
  const s = getScenario();
  const preset = marketData;
  const result = simulate(s);
  const winnerText = result.gap >= 0 ? "Buy" : "Rent + invest";
  const gap = Math.abs(result.gap);

  document.querySelector("#marketLabel").textContent = `${s.zip || "Custom"} · ${preset.name}`;
  document.querySelector("#headline").textContent = `${winnerText} leads by ${compact(gap)}`;
  document.querySelector("#winner").textContent = winnerText;
  document.querySelector("#gap").textContent = dollars(gap);
  document.querySelector("#buyNet").textContent = dollars(result.final.buyNetWorth);
  document.querySelector("#rentNet").textContent = dollars(result.final.rentNetWorth);
  document.querySelector("#chartHint").textContent = `${s.years} year modeled horizon`;
  document.querySelector("#listingNote").textContent = `${preset.source}; examples are modeled`;

  drawChart(result.annual);
  renderBreakdown(result);
  renderListings(s, preset);
  renderInsights(s, result);
}

function scheduleMarketFetch() {
  const zip = document.querySelector("#zip").value.trim();
  window.clearTimeout(fetchTimer);
  fetchTimer = window.setTimeout(() => fetchMarketData(zip, value("beds")), 250);
}

form.addEventListener("input", (event) => {
  if (event.target.id === "zip" || event.target.id === "beds") {
    scheduleMarketFetch();
    return;
  }
  render();
});

document.querySelector("#refreshMarket").addEventListener("click", () => {
  fetchMarketData(value("zip"), value("beds"));
});

window.addEventListener("resize", render);
fetchMarketData(value("zip"), value("beds"));
