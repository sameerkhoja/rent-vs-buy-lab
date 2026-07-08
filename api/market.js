const { buildMarket, fallbackMarket } = require("../local-server");

module.exports = async function handler(req, res) {
  const zip = String(req.query.zip || "").replace(/\D/g, "");
  const beds = Number(req.query.beds || 2);

  try {
    const market = await buildMarket(zip, beds);
    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=604800");
    res.status(200).json(market);
  } catch (error) {
    const fallback = fallbackMarket(zip);
    fallback.error = error.message;
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    res.status(200).json(fallback);
  }
};
