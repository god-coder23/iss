export default async function handler(_req, res) {
  try {
    const primary = await fetch("https://api.wheretheiss.at/v1/satellites/25544");
    if (primary.ok) {
      const data = await primary.json();
      return res.status(200).json({
        latitude: Number(data.latitude),
        longitude: Number(data.longitude),
        timestamp: Number(data.timestamp),
      });
    }
  } catch {
    // Try fallback below.
  }

  try {
    const fallback = await fetch("http://api.open-notify.org/iss-now.json");
    const data = await fallback.json();
    return res.status(200).json({
      latitude: Number(data.iss_position.latitude),
      longitude: Number(data.iss_position.longitude),
      timestamp: Number(data.timestamp),
    });
  } catch (error) {
    return res.status(500).json({
      error: error.message || "Could not fetch ISS position",
    });
  }
}
