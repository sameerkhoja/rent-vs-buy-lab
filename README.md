# Rent vs Buy Lab

A web app for comparing the monetary tradeoffs of renting versus buying a home.

Live app: https://rent-vs-buy-lab.vercel.app/

## What It Models

- ZIP-based home price and rent estimates
- S&P-style opportunity cost for down payment, closing costs, and monthly savings
- Mortgage amortization
- Refinance scenarios
- PMI
- Property tax, insurance, maintenance, HOA, and selling costs
- Tax benefits, SALT cap, standard deduction, and capital gains taxes
- Repair shocks, special assessments, renovations, and ownership utility
- Renter flexibility value and moving costs

## Data Sources

- Census Reporter / ACS for ZIP-level housing data
- Zillow Research public CSVs for ZIP-level value and rent history

## Local Development

```bash
npm run dev
```

Then open:

```text
http://127.0.0.1:4174/
```
